// API v1 kullanım özeti testi (T7). now = 2026-12-03 12:00 (yerel saat).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-usage.ts
import { summarizeUsage } from '../lib/usage';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

const now = new Date(2026, 11, 3, 12, 0, 0); // yerel
const day = (d: number, h = 10) => new Date(2026, 11, d, h, 0, 0);
const company = { monthlyCredits: 100, usedCredits: 30, creditResetAt: new Date(2026, 11, 1, 9, 0, 0) };
const invoices = [
    { createdAt: day(3, 8), creditsCost: 2 },
    { createdAt: day(3, 11), creditsCost: 3 },
    { createdAt: day(1), creditsCost: 4 },
    { createdAt: day(2), creditsCost: 5 },
    { createdAt: new Date(2026, 10, 26, 10), creditsCost: 7 },  // 7 gün penceresinin dışında (26 Kas)
    { createdAt: new Date(2026, 10, 27, 0, 0, 0), creditsCost: 1 }, // 27 Kas 00:00: pencerenin ilk günü
    { createdAt: day(4, 8), creditsCost: 99 }, // gelecek: sayılmaz
];

const u = summarizeUsage(company, 2, 'Model X', invoices, now);

check('yedi_gun_eskiden_yeniye', u.days.map(x => x.date),
    ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
check('gun_sayisi', u.days.length, 7);
check('gunluk_toplam', u.days.map(x => x.credits), [1, 0, 0, 0, 4, 5, 5]);
check('alanlar', {
    m: u.monthlyCredits, used: u.usedCredits, rem: u.remainingCredits, mul: u.creditMultiplier, model: u.modelName,
}, { m: 100, used: 30, rem: 70, mul: 2, model: 'Model X' });
check('periodStartedAt', u.periodStartedAt, company.creditResetAt.toISOString());
check('nextResetAt_ayin_1i', u.nextResetAt, new Date(2027, 0, 1, 0, 0, 0, 0).toISOString());

// Yeni ay: creditResetAt Kasım, now Aralık -> etkin used 0.
const old = { monthlyCredits: 100, usedCredits: 95, creditResetAt: new Date(2026, 10, 20, 9, 0, 0) };
const n = summarizeUsage(old, 1, null, [], now);
check('yeni_ayda_used_0_remaining_monthly', { used: n.usedCredits, rem: n.remainingCredits }, { used: 0, rem: 100 });
check('yeni_ayda_nextResetAt', n.nextResetAt, new Date(2027, 0, 1).toISOString());
check('modelName_null', n.modelName, null);
check('bos_days', n.days.map(x => x.credits), [0, 0, 0, 0, 0, 0, 0]);

// Aynı ay + used > monthly -> remaining 0
const over = summarizeUsage({ monthlyCredits: 10, usedCredits: 25, creditResetAt: new Date(2026, 11, 1) }, 1, null, [], now);
check('remaining_negatif_olmaz', { used: over.usedCredits, rem: over.remainingCredits }, { used: 25, rem: 0 });

// Aralık sonu -> Ocak (yıl dönümü)
const dec = summarizeUsage(company, 1, null, [], new Date(2026, 11, 31, 23, 59, 0));
check('nextResetAt_yil_donumu', dec.nextResetAt, new Date(2027, 0, 1).toISOString());

console.log(`\n${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
