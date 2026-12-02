// API v1 kimlik doğrulama ve analyze hız sınırı (plan §3, T11). Yalnız Next route'ları import eder.
// Loglama kuralı: bearer token, anahtar düz metni ve hash ASLA loglanmaz; yalnız keyPrefix / companyCode.
import type { Company } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hashApiKey, isWellFormedKey, parseBearer, safeEqualHex } from '@/lib/api-key';
import { acquireAnalyzeSlots, createRateLimiter, type RateLimiter } from '@/lib/rate-limit';
import {
    ANALYZE_MAX_CONCURRENT,
    ANALYZE_MAX_CONCURRENT_GLOBAL,
    ANALYZE_MAX_PER_HOUR,
    LAST_USED_THROTTLE_MS,
} from '@/lib/api-v1/limits';
import { ApiError } from '@/lib/api-v1/errors';

export interface ApiContext {
    apiKeyId: string;
    keyPrefix: string;
    companyId: string;
    companyCode: string;
    company: Company;
}

// Tüm 401'ler aynı gövdeyi taşır: çağıran anahtarın var olup olmadığını, iptal edildiğini
// ya da firmasının silindiğini ayırt edemez. WWW-Authenticate başlığını errorResponse ekler.
function unauthorized(): ApiError {
    return new ApiError('UNAUTHORIZED', 'Invalid or missing API key');
}

export async function authenticate(req: Request): Promise<ApiContext> {
    // 1. Başlıktan anahtar
    const token = parseBearer(req.headers.get('authorization'));
    if (!token) throw unauthorized();

    // 2. Biçim kontrolü; DB'ye gitmeden red
    if (!isWellFormedKey(token)) throw unauthorized();

    // 3. Hash
    const keyHash = hashApiKey(token);

    // 4. Arama (@unique index)
    const key = await prisma.apiKey.findUnique({ where: { keyHash } });
    if (!key) throw unauthorized();

    // 5. Sabit zamanlı karşılaştırma
    if (!safeEqualHex(key.keyHash, keyHash)) throw unauthorized();

    // 6. İptal edilmiş anahtar
    if (key.revokedAt) throw unauthorized();

    // 7. Firma her istekte DB'den çözülür (kod değişebilir)
    const company = await prisma.company.findUnique({ where: { id: key.companyId } });
    if (!company) throw unauthorized();
    if (company.isActive === false) {
        throw new ApiError('COMPANY_INACTIVE', 'Company is inactive');
    }

    // 8. lastUsedAt: yalnız boşsa ya da LAST_USED_THROTTLE_MS'ten eskiyse; beklenmez
    const now = Date.now();
    if (!key.lastUsedAt || now - key.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS) {
        const keyPrefix = key.keyPrefix;
        prisma.apiKey
            .update({ where: { id: key.id }, data: { lastUsedAt: new Date(now) } })
            .catch(() => {
                console.error(`[api-v1] lastUsedAt güncellenemedi (key ${keyPrefix})`);
            });
    }

    return {
        apiKeyId: key.id,
        keyPrefix: key.keyPrefix,
        companyId: company.id,
        companyCode: company.code,
        company,
    };
}

// Süreç geneli singleton'lar; globalThis üzerinde durur ki Next dev hot reload sayaçları sıfırlamasın.
const globalForLimits = globalThis as unknown as {
    okbGlobalAnalyzeLimiter: RateLimiter | undefined;
    okbAnalyzeLimiter: RateLimiter | undefined;
};

export const globalAnalyzeLimiter: RateLimiter =
    globalForLimits.okbGlobalAnalyzeLimiter ??
    (globalForLimits.okbGlobalAnalyzeLimiter = createRateLimiter({
        windowMs: 60 * 60 * 1000,
        max: Infinity, // yalnız eşzamanlılık; pencere kaydı yazılmaz
        maxConcurrent: ANALYZE_MAX_CONCURRENT_GLOBAL,
    }));

export const analyzeLimiter: RateLimiter =
    globalForLimits.okbAnalyzeLimiter ??
    (globalForLimits.okbAnalyzeLimiter = createRateLimiter({
        windowMs: 60 * 60 * 1000,
        max: ANALYZE_MAX_PER_HOUR,
        maxConcurrent: ANALYZE_MAX_CONCURRENT,
    }));

const RATE_LIMIT_MESSAGES = {
    SERVER_BUSY: 'Server is busy, please retry later',
    WINDOW: 'Hourly analyze limit reached for this API key',
    CONCURRENCY: 'Too many concurrent analyze requests for this API key',
} as const;

// Anahtar başına sınırlayıcının anahtarı MUTLAKA ctx.apiKeyId (doğrulanmış DB id) olmalı, ham bearer
// token değil: sınırlayıcı eski anahtarları budamaz; ham girdiyle anahtarlansaydı herkes rastgele
// token göndererek map'i sınırsız büyütebilirdi. authenticate() geçmeden bu fonksiyon çağrılmaz.
// Dönen release() route'ta try/finally içinde çağrılır (tam bir kez etkili).
export function acquireAnalyze(ctx: ApiContext): { release(): void } {
    const slots = acquireAnalyzeSlots(globalAnalyzeLimiter, analyzeLimiter, ctx.apiKeyId);
    if (!slots.ok) {
        throw new ApiError('RATE_LIMITED', RATE_LIMIT_MESSAGES[slots.reason], {
            reason: slots.reason,
            retryAfterSec: slots.retryAfterSec,
        });
    }
    return slots;
}
