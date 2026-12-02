// GET /api/v1/usage — kredi özeti ve son 7 gün (plan §4.6).
import { authenticate } from '@/lib/server/api-auth';
import { errorResponse, json } from '@/lib/api-v1/http';
import { prisma } from '@/lib/prisma';
import { resolveMultiplier } from '@/lib/credits';
import { summarizeUsage } from '@/lib/usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const ctx = await authenticate(req);
        const now = new Date();

        const model = ctx.company.modelId
            ? await prisma.model.findUnique({
                  where: { id: ctx.company.modelId },
                  select: { creditMultiplier: true, displayName: true },
              })
            : null;

        // Son 7 yerel gün (bugün dahil); `take` yok: pencere içindeki tüm faturalar toplanır.
        const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
        const invoices = await prisma.invoice.findMany({
            where: { companyCode: ctx.companyCode, createdAt: { gte: since } },
            select: { createdAt: true, creditsCost: true },
        });

        return json(summarizeUsage(ctx.company, resolveMultiplier(model), model?.displayName ?? null, invoices, now));
    } catch (e) {
        return errorResponse(e);
    }
}
