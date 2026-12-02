// POST /api/v1/invoices — analiz taslağını faturaya kaydeder (plan §4.2, §5).
import { authenticate } from '@/lib/server/api-auth';
import { saveAnalysis } from '@/lib/server/save-analysis';
import { ApiError } from '@/lib/api-v1/errors';
import { errorResponse, json } from '@/lib/api-v1/http';
import { parseListQuery, parseObjectId } from '@/lib/api-v1/query';
import { prisma } from '@/lib/prisma';
import type { InvoiceListItem, InvoiceListResponse, InvoiceSummary } from '@/lib/api-v1/types';

/** Kayıt isteği gövdesi tavanı (analysisId JSON'u ~40 bayt) */
const SAVE_BODY_MAX_BYTES = 16 * 1024;

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    try {
        const ctx = await authenticate(req);

        // Gövde yalnız {"analysisId": "..."}; sınırsız okumayı engelle
        const length = Number(req.headers.get('content-length'));
        if (!req.headers.get('content-length') || !Number.isFinite(length)) {
            throw new ApiError('LENGTH_REQUIRED', 'Content-Length header is required');
        }
        if (length > SAVE_BODY_MAX_BYTES) {
            throw new ApiError('PAYLOAD_TOO_LARGE', `Request body must be at most ${SAVE_BODY_MAX_BYTES} bytes`);
        }

        let body: unknown;
        try {
            body = await req.json();
        } catch {
            throw new ApiError('VALIDATION_ERROR', 'Request body must be valid JSON');
        }
        const analysisId = (body as { analysisId?: unknown } | null)?.analysisId;
        if (typeof analysisId !== 'string') {
            throw new ApiError('VALIDATION_ERROR', '"analysisId" is required');
        }

        const result = await saveAnalysis(ctx, parseObjectId(analysisId));
        return json(result, result.replayed ? 200 : 201);
    } catch (e) {
        return errorResponse(e);
    }
}

// GET /api/v1/invoices — firmanın faturaları, sayfalı (plan §4.3). Liste invoiceData taşımaz.
export async function GET(req: Request) {
    try {
        const ctx = await authenticate(req);
        const q = parseListQuery(new URL(req.url).searchParams);

        const where = {
            companyCode: ctx.companyCode,
            ...(q.status ? { status: q.status } : {}),
            ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
        };

        const [total, rows] = await Promise.all([
            prisma.invoice.count({ where }),
            prisma.invoice.findMany({
                where,
                orderBy: [{ createdAt: q.order }, { id: q.order }],
                skip: (q.page - 1) * q.pageSize,
                take: q.pageSize,
                select: {
                    id: true,
                    createdAt: true,
                    status: true,
                    source: true,
                    modelUsed: true,
                    creditsCost: true,
                    invoiceMeta: true,
                    invoiceSummary: true,
                },
            }),
        ]);

        const data: InvoiceListItem[] = rows.map((r) => ({
            id: r.id,
            createdAt: r.createdAt.toISOString(),
            status: r.status,
            source: r.source,
            modelUsed: r.modelUsed,
            creditsCost: r.creditsCost,
            invoiceMeta: r.invoiceMeta as Record<string, unknown>,
            invoiceSummary: r.invoiceSummary as InvoiceSummary | null,
        }));
        const body: InvoiceListResponse = {
            data,
            pagination: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.ceil(total / q.pageSize) },
        };
        return json(body);
    } catch (e) {
        return errorResponse(e);
    }
}
