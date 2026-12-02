// Kredi matematiği (plan §5, T4). Saf modül; DB'ye dokunmaz.
// Ay sınırı ve kota kuralı mobil koddan birebir alınmıştır:
// - yeni ay: app/review/actions.ts resetCreditsIfNewMonth (getMonth/getFullYear, yerel saat)
// - red: app/review/actions.ts checkUsageLimit (`used + cost > monthly`)

export function resolveMultiplier(model: { creditMultiplier: number } | null | undefined): number {
    return model?.creditMultiplier && model.creditMultiplier > 0 ? model.creditMultiplier : 1;
}

export function isNewCreditMonth(resetAt: Date, now: Date): boolean {
    const resetDate = new Date(resetAt);
    return now.getMonth() !== resetDate.getMonth() || now.getFullYear() !== resetDate.getFullYear();
}

export function effectiveUsed(c: { usedCredits: number; creditResetAt: Date }, now: Date): number {
    return isNewCreditMonth(c.creditResetAt, now) ? 0 : c.usedCredits;
}

// NaN/Infinity asla DB'ye yazılmasın diye sonlu olmayan girdide fırlatılır.
function assertFinite(name: string, value: number): void {
    if (!Number.isFinite(value)) throw new Error(`credits: ${name} must be a finite number, got ${value}`);
}

// Maliyet = max(1, sayfa) × çarpan (saveInvoice ile aynı).
export function creditCost(pages: number, multiplier: number): number {
    assertFinite('pages', pages);
    assertFinite('multiplier', multiplier);
    return Math.max(1, pages) * multiplier;
}

export function remaining(monthly: number, used: number): number {
    return Math.max(0, monthly - used);
}

export type ChargePlan =
    | { ok: true; data: { usedCredits: number; creditResetAt?: Date } }
    | { ok: false; required: number; remaining: number };

export function planCharge(
    c: { monthlyCredits: number; usedCredits: number; creditResetAt: Date },
    cost: number,
    now: Date
): ChargePlan {
    assertFinite('cost', cost);
    assertFinite('monthlyCredits', c.monthlyCredits);
    assertFinite('usedCredits', c.usedCredits);
    const newMonth = isNewCreditMonth(c.creditResetAt, now);
    const used = newMonth ? 0 : c.usedCredits;
    if (used + cost > c.monthlyCredits) {
        return { ok: false, required: cost, remaining: remaining(c.monthlyCredits, used) };
    }
    return newMonth
        ? { ok: true, data: { usedCredits: cost, creditResetAt: now } }
        : { ok: true, data: { usedCredits: used + cost } };
}
