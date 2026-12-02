// Test verisi koruma yardımcıları (plan T3b). Saf; DB'ye dokunmaz. Yalnız göreli import.
//
// GÜVENLİK: DATABASE_URL CANLI (production) DB'yi gösteriyor. Bu dosya, test betiklerinin
// yalnız APITEST01 / APITEST02 test firmalarına yazmasını garanti eden kontrolleri içerir.
// - Kodlar sabit literal; dışarıdan gelen hiçbir değer listeye eklenemez.
// - Bir kodu alan her fonksiyon ilk satırda assertTestCode çağırır.
// - Silme öncesi her belge sahiplik (assertOwned) ve eşik (assertBelowThreshold) kontrolünden geçer.

export const CODES = ['APITEST01', 'APITEST02'] as const;
export type TestCode = (typeof CODES)[number];

export const TEST_MARKER = '[TEST] ';
export const DEFAULT_THRESHOLD = 200;

const OBJECT_ID_RE = /^[a-f0-9]{24}$/;

// Yazma yapan her betik ALLOW_DB_TEST=1 olmadan çalışmayı reddeder.
export function requireAllowDbTest(): void {
    if (process.env.ALLOW_DB_TEST !== '1') {
        throw new Error('ALLOW_DB_TEST=1 olmadan DB betiği çalışmaz');
    }
}

export function assertTestCode(code: unknown): asserts code is TestCode {
    if (typeof code !== 'string' || !(CODES as readonly string[]).includes(code)) {
        throw new Error(`Test firması kodu değil: ${JSON.stringify(code)} (izinli: ${CODES.join(', ')})`);
    }
}

// Firma belgesinin adı '[TEST] ' ile başlamalı; aksi halde (ya da firma yoksa) fırlatır.
export function assertTestMarker(company: { name?: unknown } | null | undefined): void {
    if (!company || typeof company.name !== 'string' || !company.name.startsWith(TEST_MARKER)) {
        throw new Error(`Firma [TEST] işaretli değil: ${JSON.stringify(company?.name ?? null)}`);
    }
}

export function assertObjectId(id: unknown): asserts id is string {
    if (typeof id !== 'string' || !OBJECT_ID_RE.test(id)) {
        throw new Error(`Geçersiz ObjectId: ${JSON.stringify(id)}`);
    }
}

// Her belge verilen test firmasına ait olmalı. `companyCode` alanı olan belge `code` ile,
// `companyId` alanı olan belge `companyId` ile eşleşmeli. İkisi de yoksa sahiplik
// kanıtlanamaz ve fırlatır.
export function assertOwned(
    docs: ReadonlyArray<{ companyCode?: unknown; companyId?: unknown }>,
    code: unknown,
    companyId?: string,
): void {
    assertTestCode(code);
    if (companyId !== undefined) assertObjectId(companyId);
    for (const d of docs) {
        if (!d) throw new Error('Boş belge');
        const hasCode = 'companyCode' in d;
        const hasId = 'companyId' in d;
        if (!hasCode && !hasId) throw new Error('Belgede sahiplik alanı yok');
        if (hasCode && d.companyCode !== code) {
            throw new Error(`Yabancı belge: companyCode=${JSON.stringify(d.companyCode)} (beklenen ${code})`);
        }
        if (hasId && (companyId === undefined || d.companyId !== companyId)) {
            throw new Error(`Yabancı belge: companyId=${JSON.stringify(d.companyId)} (beklenen ${companyId})`);
        }
    }
}

export function assertBelowThreshold(n: number, max: number = DEFAULT_THRESHOLD): void {
    if (!Number.isInteger(n) || n < 0 || n > max) {
        throw new Error(`Eşik aşıldı: ${n} > ${max}`);
    }
}

// deleteMany'e verilecek id listesi: boş olmamalı ve hepsi geçerli ObjectId olmalı.
export function assertIdList(ids: unknown[]): asserts ids is string[] {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error('Boş id listesi');
    for (const id of ids) assertObjectId(id);
}
