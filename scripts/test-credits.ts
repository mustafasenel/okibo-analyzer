// Kredi matematiğinin testi (plan T4).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-credits.ts
// Ay sınırı mobil koddaki (app/review/actions.ts resetCreditsIfNewMonth) gibi yerel saat getter'larıyla
// hesaplanır; bu yüzden tarihler yerel kurucuyla (new Date(y, m, d)) üretilir.
import { resolveMultiplier, isNewCreditMonth, effectiveUsed, creditCost, remaining, planCharge } from '../lib/credits';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

const nov30 = new Date(2026, 10, 30, 23, 59);
const dec1 = new Date(2026, 11, 1, 0, 1);
const dec15 = new Date(2026, 11, 15);
const dec2025 = new Date(2025, 11, 1);

console.log('--- carpan ---');
check('carpan_null_1', resolveMultiplier(null), 1);
check('carpan_undefined_1', resolveMultiplier(undefined), 1);
check('carpan_0_1', resolveMultiplier({ creditMultiplier: 0 }), 1);
check('carpan_negatif_1', resolveMultiplier({ creditMultiplier: -2 }), 1);
check('carpan_2', resolveMultiplier({ creditMultiplier: 2 }), 2);

console.log('\n--- yeni_ay ---');
check('yeni_ay 30 Kas → 1 Ara', isNewCreditMonth(nov30, dec1), true);
check('yeni_ay ayni ay', isNewCreditMonth(dec1, dec15), false);
check('yeni_ay ayni ay farkli yil', isNewCreditMonth(dec2025, dec15), true);

console.log('\n--- kullanim / maliyet / kalan ---');
check('etkin_kullanim_yeni_ayda_0', effectiveUsed({ usedCredits: 40, creditResetAt: nov30 }, dec1), 0);
check('etkin_kullanim_ayni_ay', effectiveUsed({ usedCredits: 40, creditResetAt: dec1 }, dec15), 40);
check('maliyet_3x2_6', creditCost(3, 2), 6);
check('maliyet_0_sayfa_min_1', creditCost(0, 2), 2);
check('kalan_negatif_olmaz', remaining(100, 130), 0);
check('kalan_normal', remaining(100, 30), 70);

console.log('\n--- planCharge ---');
const base = { monthlyCredits: 100, usedCredits: 98, creditResetAt: dec1 };
check('esit_sinir_gecer 98+2<=100', planCharge(base, 2, dec15), { ok: true, data: { usedCredits: 100 } });
check('planCharge_ayni_ay', planCharge({ ...base, usedCredits: 10 }, 6, dec15), { ok: true, data: { usedCredits: 16 } });
check('planCharge_yeni_ay', planCharge({ ...base, creditResetAt: nov30 }, 6, dec1),
    { ok: true, data: { usedCredits: 6, creditResetAt: dec1 } });
check('planCharge_yetersiz', planCharge(base, 3, dec15), { ok: false, required: 3, remaining: 2 });
check('planCharge_yetersiz_asimda_kalan_0', planCharge({ ...base, usedCredits: 130 }, 1, dec15),
    { ok: false, required: 1, remaining: 0 });
check('planCharge_yeni_ay_tam_kota', planCharge({ ...base, usedCredits: 999, creditResetAt: nov30 }, 100, dec1),
    { ok: true, data: { usedCredits: 100, creditResetAt: dec1 } });

console.log('\n--- sonlu olmayan girdi fırlatır (NaN DB\'ye yazılmaz) ---');
function throws(fn: () => unknown): boolean {
    try { fn(); return false; } catch (e) { return e instanceof Error; }
}
check('creditCost_NaN_sayfa_firlatir', throws(() => creditCost(NaN, 2)), true);
check('creditCost_Infinity_sayfa_firlatir', throws(() => creditCost(Infinity, 2)), true);
check('creditCost_NaN_carpan_firlatir', throws(() => creditCost(3, NaN)), true);
check('planCharge_NaN_cost_firlatir', throws(() => planCharge(base, NaN, dec15)), true);
check('planCharge_Infinity_cost_firlatir', throws(() => planCharge(base, Infinity, dec15)), true);
check('planCharge_NaN_monthly_firlatir', throws(() => planCharge({ ...base, monthlyCredits: NaN }, 1, dec15)), true);
check('planCharge_NaN_used_firlatir', throws(() => planCharge({ ...base, usedCredits: NaN }, 1, dec15)), true);
check('planCharge_sonlu_girdi_firlatmaz', throws(() => planCharge(base, 2, dec15)), false);

console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
