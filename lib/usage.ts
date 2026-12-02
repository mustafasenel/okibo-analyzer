// GET /api/v1/usage özeti (plan §4.6). Saf modül; DB'ye dokunmaz.
// Yeni ay kuralı lib/credits.ts'ten gelir (mobil ile aynı, sunucu yerel saati).
import { effectiveUsed, isNewCreditMonth, remaining } from './credits';
import type { UsageResponse } from './api-v1/types';

const DAYS = 7;

function localDateKey(d: Date): string {
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
}

export function summarizeUsage(
    company: { monthlyCredits: number; usedCredits: number; creditResetAt: Date },
    multiplier: number,
    modelName: string | null,
    invoices: { createdAt: Date; creditsCost: number }[],
    now: Date
): UsageResponse {
    const used = effectiveUsed(company, now);

    // Eskiden yeniye 7 yerel gün (bugün dahil).
    const buckets: { date: string; credits: number }[] = [];
    const index = new Map<string, number>();
    for (let i = DAYS - 1; i >= 0; i--) {
        const key = localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
        index.set(key, buckets.length);
        buckets.push({ date: key, credits: 0 });
    }
    for (const inv of invoices) {
        const idx = index.get(localDateKey(new Date(inv.createdAt)));
        if (idx !== undefined && new Date(inv.createdAt).getTime() <= now.getTime()) buckets[idx].credits += inv.creditsCost;
    }

    return {
        monthlyCredits: company.monthlyCredits,
        usedCredits: used,
        remainingCredits: remaining(company.monthlyCredits, used),
        creditMultiplier: multiplier,
        modelName,
        // Yeni ay başladıysa dönem, bu ayın 1'idir (kayıttaki creditResetAt eskidir).
        periodStartedAt: (isNewCreditMonth(company.creditResetAt, now)
            ? new Date(now.getFullYear(), now.getMonth(), 1)
            : new Date(company.creditResetAt)).toISOString(),
        nextResetAt: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString(),
        days: buckets,
    };
}
