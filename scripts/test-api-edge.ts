// T3/T4/T5 bagimsiz uc durum testleri. Calistir: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-edge.ts
// Bellek olcumu icin: node --expose-gc -r ts-node/register ... (gc yoksa heapUsed yaklasik olur)
import { parseBearer, safeEqualHex } from '../lib/api-key';
import { resolveMultiplier, creditCost, planCharge, effectiveUsed, remaining } from '../lib/credits';
import { createRateLimiter } from '../lib/rate-limit';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

console.log('--- parseBearer ---');
check('tab ayirici', parseBearer('Bearer\ttok'), 'tok');
check('bEaReR', parseBearer('bEaReR tok'), 'tok');
check('iki token', parseBearer('Bearer a b'), null);
check('bastaki bosluk', parseBearer('   Bearer tok'), 'tok');
const kb = 'x'.repeat(1024);
check('1KB token', parseBearer('Bearer ' + kb), kb);
check('Bearer tek basina', parseBearer('Bearer'), null);
check('Bearer + bosluk', parseBearer('Bearer   '), null);
check('Basic sema', parseBearer('Basic abc'), null);
check('bos string', parseBearer(''), null);

console.log('--- safeEqualHex ---');
let threw = false;
const r: unknown[] = [];
try {
    r.push(safeEqualHex('zz', 'zz'), safeEqualHex('zz', 'ab'), safeEqualHex('', ''), safeEqualHex('', 'a'),
        safeEqualHex('é', 'é'), safeEqualHex('a'.repeat(1_000_000), 'a'.repeat(1_000_000)), safeEqualHex('a'.repeat(1_000_000), 'a'.repeat(999_999)));
} catch { threw = true; }
check('hic exception atmaz', threw, false);
check('sonuclar', r, [true, false, true, false, true, true, false]);

console.log('--- credits ---');
const c = { monthlyCredits: 100, usedCredits: 100, creditResetAt: new Date(2026, 11, 31, 23, 59) };
check('yil siniri: yeni ay -> kullanim sifirlanir', effectiveUsed(c, new Date(2027, 0, 1, 0, 0)), 0);
const p = planCharge(c, 1, new Date(2027, 0, 1, 0, 0));
check('yil siniri planCharge ok', p.ok, true);
check('yil siniri aynı ay (31 Aralik 23:59 ayni ay) reddeder', planCharge(c, 1, new Date(2026, 11, 31, 23, 59)).ok, false);
const z = { monthlyCredits: 0, usedCredits: 0, creditResetAt: new Date(2026, 11, 1) };
check('monthlyCredits 0, cost 1 red', planCharge(z, 1, new Date(2026, 11, 2)), { ok: false, required: 1, remaining: 0 });
check('monthlyCredits 0, cost 0 gecer', planCharge(z, 0, new Date(2026, 11, 2)).ok, true);
check('mult 0', resolveMultiplier({ creditMultiplier: 0 }), 1);
check('mult -2', resolveMultiplier({ creditMultiplier: -2 }), 1);
check('mult null model', resolveMultiplier(null), 1);
check('mult undefined', resolveMultiplier(undefined), 1);
check('mult NaN', resolveMultiplier({ creditMultiplier: NaN }), 1);
check('mult 0.5', resolveMultiplier({ creditMultiplier: 0.5 }), 0.5);
check('pages 0 -> 1', creditCost(0, 1), 1);
check('pages -3 -> 1', creditCost(-3, 2), 2);
const throwsFn = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
check('pages NaN fırlatır (fix-round: NaN DB\'ye gitmez)', throwsFn(() => creditCost(NaN, 1)), true);
check('pages Infinity fırlatır', throwsFn(() => creditCost(Infinity, 1)), true);
check('planCharge NaN cost fırlatır', throwsFn(() => planCharge({ monthlyCredits: 100, usedCredits: 0, creditResetAt: new Date() }, NaN, new Date())), true);
check('remaining negatif kullanim', remaining(10, 50), 0);

console.log('--- rate limiter bellek ---');
const gc = (globalThis as any).gc as undefined | (() => void);
const heap = () => { gc?.(); return process.memoryUsage().heapUsed; };
let t = 0;
const l = createRateLimiter({ windowMs: 60_000, max: 100, maxConcurrent: 1000, now: () => t });
const h0 = heap();
for (let i = 0; i < 10_000; i++) { const k = 'key-' + (i % 1000) + '-' + 'p'.repeat(40); if (l.tryAcquire(k).ok) l.release(k); t += 1; }
const h1 = heap();
t += 10 * 60_000; // pencere gecti
const h2 = heap();
// ayni 1000 anahtardan HICBIRI tekrar cagrilmaz; yalniz yeni bir anahtar
l.tryAcquire('fresh'); l.release('fresh');
const h3 = heap();
console.log(`heap MB: baslangic=${(h0 / 1e6).toFixed(2)} dolu=${(h1 / 1e6).toFixed(2)} pencere sonrasi=${(h2 / 1e6).toFixed(2)} baska anahtar cagrisi sonrasi=${(h3 / 1e6).toFixed(2)} (gc ${gc ? 'var' : 'YOK'})`);
// eski anahtar bir kez dokunulunca temizlenir mi
l.tryAcquire('key-0-' + 'p'.repeat(40)); l.release('key-0-' + 'p'.repeat(40));
// dahili harita boyutu erisilemez; ek olarak 1000 anahtar x 10 giris kabaca >= 80KB bekleriz
check('[KABUL EDILMIS LOW] bellek: pencere sonrasi bayat anahtarlar serbest kaldi (h3 <= h0 + 50KB)', h3 - h0 <= 50_000, true);

{
    // Dahili Map'leri gozlemle: createRateLimiter sirasinda yaratilan Map orneklerini yakala.
    const Orig = Map; const created: Map<string, unknown>[] = [];
    (globalThis as any).Map = class extends Orig<string, unknown> { constructor(...a: any[]) { super(...(a as [])); created.push(this); } };
    let t2 = 0;
    const l2 = createRateLimiter({ windowMs: 60_000, max: 100, maxConcurrent: 1000, now: () => t2 });
    (globalThis as any).Map = Orig;
    for (let i = 0; i < 10_000; i++) { const k = 'k' + (i % 1000); if (l2.tryAcquire(k).ok) l2.release(k); t2 += 1; }
    const sizes1 = created.map(m => m.size);
    t2 += 10 * 60_000;
    l2.tryAcquire('fresh'); l2.release('fresh');
    const sizes2 = created.map(m => m.size);
    console.log(`Map boyutlari [hits, active]: dolu=${JSON.stringify(sizes1)} pencere sonrasi+1 yeni anahtar=${JSON.stringify(sizes2)}`);
    check('[KABUL EDILMIS LOW] pencere sonrasi hits haritasi bosalir (yalniz taze anahtar kalir)', sizes2[0] <= 1, true);
}
console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
