// GET / DELETE /api/v1/invoices/:id (plan §4.4, §4.5).
import { authenticate } from '@/lib/server/api-auth';
import { withTxRetry } from '@/lib/server/save-analysis';
import { ApiError } from '@/lib/api-v1/errors';
import { errorResponse, json } from '@/lib/api-v1/http';
import { parseObjectId } from '@/lib/api-v1/query';
import { prisma } from '@/lib/prisma';
import type {
    DeleteResponse,
    FlaggedCell,
    InvoiceDataPage,
    InvoiceDetail,
    InvoiceSummary,
    SourcePdfInfo,
} from '@/lib/api-v1/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const notFound = () => new ApiError('NOT_FOUND', 'Invoice not found');

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const ctx = await authenticate(req);
        const id = parseObjectId((await params).id);

        // Başka firmanın ya da olmayan kayıt aynı 404'ü verir (varlık sızdırılmaz).
        const inv = await prisma.invoice.findFirst({
            where: { id, companyCode: ctx.companyCode },
            include: { images: { orderBy: { pageNumber: 'asc' } } },
        });
        if (!inv) throw notFound();

        // Veri saklandığı gibi döner; yeniden normalize edilmez.
        const body: InvoiceDetail = {
            id: inv.id,
            companyCode: inv.companyCode,
            createdAt: inv.createdAt.toISOString(),
            status: inv.status,
            source: inv.source,
            modelUsed: inv.modelUsed,
            creditsCost: inv.creditsCost,
            invoiceMeta: inv.invoiceMeta as Record<string, unknown>,
            invoiceData: inv.invoiceData as unknown as InvoiceDataPage[],
            invoiceSummary: inv.invoiceSummary as InvoiceSummary | null,
            flaggedCells: inv.flaggedCells as FlaggedCell[] | null,
            sourcePdfs: inv.sourcePdfs as SourcePdfInfo[] | null,
            images: inv.images.map((i) => ({
                pageNumber: i.pageNumber,
                url: i.url,
                publicId: i.publicId,
                originalName: i.originalName,
            })),
        };
        return json(body);
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const ctx = await authenticate(req);
        const id = parseObjectId((await params).id);

        // Bul + durum kontrolü + sil tek transaction'da; yalnız PENDING silinir.
        await withTxRetry(async (tx) => {
            const inv = await tx.invoice.findFirst({
                where: { id, companyCode: ctx.companyCode },
                select: { id: true, status: true },
            });
            if (!inv) throw notFound();
            if (inv.status !== 'PENDING') {
                throw new ApiError('INVOICE_NOT_PENDING', 'Only PENDING invoices can be deleted', { status: inv.status });
            }
            // Görseller cascade'e güvenmeden açıkça silinir. Kredi iadesi yok; Cloudinary dosyaları kalır.
            await tx.invoiceImage.deleteMany({ where: { invoiceId: id } });
            await tx.invoice.delete({ where: { id } });
        }, { log: { op: 'delete-invoice' } });

        const body: DeleteResponse = { deleted: true, id };
        return json(body);
    } catch (e) {
        return errorResponse(e);
    }
}
