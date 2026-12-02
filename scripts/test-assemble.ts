// Sunucu tarafı birleştirme + işaretleme paritesi (app/page.tsx saveAndContinue, app/review/page.tsx allSuspicious).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-assemble.ts
import { assembleInvoice } from '../lib/assemble';
import { buildFlaggedCells } from '../lib/flagged';
import { normalizePageItems } from '../lib/normalize';
import { findSuspiciousCells } from '../lib/suspicion';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

const raw = (bez: string, kolli: number, inhalt: number, preis: number, netto: number) =>
    ({ ArtikelNumber: '', ArtikelBez: bez, Kolli: kolli, Inhalt: inhalt, Menge: kolli * inhalt, Preis: preis, Netto: netto });
const item = (bez: string, kolli: number, inhalt: number, preis: number, netto: number) =>
    ({ ...raw(bez, kolli, inhalt, preis, netto), originalNetto: netto }) as any;

console.log('--- assembleInvoice ---');

const r1 = { invoice_data: [raw('A', 1, 12, 1.65, 19.8)] };
const r2 = { invoice_meta: { invoice_number: 'M2' }, invoice_summary: { total_net: 10 }, invoice_data: [raw('B', 1, 8, 1.63, 13.04)] };
const r3 = { invoice_meta: { invoice_number: 'M3' }, invoice_summary: { total_net: 30 }, invoice_data: [raw('C', 1, 8, 2.82, 22.56)] };

check('meta_ilk_dolu_sayfadan', assembleInvoice([{ result: r1 }, { result: r2 }, { result: r3 }]).invoiceMeta, { invoice_number: 'M2' });
check('meta_hic_yoksa_bos_nesne', assembleInvoice([{ result: r1 }]).invoiceMeta, {});
check('ozet_son_dolu_sayfadan', assembleInvoice([{ result: r2 }, { result: r3 }, { result: r1 }]).invoiceSummary, { total_net: 30 });
check('ozet_yoksa_null', assembleInvoice([{ result: r1 }]).invoiceSummary, null);
check('sayfa_numarasi_1den_yeniden', assembleInvoice([{ result: r1 }, { result: r2 }, { result: r3 }]).invoiceData.map(p => p.page), [1, 2, 3]);
check('items_normalizePageItems_ile_ayni',
    assembleInvoice([{ result: r1 }, { result: { invoice_data: undefined } }]).invoiceData,
    [{ page: 1, items: normalizePageItems(r1.invoice_data) }, { page: 2, items: normalizePageItems([]) }]);

console.log('\n--- buildFlaggedCells ---');

// Hem hücre şüphesi hem toplam uyuşmazlığı olmayan temiz fatura
const temiz = [{ page: 1, items: [item('A', 1, 12, 1.65, 19.80), item('B', 1, 8, 1.63, 13.04)] }];
check('temiz_fatura_bos', buildFlaggedCells(temiz, null), []);

// suphe_findSuspiciousCells_ile_ayni: sayfa/satır 1 tabanlı, sıra korunur
const supheli = [
    { page: 1, items: [item('A', 1, 12, 1.65, 19.80), { ...item('B', 1, 8, 1.63, 13.04), Menge: 7 }] },
    { page: 2, items: [{ ...item('C', 1, 8, 2.82, 22.56), Preis: 0 }] },
];
const beklenenSuphe = findSuspiciousCells(supheli as any).map(c => ({ page: c.page + 1, row: c.row + 1, field: c.field, reason: c.reason }));
const gercekSuphe = buildFlaggedCells(supheli as any, null).map(c => ({ page: c.page, row: c.row, field: c.field, reason: c.reason }));
check('suphe_findSuspiciousCells_ile_ayni (dolu)', beklenenSuphe.length > 0, true);
check('suphe_findSuspiciousCells_ile_ayni', gercekSuphe, beklenenSuphe);
const tamHucre = buildFlaggedCells(supheli as any, null)[0];
check('hucre_alanlari', Object.keys(tamHucre), ['page', 'row', 'field', 'reason', 'product', 'articleNumber', 'value']);

// EURO PALETTE: model ağırlığı (25 kg) adet sanmış
const bozuk = [{ page: 1, items: [
    item('EURO PALETTE A KLASS', 1, 25, 11.00, 275.00),
    item('CIZI PEYNIRLI KRAKER', 1, 12, 1.65, 19.80),
    item('HALK KREMALI BISKÜVI', 1, 8, 1.63, 13.04),
    item('SAKLIKÖY CIKOLATALI', 1, 8, 2.82, 22.56),
] }];
const dogruToplam = 11.00 + 19.80 + 13.04 + 22.56;

const sucu = buildFlaggedCells(bozuk as any, { total_net: dogruToplam });
check('sucu_satir_Netto_Menge_lineBreaksTotal',
    sucu.map(c => ({ page: c.page, row: c.row, field: c.field, reason: c.reason, product: c.product })),
    [
        { page: 1, row: 1, field: 'Netto', reason: 'lineBreaksTotal', product: 'EURO PALETTE A KLASS' },
        { page: 1, row: 1, field: 'Menge', reason: 'lineBreaksTotal', product: 'EURO PALETTE A KLASS' },
    ]);
check('sucu_satir_deger', sucu.map(c => c.value), [275, 25]);

check('total_net_varsa_outlier_yok', buildFlaggedCells(bozuk as any, { total_net: 1 }).some(c => c.reason === 'outlierLine'), false);
check('ozet_yoksa_outlier_kullanilir',
    buildFlaggedCells(bozuk as any, null).map(c => ({ row: c.row, field: c.field, reason: c.reason })),
    [{ row: 1, field: 'Netto', reason: 'outlierLine' }]);
check('total_net_0_outlier_calisir (truthy kontrolü)',
    buildFlaggedCells(bozuk as any, { total_net: 0 }).map(c => c.reason), ['outlierLine']);

// Zwischensumme yedeği: total_net yok -> Zwischensumme ile suçlu aranır, outlier da çalışır (total_net falsy)
const zw = buildFlaggedCells(bozuk as any, { Zwischensumme: dogruToplam });
check('Zwischensumme_yedegi',
    zw.map(c => ({ row: c.row, field: c.field, reason: c.reason })),
    [
        { row: 1, field: 'Netto', reason: 'outlierLine' },   // önce culprit Netto eklenir, sonra outlier üzerine yazar
        { row: 1, field: 'Menge', reason: 'lineBreaksTotal' },
    ]);

// Sıra ve üzerine yazma: Menge'de önce quantityMismatch (şüphe), sonra culprit lineBreaksTotal üzerine yazar;
// anahtar sırası ilk ekleme sırasıdır (Map), yani şüpheli hücreler önce, culprit'in yeni anahtarı sonra.
const sira = [{ page: 1, items: [
    { ...item('EURO PALETTE A KLASS', 1, 25, 11.00, 275.00), Menge: 24 }, // Menge: quantityMismatch
    item('CIZI PEYNIRLI KRAKER', 1, 12, 1.65, 19.80),
    { ...item('SAKLIKÖY CIKOLATALI', 1, 8, 2.82, 22.56), Preis: 0 },     // sonradan şüphe (missingValue)
    item('HALK KREMALI BISKÜVI', 1, 8, 1.63, 13.04),
] }];
const siraSonuc = buildFlaggedCells(sira as any, { total_net: dogruToplam });
const siraSuphe = findSuspiciousCells(sira as any);
check('sira_suphe_dolu', siraSuphe.some(c => c.row === 0 && c.field === 'Menge' && c.reason === 'quantityMismatch'), true);
check('sira_uzerine_yazma_ve_anahtar_sirasi',
    siraSonuc.map(c => `${c.row}:${c.field}:${c.reason}`),
    [
        ...siraSuphe.map(c => `${c.row + 1}:${c.field}:${c.row === 0 && c.field === 'Menge' ? 'lineBreaksTotal' : c.reason}`),
        '1:Netto:lineBreaksTotal',
    ].filter((v, i, a) => a.indexOf(v) === i));

console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
process.exit(fail > 0 ? 1 : 0);
