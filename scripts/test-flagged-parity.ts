// Bağımsız parite testi: istemci mantığı (app/page.tsx saveAndContinue + app/review/page.tsx allSuspicious/buildFlaggedPayload)
// birebir kopyalanıp lib/assemble.ts + lib/flagged.ts çıktısıyla karşılaştırılır.
import { assembleInvoice } from '../lib/assemble';
import { buildFlaggedCells } from '../lib/flagged';
import { normalizePageItems } from '../lib/normalize';
import { findSuspiciousCells, cellKey, type SuspicionField, type SuspicionReason } from '../lib/suspicion';
import { findCulpritLine, findOutlierLines } from '../lib/reconcile';

// ---- İSTEMCİ: app/page.tsx saveAndContinue (satır ~328-337) ----
function clientAssemble(done: any[]) {
    const invoiceMeta = done.find(p => p.result?.invoice_meta)?.result?.invoice_meta ?? {};
    const invoiceSummary = [...done].reverse().find(p => p.result?.invoice_summary)?.result?.invoice_summary ?? null;
    const invoiceData = done.map((p, index) => ({
        page: index + 1,
        items: normalizePageItems(p.result?.invoice_data || []),
    }));
    return { invoiceMeta, invoiceData, invoiceSummary };
}

// ---- İSTEMCİ: app/review/page.tsx (useMemo gövdeleri + buildFlaggedPayload) ----
function clientFlagged(invoiceData: any[], invoiceSummary: any) {
    const suspicious = (() => {
        const map = new Map<string, SuspicionReason>();
        findSuspiciousCells(invoiceData).forEach(c => {
            const key = cellKey(c.page, c.row, c.field);
            if (!map.has(key)) map.set(key, c.reason);
        });
        return map;
    })();
    const culprit = findCulpritLine(invoiceData, invoiceSummary?.total_net ?? invoiceSummary?.Zwischensumme);
    const outliers = (invoiceSummary?.total_net ? [] : findOutlierLines(invoiceData));
    const allSuspicious = (() => {
        const map = new Map(suspicious);
        if (culprit) {
            for (const field of ['Netto', 'Menge'] as SuspicionField[]) {
                map.set(cellKey(culprit.page, culprit.row, field), 'lineBreaksTotal' as SuspicionReason);
            }
        }
        outliers.forEach(o => {
            map.set(cellKey(o.page, o.row, 'Netto'), 'outlierLine' as SuspicionReason);
        });
        return map;
    })();
    const buildFlaggedPayload = (keys: Set<string>) =>
        [...keys].map(key => {
            const [page, row, field] = key.split(':');
            const item = invoiceData[Number(page)]?.items?.[Number(row)];
            return {
                page: Number(page) + 1,
                row: Number(row) + 1,
                field,
                reason: allSuspicious.get(key) ?? 'manual',
                product: item?.ArtikelBez ?? '',
                articleNumber: item?.ArtikelNumber ?? '',
                value: item ? (item as any)[field] : null,
            };
        });
    return buildFlaggedPayload(new Set(allSuspicious.keys()));
}

let pass = 0, fail = 0;
function parity(name: string, okResults: any[]) {
    // istemci: sessionStorage JSON gidiş-dönüşü dahil
    const c = clientAssemble(okResults);
    const cRound = JSON.parse(JSON.stringify(c));
    const cFlag = clientFlagged(cRound.invoiceData, cRound.invoiceSummary);
    const m = assembleInvoice(okResults);
    const mFlag = buildFlaggedCells(m.invoiceData, m.invoiceSummary);
    const a = JSON.stringify(cRound), b = JSON.stringify(m);
    const fa = JSON.stringify(cFlag), fb = JSON.stringify(mFlag);
    const ok1 = a === b, ok2 = fa === fb;
    console.log(`${ok1 ? '✅' : '❌'} ${name} [assemble] (flagged=${cFlag.length})`);
    if (!ok1) console.log('  istemci:', a, '\n  modul  :', b);
    console.log(`${ok2 ? '✅' : '❌'} ${name} [flagged]`);
    if (!ok2) console.log('  istemci:', fa, '\n  modul  :', fb);
    ok1 ? pass++ : fail++;
    ok2 ? pass++ : fail++;
    return { cFlag, mFlag };
}

const L518 = { ArtikelNumber: '518', ArtikelBez: 'Yayla Truthahnsalami', Kolli: '-0,38', Inhalt: '16', Menge: '-6,00', Preis: '0,900', Netto: '-5,40' };
const L714 = { ArtikelNumber: '714', ArtikelBez: 'Iade B', Kolli: '-0,42', Inhalt: '12', Menge: '-5,00', Preis: '0,900', Netto: '-4,50' };
const ZERO = { ArtikelNumber: '900', ArtikelBez: 'Sifir', Kolli: '0,00', Inhalt: '24', Preis: '0,609', Netto: '0,00' };
const N1 = { ArtikelNumber: '100', ArtikelBez: 'Normal 1', Kolli: '2,00', Inhalt: '6', Menge: '12,00', Preis: '2,399', Netto: '28,79' };
const N2 = { ArtikelNumber: '101', ArtikelBez: 'Normal 2', Kolli: '2,00', Inhalt: '6', Menge: '12,00', Preis: '2,399', Netto: '28,79' };
const BAD = { ArtikelNumber: '102', ArtikelBez: 'Bozuk', Kolli: '1,00', Inhalt: '25', Menge: '25,00', Preis: '11,000', Netto: '275,00' };
const page = (items: any[], extra: any = {}) => ({ result: { invoice_data: items, ...extra } });
const items = () => [L518, L714, ZERO, N1, N2].map(x => ({ ...x }));
// 28,79*2 -5,40 -4,50 + 0 = 47,68
const correct = 47.68;

console.log('--- gercekci sayfa, ozet varyantlari ---');
parity('ozet_yok_null', [page(items())]);
parity('total_net_eslesiyor', [page(items(), { invoice_summary: { total_net: String(correct).replace('.', ',') } })]);
parity('total_net_sayi_eslesiyor', [page(items(), { invoice_summary: { total_net: correct } })]);
parity('total_net_0', [page(items(), { invoice_summary: { total_net: 0 } })]);
parity('yalniz_Zwischensumme', [page(items(), { invoice_summary: { Zwischensumme: '47,68' } })]);
parity('yalniz_Zwischensumme_uyusmaz', [page(items(), { invoice_summary: { Zwischensumme: '50,00' } })]);
const culpritCase = [page([N1, N2, BAD].map(x => ({ ...x })), { invoice_summary: { total_net: '57,58' } })];
const r = parity('total_net_tek_satir_suclu', culpritCase);
console.log('  suclu hucreler:', r.cFlag.filter((c: any) => c.reason === 'lineBreaksTotal').map((c: any) => `${c.row}:${c.field}`).join(','));
parity('total_net_uyusmaz_genel', [page(items(), { invoice_summary: { total_net: '99,99' } })]);
parity('summary_bos_nesne', [page(items(), { invoice_summary: {} })]);

console.log('\n--- cok sayfa ---');
parity('3_sayfa_orta_bos', [
    page([N1, BAD].map(x => ({ ...x })), { invoice_summary: { total_net: '10,00' } }),
    { result: { invoice_meta: { invoice_number: 'X1' }, invoice_data: [] } },
    page([N2, L518].map(x => ({ ...x })), { invoice_summary: { total_net: '57,58' } }),
]);
parity('3_sayfa_sucu_ikinci_sayfada', [
    page([N1].map(x => ({ ...x }))),
    page([BAD].map(x => ({ ...x }))),
    page([N2].map(x => ({ ...x })), { invoice_summary: { total_net: '57,58' } }),
]);
parity('sonuc_null_ve_result_yok', [{ result: null }, { }, page(items())]);

console.log('\n--- ayni hucre hem supheli hem suclu ---');
const both = [page([
    { ...N1 }, { ...N2 },
    { ArtikelNumber: '102', ArtikelBez: 'Bozuk', Kolli: '1,00', Inhalt: '25', Menge: '20,00', Preis: '11,000', Netto: '275,00' },
], { invoice_summary: { total_net: '57,58' } })];
const rb = parity('supheli_ve_suclu_ust_uste', both);
const sc = rb.cFlag.filter((c: any) => c.row === 3);
console.log('  satir3 hucreleri:', JSON.stringify(sc.map((c: any) => `${c.field}:${c.reason}`)));
// outlier ust uste (ozet yok)
parity('ozet_yok_outlier_ustuste', [page([
    { ...N1 }, { ...N2 }, { ...N1 }, { ...N2 },
    { ArtikelNumber: '9', ArtikelBez: 'Pahali', Kolli: '1,00', Inhalt: '1', Menge: '1,00', Preis: '240,000', Netto: '999,00' },
])]);

console.log('\n--- anlamli (bayraklı) fixture: EURO PALETTE sucu, ust uste ---');
const PAL = { ArtikelNumber: '1', ArtikelBez: 'EURO PALETTE A KLASS', Kolli: '1', Inhalt: '25', Menge: '25', Preis: '11,00', Netto: '275,00' };
const K1 = { ArtikelNumber: '2', ArtikelBez: 'CIZI', Kolli: '1', Inhalt: '12', Menge: '12', Preis: '1,65', Netto: '19,80' };
const K2 = { ArtikelNumber: '3', ArtikelBez: 'HALK', Kolli: '1', Inhalt: '8', Menge: '8', Preis: '1,63', Netto: '13,04' };
const K3 = { ArtikelNumber: '4', ArtikelBez: 'SAKLIKOY', Kolli: '1', Inhalt: '8', Menge: '8', Preis: '2,82', Netto: '22,56' };
const dt = '66,40';
const rp = parity('palette_suclu_total_net', [page([PAL, K1, K2, K3].map(x => ({ ...x })), { invoice_summary: { total_net: dt } })]);
const sch = rp.cFlag.filter((c: any) => c.reason === 'lineBreaksTotal');
console.log('  suclu:', JSON.stringify(sch.map((c: any) => `${c.page}:${c.row}:${c.field}:${c.product}`)));
if (sch.length !== 2) { console.log('❌ palette sucu beklenen 2 hucre'); fail++; } else pass++;
parity('palette_Zwischensumme', [page([PAL, K1, K2, K3].map(x => ({ ...x })), { invoice_summary: { Zwischensumme: dt } })]);
parity('palette_ozet_yok_outlier', [page([PAL, K1, K2, K3].map(x => ({ ...x })))]);
// sucu satirda ayrica supheli hucre (Menge uyusmuyor) -> culprit uzerine yazar, anahtar sirasi korunur
const PAL2 = { ...PAL, Menge: '20' };
const rs = parity('palette_supheli_ve_suclu_ust_uste', [page([K1, PAL2, K2, K3].map(x => ({ ...x })), { invoice_summary: { total_net: dt } })]);
console.log('  hucreler:', JSON.stringify(rs.cFlag.map((c: any) => `${c.row}:${c.field}:${c.reason}`)));
// iade + sifir + ondalik satirlar + bayrakli sucu, cok sayfa, bos orta sayfa
const mp = parity('3_sayfa_bos_orta_bayrakli', [
    page([L518, K1, ZERO].map(x => ({ ...x })), { invoice_summary: { total_net: '1,00' } }),
    { result: { invoice_meta: { invoice_number: 'X1' }, invoice_data: [] } },
    page([PAL, K2, K3, L714, { ...K1, Preis: '0' }].map(x => ({ ...x })), { invoice_summary: { total_net: dt } }),
]);
console.log('  bayrak sayisi:', mp.cFlag.length, JSON.stringify(mp.cFlag.map((c: any) => `${c.page}:${c.row}:${c.field}:${c.reason}`)));

console.log(`\n${pass} gecti, ${fail} kaldi`);
process.exit(fail ? 1 : 0);
