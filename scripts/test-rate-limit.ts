// Hız sınırlayıcının testi (plan T5, §3). Saat enjekte edilir.
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-rate-limit.ts
import { createRateLimiter, acquireAnalyzeSlots } from '../lib/rate-limit';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

const HOUR = 60 * 60 * 1000;
let t = 0;
const now = () => t;
const perKeyLimiter = () => createRateLimiter({ windowMs: HOUR, max: 60, maxConcurrent: 2, now });
const globalLimiter = () => createRateLimiter({ windowMs: HOUR, max: Infinity, maxConcurrent: 4, now });
const G = '__global__';

console.log('--- createRateLimiter ---');
{
    t = 0;
    const l = perKeyLimiter();
    let okCount = 0;
    for (let i = 0; i < 60; i++) { if (l.tryAcquire('k').ok) okCount++; l.release('k'); }
    check('pencere_60_gecer', okCount, 60);
    t = 1000;
    const r = l.tryAcquire('k');
    check('pencere_61_reddedilir WINDOW', r.ok ? 'ok' : r.reason, 'WINDOW');
    check('pencere_61 retryAfterSec > 0', !r.ok && r.retryAfterSec > 0, true);
    check('pencere_61 retryAfterSec = 3599', r.ok ? null : r.retryAfterSec, 3599);

    t = HOUR - 1;
    const r2 = l.tryAcquire('k');
    check('pencere_dolmadan_hala_red', r2.ok ? 'ok' : r2.reason, 'WINDOW');
    t = HOUR;
    check('pencere_dolunca_acilir', l.tryAcquire('k').ok, true);
}
{
    t = 0;
    const l = perKeyLimiter();
    check('eszamanlilik_2 #1', l.tryAcquire('k').ok, true);
    check('eszamanlilik_2 #2', l.tryAcquire('k').ok, true);
    const r = l.tryAcquire('k');
    check('eszamanlilik_2 #3 CONCURRENCY', r.ok ? 'ok' : r.reason, 'CONCURRENCY');
    check('eszamanlilik_2 #3 retryAfterSec = 5', r.ok ? null : r.retryAfterSec, 5);
    l.release('k');
    check('eszamanlilik_2 release sonrasi gecer', l.tryAcquire('k').ok, true);
    check('anahtarlar_bagimsiz', l.tryAcquire('baska').ok, true);
}
{
    t = 0;
    const l = perKeyLimiter();
    l.release('k'); // hiç alınmamış
    l.tryAcquire('k');
    l.release('k');
    l.release('k'); // çift release
    const got = [l.tryAcquire('k').ok, l.tryAcquire('k').ok, l.tryAcquire('k').ok];
    check('cift_release_negatife_dusmez', got, [true, true, false]);
}
{
    t = 0;
    const l = createRateLimiter({ windowMs: HOUR, max: 3, maxConcurrent: 1, now });
    check('kota #1', l.tryAcquire('k').ok, true);
    const rejected = [1, 2, 3, 4, 5].map(() => { const r = l.tryAcquire('k'); return r.ok ? 'ok' : r.reason; });
    check('esz_red x5', rejected, ['CONCURRENCY', 'CONCURRENCY', 'CONCURRENCY', 'CONCURRENCY', 'CONCURRENCY']);
    l.release('k');
    const a2 = l.tryAcquire('k').ok; l.release('k');
    const a3 = l.tryAcquire('k').ok; l.release('k');
    const r4 = l.tryAcquire('k');
    check('reddedilen_istek_kota_yemez (2 hak kaldi, 4. WINDOW)', [a2, a3, r4.ok ? 'ok' : r4.reason], [true, true, 'WINDOW']);
    // WINDOW reddi de pencereye yazılmaz: en eski kayıt düşünce tek hak açılır
    t = HOUR / 2;
    for (let i = 0; i < 5; i++) l.tryAcquire('k'); // yazılsaydı t=HOUR'da hâlâ pencerede olurdu
    t = HOUR;
    const b1 = l.tryAcquire('k').ok; l.release('k');
    const b2 = l.tryAcquire('k').ok; l.release('k');
    const b3 = l.tryAcquire('k').ok; l.release('k');
    const b4 = l.tryAcquire('k');
    check('window_reddi_kota_yemez', [b1, b2, b3, b4.ok ? 'ok' : b4.reason], [true, true, true, 'WINDOW']);
}
{
    t = 0;
    const g = globalLimiter();
    const got = [1, 2, 3, 4].map(() => g.tryAcquire(G).ok);
    const r5 = g.tryAcquire(G);
    check('global_4_esz', got, [true, true, true, true]);
    check('global_5ci_reddedilir CONCURRENCY', r5.ok ? 'ok' : r5.reason, 'CONCURRENCY');
    g.release(G);
    check('global_release_sonrasi_gecer', g.tryAcquire(G).ok, true);
    // max: Infinity → saatlik pencere hiç dolmaz
    for (let i = 0; i < 4; i++) g.release(G);
    let many = 0;
    for (let i = 0; i < 1000; i++) { if (g.tryAcquire(G).ok) many++; g.release(G); }
    check('global_infinity_pencere_yok 1000/1000', many, 1000);
}

console.log('\n--- acquireAnalyzeSlots ---');
{
    t = 0;
    const g = globalLimiter(), p = perKeyLimiter();
    const a1 = acquireAnalyzeSlots(g, p, 'A');
    const a2 = acquireAnalyzeSlots(g, p, 'A');
    const a3 = acquireAnalyzeSlots(g, p, 'A');
    check('anahtar_red_global_slotu_birakir A#3 CONCURRENCY', [a1.ok, a2.ok, a3.ok ? 'ok' : a3.reason], [true, true, 'CONCURRENCY']);
    // global sayaç 2 kalmalı: başka anahtarlar 2 slot daha alır, 5. SERVER_BUSY
    const b1 = acquireAnalyzeSlots(g, p, 'B');
    const c1 = acquireAnalyzeSlots(g, p, 'C');
    const d1 = acquireAnalyzeSlots(g, p, 'D');
    check('anahtar_red_global_slotu_birakir global=2', [b1.ok, c1.ok, d1.ok ? 'ok' : d1.reason], [true, true, 'SERVER_BUSY']);
    for (const s of [a1, a2, b1, c1]) if (s.ok) s.release();
    const others = ['B', 'B', 'C', 'C'].map(k => acquireAnalyzeSlots(g, p, k).ok);
    const e = acquireAnalyzeSlots(g, p, 'E');
    check('anahtar_red_sonrasi baska anahtarlar 4 slot alir', [...others, e.ok ? 'ok' : e.reason], [true, true, true, true, 'SERVER_BUSY']);
}
{
    t = 0;
    const g = globalLimiter(), p = perKeyLimiter();
    const holders = ['X1', 'X2', 'X3', 'X4'].map(k => acquireAnalyzeSlots(g, p, k));
    const busy = [1, 2, 3, 4, 5].map(() => { const r = acquireAnalyzeSlots(g, p, 'K'); return r.ok ? 'ok' : r.reason; });
    check('global_red SERVER_BUSY x5', busy, ['SERVER_BUSY', 'SERVER_BUSY', 'SERVER_BUSY', 'SERVER_BUSY', 'SERVER_BUSY']);
    const rb = acquireAnalyzeSlots(g, p, 'K');
    check('global_red retryAfterSec = 5', rb.ok ? null : rb.retryAfterSec, 5);
    for (const h of holders) if (h.ok) h.release();
    let okCount = 0;
    for (let i = 0; i < 60; i++) { const s = acquireAnalyzeSlots(g, p, 'K'); if (s.ok) { okCount++; s.release(); } }
    const r61 = acquireAnalyzeSlots(g, p, 'K');
    check('global_red_anahtar_kotasi_yemez 60 gecer', okCount, 60);
    check('global_red_anahtar_kotasi_yemez 61. WINDOW', r61.ok ? 'ok' : r61.reason, 'WINDOW');
    // anahtar WINDOW reddinde de global slot bırakıldı: 4 global slot boş
    const free = ['Y1', 'Y2', 'Y3', 'Y4'].map(k => acquireAnalyzeSlots(g, p, k).ok);
    check('window_reddi_global_slotu_birakir', free, [true, true, true, true]);
}
{
    t = 0;
    const g = globalLimiter(), p = perKeyLimiter();
    const A = acquireAnalyzeSlots(g, p, 'K');
    if (A.ok) { A.release(); A.release(); }
    const B = acquireAnalyzeSlots(g, p, 'K');
    const C = acquireAnalyzeSlots(g, p, 'K');
    const D = acquireAnalyzeSlots(g, p, 'K');
    check('cift_release_baska_istegin_slotunu_bosaltmaz B,C ok D CONCURRENCY',
        [A.ok, B.ok, C.ok, D.ok ? 'ok' : D.reason], [true, true, true, 'CONCURRENCY']);
    // global sayaç 2: 2 slot daha alınır, sonraki SERVER_BUSY
    const e1 = acquireAnalyzeSlots(g, p, 'E1');
    const e2 = acquireAnalyzeSlots(g, p, 'E2');
    const e3 = acquireAnalyzeSlots(g, p, 'E3');
    check('cift_release global sayac 2', [e1.ok, e2.ok, e3.ok ? 'ok' : e3.reason], [true, true, 'SERVER_BUSY']);
}
{
    // a1 ve a2 aynı anahtarda tutulurken a1.release() iki kez: yalnız a1'in slotu boşalmalı
    t = 0;
    const g = globalLimiter(), p = perKeyLimiter();
    const a1 = acquireAnalyzeSlots(g, p, 'K');
    const a2 = acquireAnalyzeSlots(g, p, 'K');
    if (a1.ok) { a1.release(); a1.release(); }
    const a3 = acquireAnalyzeSlots(g, p, 'K');
    const a4 = acquireAnalyzeSlots(g, p, 'K');
    check('cift_release_tutulan_slot a1,a2,a3 ok a4 CONCURRENCY',
        [a1.ok, a2.ok, a3.ok, a4.ok ? 'ok' : a4.reason], [true, true, true, 'CONCURRENCY']);
    // global sayaç 2 (a2, a3): 2 slot daha alınır, sonraki SERVER_BUSY
    const e1 = acquireAnalyzeSlots(g, p, 'E1');
    const e2 = acquireAnalyzeSlots(g, p, 'E2');
    const e3 = acquireAnalyzeSlots(g, p, 'E3');
    check('cift_release_tutulan_slot global sayac 2', [e1.ok, e2.ok, e3.ok ? 'ok' : e3.reason], [true, true, 'SERVER_BUSY']);
}
{
    t = 0;
    const l = createRateLimiter({ windowMs: HOUR, max: 0, maxConcurrent: 2, now });
    const r = l.tryAcquire('k');
    check('max_0 WINDOW retryAfterSec=1 (NaN degil)', r.ok ? 'ok' : [r.reason, r.retryAfterSec], ['WINDOW', 1]);
}

console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
