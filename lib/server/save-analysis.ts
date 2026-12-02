// API v1 kayıt: kredi, idempotency, eşzamanlılık (plan §5, T13).
// ts-node testleri yükler: yalnız göreli import, next/* yok.
// Loglama: yalnız analysisId, deneme sırası ve hata kodu/adı; anahtar ya da gövde loglanmaz.
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { effectiveUsed, planCharge, remaining } from '../credits';
import { ApiError } from '../api-v1/errors';
import { ANALYSIS_TTL_MS, SAVE_TX_BACKOFF_MS, SAVE_TX_RETRIES } from '../api-v1/limits';
import type { SaveResponse } from '../api-v1/types';

export interface SaveContext {
    companyId: string;
}

// Yedek dal: snapshot altında updateMany filtresi tek başına CAS sayılmaz; count != 1 ise baştan dene.
class Retryable extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'Retryable';
    }
}

export function isRetryable(e: unknown): boolean {
    if (e instanceof Retryable) return true;
    if (!e || typeof e !== 'object') return false;
    const code = (e as { code?: unknown }).code;
    if (code === 'P2034' || code === 'P2028') return true;
    const message = (e as { message?: unknown }).message;
    return typeof message === 'string' && /TransientTransactionError|write conflict/i.test(message);
}

function errorCode(e: unknown): string {
    if (e && typeof e === 'object') {
        const code = (e as { code?: unknown }).code;
        if (typeof code === 'string') return code;
        const name = (e as { name?: unknown }).name;
        if (typeof name === 'string') return name;
    }
    return 'unknown';
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Tek bir interaktif transaction'ı §5 kuralıyla yeniden dener (SAVE_TX_RETRIES deneme, 100/300/900 ms).
// Denemeler tükenirse `exhausted()` fırlatılır; varsayılan 500 INTERNAL_ERROR (DELETE, §4.5).
export async function withTxRetry<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    opts: { exhausted?: () => Error; log?: Record<string, unknown> } = {},
): Promise<T> {
    for (let attempt = 0; attempt < SAVE_TX_RETRIES; attempt++) {
        try {
            return await prisma.$transaction(fn, { timeout: 15000, maxWait: 5000 });
        } catch (e) {
            if (!isRetryable(e)) throw e;
            console.warn('[api-v1] save retry', { ...opts.log, attempt, code: errorCode(e) });
            if (attempt < SAVE_TX_RETRIES - 1) await sleep(SAVE_TX_BACKOFF_MS[attempt]);
        }
    }
    throw opts.exhausted ? opts.exhausted() : new ApiError('INTERNAL_ERROR', 'Transaction could not be completed, please retry');
}

interface DraftImage {
    publicId: string;
    url: string;
    originalName: string;
    pageNumber: number;
}

function usageOf(c: { monthlyCredits: number; usedCredits: number; creditResetAt: Date }, now: Date) {
    const used = effectiveUsed(c, now);
    return { usedCredits: used, remainingCredits: remaining(c.monthlyCredits, used) };
}

export async function saveAnalysis(ctx: SaveContext, analysisId: string, now: Date = new Date()): Promise<SaveResponse> {
    return withTxRetry(
        async (tx) => {
            const d = await tx.apiAnalysis.findFirst({ where: { id: analysisId, companyId: ctx.companyId } });
            if (!d) throw new ApiError('ANALYSIS_NOT_FOUND', 'Analysis not found');

            if (d.status === 'SAVED') {
                if (!d.invoiceId) throw new ApiError('INTERNAL_ERROR', 'Saved analysis has no invoice');
                const c = await tx.company.findUnique({ where: { id: ctx.companyId } });
                if (!c) throw new ApiError('COMPANY_INACTIVE', 'Company is inactive');
                // Fatura silinmiş olabilir (§4.5): eski id döner; silme yalnız PENDING iken mümkün.
                const inv = await tx.invoice.findUnique({ where: { id: d.invoiceId }, select: { status: true } });
                return {
                    invoiceId: d.invoiceId,
                    status: inv?.status ?? 'PENDING',
                    creditsCharged: d.creditsCost,
                    usage: usageOf(c, now),
                    replayed: true,
                };
            }

            if (d.expiresAt.getTime() <= now.getTime()) throw new ApiError('ANALYSIS_EXPIRED', 'Analysis has expired');

            const c = await tx.company.findUnique({ where: { id: ctx.companyId } });
            if (!c || !c.isActive) throw new ApiError('COMPANY_INACTIVE', 'Company is inactive');

            const plan = planCharge(c, d.creditsCost, now);
            if (!plan.ok) {
                throw new ApiError('INSUFFICIENT_CREDITS', 'Insufficient credits', {
                    required: plan.required,
                    remaining: plan.remaining,
                });
            }

            const claim = await tx.apiAnalysis.updateMany({
                where: { id: d.id, status: 'READY' },
                data: { status: 'SAVED', savedAt: now, expiresAt: new Date(now.getTime() + ANALYSIS_TTL_MS) },
            });
            if (claim.count !== 1) throw new Retryable('analysis claim lost');

            const cas = await tx.company.updateMany({
                where: { id: c.id, usedCredits: c.usedCredits, creditResetAt: c.creditResetAt },
                data: plan.data,
            });
            if (cas.count !== 1) throw new Retryable('company credit update lost');

            const inv = await tx.invoice.create({
                data: {
                    company: { connect: { id: c.id } },
                    invoiceMeta: d.invoiceMeta as Prisma.InputJsonValue,
                    invoiceData: d.invoiceData as Prisma.InputJsonValue,
                    invoiceSummary: (d.invoiceSummary ?? {}) as Prisma.InputJsonValue,
                    status: 'PENDING',
                    modelUsed: d.modelUsed,
                    creditsCost: d.creditsCost,
                    flaggedCells: d.flaggedCells as Prisma.InputJsonValue,
                    sourcePdfs: (d.sourcePdfs ?? undefined) as Prisma.InputJsonValue | undefined,
                    source: 'api',
                },
                select: { id: true, status: true },
            });

            const images = (Array.isArray(d.images) ? d.images : []) as unknown as DraftImage[];
            if (images.length) {
                await tx.invoiceImage.createMany({
                    data: images.map((img) => ({
                        invoiceId: inv.id,
                        publicId: img.publicId,
                        url: img.url,
                        originalName: img.originalName,
                        pageNumber: img.pageNumber,
                    })),
                });
            }

            await tx.apiAnalysis.update({ where: { id: d.id }, data: { invoiceId: inv.id } });

            return {
                invoiceId: inv.id,
                status: inv.status,
                creditsCharged: d.creditsCost,
                usage: { usedCredits: plan.data.usedCredits, remainingCredits: remaining(c.monthlyCredits, plan.data.usedCredits) },
                replayed: false,
            };
        },
        {
            exhausted: () => new ApiError('SAVE_IN_PROGRESS', 'Save is in progress, please retry'),
            log: { analysisId },
        },
    );
}
