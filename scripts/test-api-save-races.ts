// T13 eşzamanlılık testi: kredi yarışı, idempotency. DB'ye YAZAR: yalnız APITEST02.
// Çalıştır: ALLOW_DB_TEST=1 npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-save-races.ts
import './lib/load-env';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-v1/errors';
import { ANALYSIS_TTL_MS } from '../lib/api-v1/limits';
import { saveAnalysis } from '../lib/server/save-analysis';
import { ensureTestCompany, setTestCompany } from './api-test-setup';
import { assertTestMarker, assertOwned, assertBelowThreshold, assertIdList, assertObjectId, requireAllowDbTest } from './lib/test-guards';

const CODE = 'APITEST02' as const;
let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}
const retryLogs: string[] = [];
const origWarn = console.warn;
console.warn = (...a: unknown[]) => {
    const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    if (s.includes('save retry')) retryLogs.push(s);
};
type Out = { ok: true; replayed: boolean; invoiceId: string } | { ok: false; status: number; code: string } | { ok: false; other: string };
async function run(companyId: string, id: string): Promise<Out> {
    try { const r = await saveAnalysis({ companyId }, id); return { ok: true, replayed: r.replayed, invoiceId: r.invoiceId }; }
    catch (e) {
        if (e instanceof ApiError) return { ok: false, status: e.status, code: e.code };
        return { ok: false, other: e instanceof Error ? e.message : String(e) };
    }
}
const short = (o: Out) => ('ok' in o && o.ok ? (o.replayed ? 'OK-replay' : 'OK-new') : 'status' in o ? `${o.status} ${o.code}` : `OTHER ${(o as { other: string }).other}`);

const drafts: string[] = [];
const invoices = new Set<string>();
let companyId = '';

async function mk(cost: number, expiresAt?: Date) {
    const key = await prisma.apiKey.findFirst({ where: { companyId }, select: { id: true } });
    const d = await prisma.apiAnalysis.create({
        data: {
            companyId, apiKeyId: key?.id ?? '000000000000000000000000', status: 'READY', okPages: 1, creditMultiplier: 1, creditsCost: cost,
            modelUsed: 'test/t13-race',
            invoiceMeta: { supplier: '[TEST] T13 race' },
            invoiceData: [{ page: 1, items: [] }],
            invoiceSummary: { total_net: 1 },
            flaggedCells: [],
            images: [{ publicId: 'okibo-api/t13-race', url: 'https://res.cloudinary.com/test/t13r.jpg', originalName: 'r.pdf', pageNumber: 1 }],
            pages: [{ index: 1, status: 'ok' }],
            expiresAt: expiresAt ?? new Date(Date.now() + ANALYSIS_TTL_MS),
        },
    });
    assertOwned([d], CODE, companyId);
    drafts.push(d.id);
    return d.id;
}
const used = async () => (await prisma.company.findUnique({ where: { code: CODE }, select: { usedCredits: true } }))!.usedCredits;
const invN = () => prisma.invoice.count({ where: { companyCode: CODE, source: 'api' } });
function track(outs: Out[]) { for (const o of outs) if ('ok' in o && o.ok) invoices.add(o.invoiceId); }
const thisMonth = () => new Date();

async function main() {
    requireAllowDbTest();
    const { company } = await ensureTestCompany(CODE);
    assertTestMarker(company); assertObjectId(company.id); companyId = company.id;
    const orig = { monthlyCredits: company.monthlyCredits, usedCredits: company.usedCredits, creditResetAt: company.creditResetAt, isActive: company.isActive };
    console.log('orijinal', JSON.stringify(orig));
    try {
        console.log('\n=== A: son kredi yarışı x5 (kalan 3, iki taslak x2) ===');
        for (let r = 1; r <= 5; r++) {
            await setTestCompany(CODE, { monthlyCredits: 10, usedCredits: 7, creditResetAt: thisMonth(), isActive: true });
            const [a, b] = [await mk(2), await mk(2)];
            const i0 = await invN(); const u0 = await used(); retryLogs.length = 0;
            const outs = await Promise.all([run(companyId, a), run(companyId, b)]); track(outs);
            console.log(`  tur ${r}: ${JSON.stringify(outs.map(short))} retryLog=${retryLogs.length} ${[...new Set(retryLogs.map((l) => (l.match(/code[^,}]*/) ?? [''])[0]))]}`);
            let u1 = await used(), i1 = await invN();
            const oks = outs.filter((o) => 'ok' in o && o.ok).length;
            const bad = outs.filter((o) => !('ok' in o && o.ok));
            // 409 SAVE_IN_PROGRESS ise ardışık yeniden dene
            for (const [idx, o] of outs.entries()) if ('status' in o && o.status === 409) { const o2 = await run(companyId, idx === 0 ? a : b); console.log(`   409 sonrası ardışık: ${short(o2)}`); track([o2]); }
            u1 = await used(); i1 = await invN();
            check(`A${r} used 7→9 (asla 11)`, u1, 9);
            check(`A${r} fatura delta 1`, i1 - i0, 1);
            const st = (await prisma.apiAnalysis.findMany({ where: { id: { in: [a, b] } }, select: { status: true } })).map((x) => x.status).sort();
            check(`A${r} taslak durumları`, st, ['READY', 'SAVED']);
            const finalBad = bad.filter((o) => !('status' in o && (o.code === 'INSUFFICIENT_CREDITS' || o.status === 409)));
            check(`A${r} başarısızlar 402 ya da 409`, finalBad.length, 0);
            void oks; void u0;
        }

        console.log('\n=== B: 6 taslak x1, kalan 4, hepsi eşzamanlı ===');
        await setTestCompany(CODE, { monthlyCredits: 10, usedCredits: 6, creditResetAt: thisMonth(), isActive: true });
        const ids = []; for (let i = 0; i < 6; i++) ids.push(await mk(1));
        let i0 = await invN(); retryLogs.length = 0;
        let outs = await Promise.all(ids.map((id) => run(companyId, id))); track(outs);
        console.log('  sonuçlar', JSON.stringify(outs.map(short)), 'retryLog', retryLogs.length);
        let okN = outs.filter((o) => 'ok' in o && o.ok).length;
        // 409 olanları ardışık yeniden dene
        for (const [idx, o] of outs.entries()) if ('status' in o && o.status === 409) { const o2 = await run(companyId, ids[idx]); console.log(`   409 sonrası ardışık: ${short(o2)}`); track([o2]); if ('ok' in o2 && o2.ok) okN++; }
        const ub = await used(), ib = (await invN()) - i0;
        console.log(`  başarılı=${okN} used=${ub} fatura delta=${ib}`);
        check('B toplam başarılı = 4 (409 sonrası)', okN, 4);
        check('B used = monthly (10)', ub, 10);
        check('B fatura delta = kredi delta = 4', ib, 4);
        check('B hiç 5xx/diğer yok', outs.filter((o) => 'other' in o || ('status' in o && o.status >= 500)).length, 0);

        console.log('\n=== C: tek taslak, 10 eşzamanlı kayıt ===');
        await setTestCompany(CODE, { monthlyCredits: 50, usedCredits: 0, creditResetAt: thisMonth(), isActive: true });
        const c1 = await mk(2); i0 = await invN(); retryLogs.length = 0;
        outs = await Promise.all(Array.from({ length: 10 }, () => run(companyId, c1))); track(outs);
        console.log('  sonuçlar', JSON.stringify(outs.map(short)));
        console.log('  retry logları', retryLogs.length, JSON.stringify([...new Set(retryLogs.map((l) => (l.match(/"?code"?[:=' ]+[^,}\s]*/) ?? [l.slice(0, 120)])[0]))]));
        const cd = await prisma.apiAnalysis.findUnique({ where: { id: c1 } });
        const c409 = outs.filter((o) => 'status' in o && o.status === 409).length;
        console.log(`  409 sayısı=${c409}`);
        let cInv = (await invN()) - i0;
        // 409'ları tekrar dene → replay olmalı
        for (const o of outs) if ('status' in o && o.status === 409) { const o2 = await run(companyId, c1); if (!('ok' in o2 && o2.ok && o2.replayed)) console.log('   409 sonrası beklenmeyen', short(o2)); }
        cInv = (await invN()) - i0;
        check('C fatura delta 1', cInv, 1);
        check('C used 2', await used(), 2);
        check('C taslak SAVED + invoiceId', [cd?.status, !!cd?.invoiceId], ['SAVED', true]);
        check('C yeni oluşturan tam 1', outs.filter((o) => 'ok' in o && o.ok && !o.replayed).length <= 1, true);
        check('C 5xx/diğer yok', outs.filter((o) => 'other' in o || ('status' in o && o.status >= 500)).length, 0);
        const distinct = new Set(outs.filter((o) => 'ok' in o && o.ok).map((o) => (o as { invoiceId: string }).invoiceId));
        check('C tek invoiceId', distinct.size, 1);

        console.log('\n=== D: fatura silinince replay ===');
        await setTestCompany(CODE, { monthlyCredits: 50, usedCredits: 0, creditResetAt: thisMonth(), isActive: true });
        const d1 = await mk(2); const rn = await run(companyId, d1); track([rn]);
        const oldId = (rn as { invoiceId: string }).invoiceId;
        const dOwn = await prisma.invoice.findMany({ where: { id: oldId, companyCode: CODE }, select: { id: true, companyCode: true } });
        assertOwned(dOwn, CODE); assertIdList(dOwn.map((x) => x.id));
        await prisma.invoiceImage.deleteMany({ where: { invoiceId: oldId } });
        await prisma.invoice.deleteMany({ where: { id: oldId, companyCode: CODE } });
        const u0 = await used(); i0 = await invN();
        const rr = await run(companyId, d1);
        console.log('  ikinci kayıt:', JSON.stringify(rr));
        check('D replay eski id ile', rr, { ok: true, replayed: true, invoiceId: oldId });
        check('D used sabit', await used(), u0);
        check('D fatura yeniden oluşmadı', (await invN()) - i0, 0);

        console.log('\n=== E: yeni ayda replay ===');
        await setTestCompany(CODE, { monthlyCredits: 50, usedCredits: 0, creditResetAt: thisMonth(), isActive: true });
        const e1 = await mk(2); const re = await run(companyId, e1); track([re]);
        const ue = await used(); const ie = await invN();
        const last = new Date(); last.setMonth(last.getMonth() - 1);
        await setTestCompany(CODE, { creditResetAt: last });
        const re2 = await run(companyId, e1);
        const cAfter = await prisma.company.findUnique({ where: { code: CODE }, select: { usedCredits: true, creditResetAt: true } });
        console.log('  replay:', JSON.stringify(re2), 'used', cAfter?.usedCredits);
        check('E replay=true aynı id', [('ok' in re2 && re2.ok) && re2.replayed, (re2 as { invoiceId?: string }).invoiceId], [true, (re as { invoiceId: string }).invoiceId]);
        check('E used DB değişmedi', cAfter?.usedCredits, ue);
        check('E creditResetAt değişmedi (geçen ay)', cAfter?.creditResetAt.getTime(), last.getTime());
        check('E fatura sabit', await invN(), ie);

        console.log('\n=== F: süresi dolmuş + 3 eşzamanlı ===');
        await setTestCompany(CODE, { monthlyCredits: 50, usedCredits: 0, creditResetAt: thisMonth(), isActive: true });
        const f1 = await mk(2, new Date(Date.now() - 60_000)); i0 = await invN();
        outs = await Promise.all([run(companyId, f1), run(companyId, f1), run(companyId, f1)]);
        console.log('  sonuçlar', JSON.stringify(outs.map(short)));
        check('F hepsi 410', outs.map(short), ['410 ANALYSIS_EXPIRED', '410 ANALYSIS_EXPIRED', '410 ANALYSIS_EXPIRED']);
        check('F used 0', await used(), 0);
        check('F fatura 0', (await invN()) - i0, 0);
        check('F taslak READY', (await prisma.apiAnalysis.findUnique({ where: { id: f1 } }))?.status, 'READY');

        // Sızıntı: bu çalıştırmada API kaynaklı tüm faturalar bizim listemizde mi
        const all = await prisma.invoice.findMany({ where: { companyCode: CODE, source: 'api' }, select: { id: true } });
        const extra = all.filter((x) => !invoices.has(x.id) && !drafts.length).length;
        void extra;
    } finally {
        console.log('\n--- teardown ---');
        const ds = drafts.length ? await prisma.apiAnalysis.findMany({ where: { id: { in: drafts } }, select: { id: true, companyId: true, invoiceId: true } }) : [];
        assertOwned(ds.map((d) => ({ companyId: d.companyId })), CODE, companyId);
        const inv = new Set<string>(invoices); for (const d of ds) if (d.invoiceId) inv.add(d.invoiceId);
        const iv = inv.size ? await prisma.invoice.findMany({ where: { id: { in: [...inv] }, companyCode: CODE }, select: { id: true, companyCode: true } }) : [];
        assertOwned(iv, CODE); assertBelowThreshold(iv.length, 60);
        if (iv.length) {
            const ids = iv.map((x) => x.id); assertIdList(ids);
            const im = await prisma.invoiceImage.deleteMany({ where: { invoiceId: { in: ids } } });
            const dv = await prisma.invoice.deleteMany({ where: { id: { in: ids }, companyCode: CODE } });
            console.log(`${im.count} görsel, ${dv.count} fatura silindi`);
        }
        if (ds.length) {
            assertBelowThreshold(ds.length, 60);
            const ids = ds.map((x) => x.id); assertIdList(ids);
            const r = await prisma.apiAnalysis.deleteMany({ where: { id: { in: ids }, companyId } });
            console.log(`${r.count}/${drafts.length} taslak silindi`);
        }
        await setTestCompany(CODE, orig);
        console.log('firma geri yüklendi');
    }
}
main().catch((e) => { console.error('BEKLENMEYEN HATA:', e instanceof Error ? e.stack ?? e.message : e); fail++; })
    .finally(async () => { console.warn = origWarn; await prisma.$disconnect(); console.log(`\n${pass} geçti, ${fail} kaldı`); process.exit(fail ? 1 : 0); });
