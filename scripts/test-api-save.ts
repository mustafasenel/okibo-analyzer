// Kayıt ve idempotency testi (plan §5, T13). DB'ye YAZAR: yalnız APITEST01 / APITEST02.
// Çalıştır: ALLOW_DB_TEST=1 npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-save.ts
//
// GÜVENLİK: DATABASE_URL canlı DB. Bağlam (ctx) yalnız [TEST] işaretli APITEST0x firmalarından kurulur.
// Firma ayarları yalnız setTestCompany ile değişir. Taslaklar doğrudan apiAnalysis.create ile kurulur.
// Teardown: yalnız bu testin oluşturduğu taslak / fatura / görseller, sahiplik + eşik kontrolüyle ve
// id listesiyle silinir. Test firmaları ve anahtarları yerinde kalır; firma ayarları geri yüklenir.
import './lib/load-env';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-v1/errors';
import { ANALYSIS_TTL_MS } from '../lib/api-v1/limits';
import { saveAnalysis, isRetryable, withTxRetry } from '../lib/server/save-analysis';
import { ensureTestCompany, setTestCompany } from './api-test-setup';
import {
    TestCode,
    assertTestCode,
    assertTestMarker,
    assertOwned,
    assertBelowThreshold,
    assertIdList,
    assertObjectId,
    requireAllowDbTest,
} from './lib/test-guards';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}
async function errOf(p: Promise<unknown>): Promise<{ status: number; code: string; details?: unknown } | 'NO_ERROR' | string> {
    try { await p; return 'NO_ERROR'; } catch (e) {
        if (e instanceof ApiError) return { status: e.status, code: e.code, ...(e.details ? { details: e.details } : {}) };
        return `NON_API_ERROR: ${e instanceof Error ? e.message : String(e)}`;
    }
}

// Bu testin oluşturduğu kayıtlar (teardown yalnız bunları siler).
const createdDrafts: Record<TestCode, string[]> = { APITEST01: [], APITEST02: [] };
const createdInvoices = new Set<string>();

// save retry loglarını yakala (eşzamanlı testte gözlenen Prisma kodları).
const retryLogs: string[] = [];
const origWarn = console.warn;
console.warn = (...args: unknown[]) => {
    const s = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    if (s.includes('save retry')) retryLogs.push(s);
    origWarn(...args);
};

const companies: Partial<Record<TestCode, { id: string; code: TestCode }>> = {};

async function testCompany(code: TestCode) {
    assertTestCode(code);
    const { company } = await ensureTestCompany(code);
    assertTestMarker(company);
    assertObjectId(company.id);
    if (company.code !== code) throw new Error('kod uyuşmazlığı');
    companies[code] = { id: company.id, code };
    return company;
}

async function ctxOf(code: TestCode) {
    assertTestCode(code);
    const c = companies[code];
    if (!c) throw new Error(`firma hazır değil: ${code}`);
    return { companyId: c.id };
}

async function createDraft(code: TestCode, opts: { expiresAt?: Date; creditsCost?: number } = {}) {
    assertTestCode(code);
    const c = companies[code];
    if (!c) throw new Error(`firma hazır değil: ${code}`);
    const key = await prisma.apiKey.findFirst({ where: { companyId: c.id }, select: { id: true, companyId: true } });
    const apiKeyId = key?.id ?? '000000000000000000000000';
    const d = await prisma.apiAnalysis.create({
        data: {
            companyId: c.id,
            apiKeyId,
            status: 'READY',
            okPages: 2,
            creditMultiplier: 1,
            creditsCost: opts.creditsCost ?? 2,
            modelUsed: 'test/t13-model',
            invoiceMeta: { supplier: '[TEST] T13', invoiceNumber: 'T13-1' },
            invoiceData: [
                { page: 1, items: [{ ArtikelNumber: '1', ArtikelBez: 'A', Kolli: 1, Inhalt: 1, Menge: 1, Preis: 1, Netto: 1, MwSt: 7 }] },
                { page: 2, items: [] },
            ],
            invoiceSummary: { total_net: 1, total_vat: 0.07, total_gross: 1.07 },
            flaggedCells: [{ page: 1, row: 0, field: 'Netto', reason: 'test', product: 'A', articleNumber: '1', value: 1 }],
            images: [
                { publicId: 'okibo-api/t13-test-p1', url: 'https://res.cloudinary.com/test/t13-p1.jpg', originalName: 't13.pdf', pageNumber: 1 },
                { publicId: 'okibo-api/t13-test-p2', url: 'https://res.cloudinary.com/test/t13-p2.jpg', originalName: 't13.pdf', pageNumber: 2 },
            ],
            sourcePdfs: [{ publicId: 'okibo-api/t13-test-src', url: 'https://res.cloudinary.com/test/t13.pdf', originalName: 't13.pdf', pageCount: 2, sizeBytes: 1234 }],
            pages: [{ index: 1, status: 'ok' }, { index: 2, status: 'ok' }],
            expiresAt: opts.expiresAt ?? new Date(Date.now() + ANALYSIS_TTL_MS),
        },
    });
    assertOwned([d], code, c.id);
    createdDrafts[code].push(d.id);
    return d;
}

async function credits(code: TestCode) {
    assertTestCode(code);
    return prisma.company.findUnique({
        where: { code },
        select: { usedCredits: true, monthlyCredits: true, creditResetAt: true, isActive: true },
    });
}
const draft = (id: string) => prisma.apiAnalysis.findUnique({ where: { id } });
const invoiceCount = (code: TestCode) => prisma.invoice.count({ where: { companyCode: code } });

async function main() {
    requireAllowDbTest();
    const t0 = new Date();

    console.log('--- isRetryable (saf) ---');
    check('P2034', isRetryable({ code: 'P2034' }), true);
    check('P2028', isRetryable({ code: 'P2028' }), true);
    check('TransientTransactionError mesajı', isRetryable(new Error('Command failed: TransientTransactionError')), true);
    check('Write conflict mesajı', isRetryable(new Error('Write conflict during plan execution')), true);
    check('P2002 değil', isRetryable({ code: 'P2002' }), false);
    check('düz Error değil', isRetryable(new Error('boom')), false);
    check('ApiError değil', isRetryable(new ApiError('ANALYSIS_NOT_FOUND', 'x')), false);
    check('null değil', isRetryable(null), false);

    console.log('\n--- withTxRetry (yazmasız transaction) ---');
    let attempts = 0;
    const exhaustedDefault = await errOf(withTxRetry(async () => { attempts++; throw Object.assign(new Error('conflict'), { code: 'P2034' }); }));
    check('3 deneme', attempts, 3);
    check('tükenince varsayılan 500', exhaustedDefault, { status: 500, code: 'INTERNAL_ERROR' });
    attempts = 0;
    const nonRetry = await errOf(withTxRetry(async () => { attempts++; throw new ApiError('ANALYSIS_EXPIRED', 'x'); }));
    check('ApiError tekrar denenmez (1 deneme)', attempts, 1);
    check('ApiError aynen fırlar', nonRetry, { status: 410, code: 'ANALYSIS_EXPIRED' });
    retryLogs.length = 0;

    // Kurulum
    await testCompany('APITEST01');
    await testCompany('APITEST02');
    const orig = { APITEST01: await credits('APITEST01'), APITEST02: await credits('APITEST02') };
    console.log('başlangıç ayarları:', JSON.stringify(orig));
    const ctx1 = await ctxOf('APITEST01');
    const thisMonth = new Date();

    try {
        console.log('\n--- ilk_kayit_201_kredi_dusur ---');
        await setTestCompany('APITEST01', { monthlyCredits: 50, usedCredits: 5, creditResetAt: thisMonth, isActive: true });
        const d1 = await createDraft('APITEST01');
        const inv0 = await invoiceCount('APITEST01');
        const now1 = new Date();
        const r1 = await saveAnalysis(ctx1, d1.id, now1);
        createdInvoices.add(r1.invoiceId);
        check('replayed=false', r1.replayed, false);
        check('status PENDING', r1.status, 'PENDING');
        check('creditsCharged 2', r1.creditsCharged, 2);
        check('usage', r1.usage, { usedCredits: 7, remainingCredits: 43 });
        check('usedCredits 5→7', (await credits('APITEST01'))?.usedCredits, 7);
        check('fatura +1', (await invoiceCount('APITEST01')) - inv0, 1);
        const inv1 = await prisma.invoice.findUnique({ where: { id: r1.invoiceId }, include: { images: { orderBy: { pageNumber: 'asc' } } } });
        check('fatura companyCode', inv1?.companyCode, 'APITEST01');
        check("source 'api'", inv1?.source, 'api');
        check('fatura PENDING', inv1?.status, 'PENDING');
        check('creditsCost 2', inv1?.creditsCost, 2);
        check('modelUsed', inv1?.modelUsed, 'test/t13-model');
        check('flaggedCells dolu', Array.isArray(inv1?.flaggedCells) && (inv1?.flaggedCells as unknown[]).length, 1);
        check('sourcePdfs dolu', Array.isArray(inv1?.sourcePdfs) && (inv1?.sourcePdfs as unknown[]).length, 1);
        check('invoiceSummary', inv1?.invoiceSummary, { total_net: 1, total_vat: 0.07, total_gross: 1.07 });
        check('2 görsel + pageNumber', inv1?.images.map((i) => [i.pageNumber, i.publicId, i.originalName]), [
            [1, 'okibo-api/t13-test-p1', 't13.pdf'],
            [2, 'okibo-api/t13-test-p2', 't13.pdf'],
        ]);
        const dd1 = await draft(d1.id);
        check('taslak SAVED', dd1?.status, 'SAVED');
        check('taslak invoiceId', dd1?.invoiceId, r1.invoiceId);
        check('taslak savedAt = now', dd1?.savedAt?.getTime(), now1.getTime());
        check('taslak expiresAt = now + 24 sa', dd1?.expiresAt.getTime(), now1.getTime() + ANALYSIS_TTL_MS);

        console.log('\n--- tekrar_ayni_invoiceId_kredi_sabit ---');
        const invBefore = await invoiceCount('APITEST01');
        const r1b = await saveAnalysis(ctx1, d1.id);
        check('replayed=true', r1b.replayed, true);
        check('aynı invoiceId', r1b.invoiceId, r1.invoiceId);
        check('creditsCharged 2', r1b.creditsCharged, 2);
        check('status PENDING', r1b.status, 'PENDING');
        check('usage aynı', r1b.usage, { usedCredits: 7, remainingCredits: 43 });
        check('usedCredits sabit 7', (await credits('APITEST01'))?.usedCredits, 7);
        check('fatura sayısı sabit', await invoiceCount('APITEST01'), invBefore);

        console.log('\n--- claim_expiresAt_uzar ---');
        const shortExp = new Date(Date.now() + 60 * 60 * 1000);
        const d2 = await createDraft('APITEST01', { expiresAt: shortExp });
        const now2 = new Date();
        const r2 = await saveAnalysis(ctx1, d2.id, now2);
        createdInvoices.add(r2.invoiceId);
        const dd2 = await draft(d2.id);
        check('kayıt 201 (replayed=false)', r2.replayed, false);
        check('expiresAt 1 sa → now + 24 sa', dd2?.expiresAt.getTime(), now2.getTime() + ANALYSIS_TTL_MS);
        check('expiresAt uzadı', (dd2?.expiresAt.getTime() ?? 0) > shortExp.getTime(), true);

        console.log('\n--- eszamanli_5_cagri_tek_fatura ---');
        await setTestCompany('APITEST01', { monthlyCredits: 50, usedCredits: 10, creditResetAt: thisMonth, isActive: true });
        const d3 = await createDraft('APITEST01');
        const invC0 = await invoiceCount('APITEST01');
        retryLogs.length = 0;
        const settled = await Promise.allSettled([0, 1, 2, 3, 4].map(() => saveAnalysis(ctx1, d3.id)));
        const outcomes = settled.map((s) => {
            if (s.status === 'fulfilled') return s.value.replayed ? 'replay' : 'created';
            const e = s.reason;
            return e instanceof ApiError ? e.code : `OTHER:${e instanceof Error ? e.message : String(e)}`;
        });
        console.log('eşzamanlı sonuçlar:', JSON.stringify(outcomes));
        console.log('gözlenen retry logları:', JSON.stringify(retryLogs));
        for (const s of settled) if (s.status === 'fulfilled') createdInvoices.add(s.value.invoiceId);
        check('tam 1 created', outcomes.filter((o) => o === 'created').length, 1);
        check('diğerleri replay ya da SAVE_IN_PROGRESS', outcomes.every((o) => o === 'created' || o === 'replay' || o === 'SAVE_IN_PROGRESS'), true);
        const fulfilledIds = new Set(settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value.invoiceId] : [])));
        check('tüm başarılılar aynı invoiceId', fulfilledIds.size, 1);
        const r3 = await saveAnalysis(ctx1, d3.id);
        createdInvoices.add(r3.invoiceId);
        check('sıralı çağrı → replay', r3.replayed, true);
        check('sıralı çağrı aynı invoiceId', fulfilledIds.has(r3.invoiceId), true);
        check('fatura farkı 1', (await invoiceCount('APITEST01')) - invC0, 1);
        check('kredi farkı 2 (10→12)', (await credits('APITEST01'))?.usedCredits, 12);
        check('taslak invoiceId = fatura', (await draft(d3.id))?.invoiceId, r3.invoiceId);
        check('fatura görselleri 2', await prisma.invoiceImage.count({ where: { invoiceId: r3.invoiceId } }), 2);

        console.log('\n--- suresi_dolmus_410 ---');
        const d4 = await createDraft('APITEST01', { expiresAt: new Date(Date.now() - 1000) });
        const u4 = (await credits('APITEST01'))?.usedCredits;
        const inv4 = await invoiceCount('APITEST01');
        check('410 ANALYSIS_EXPIRED', await errOf(saveAnalysis(ctx1, d4.id)), { status: 410, code: 'ANALYSIS_EXPIRED' });
        check('taslak READY kaldı', (await draft(d4.id))?.status, 'READY');
        check('kredi sabit', (await credits('APITEST01'))?.usedCredits, u4);
        check('fatura sabit', await invoiceCount('APITEST01'), inv4);

        console.log('\n--- baska_firma_404 ---');
        await setTestCompany('APITEST02', { monthlyCredits: 50, usedCredits: 0, creditResetAt: thisMonth, isActive: true });
        const d5 = await createDraft('APITEST02');
        const before5 = { a: await credits('APITEST01'), b: await credits('APITEST02'), ia: await invoiceCount('APITEST01'), ib: await invoiceCount('APITEST02') };
        check('APITEST01 bağlamı + APITEST02 taslağı → 404', await errOf(saveAnalysis(ctx1, d5.id)), { status: 404, code: 'ANALYSIS_NOT_FOUND' });
        check('olmayan id → 404', await errOf(saveAnalysis(ctx1, 'ffffffffffffffffffffffff')), { status: 404, code: 'ANALYSIS_NOT_FOUND' });
        const after5 = { a: await credits('APITEST01'), b: await credits('APITEST02'), ia: await invoiceCount('APITEST01'), ib: await invoiceCount('APITEST02') };
        check('iki firmada değişiklik yok', after5, before5);
        check('APITEST02 taslağı READY kaldı', (await draft(d5.id))?.status, 'READY');

        console.log('\n--- yetersiz_kredi_402_taslak_READY ---');
        await setTestCompany('APITEST01', { monthlyCredits: 10, usedCredits: 9, creditResetAt: thisMonth, isActive: true });
        const d6 = await createDraft('APITEST01');
        const inv6 = await invoiceCount('APITEST01');
        check('402 {required:2, remaining:1}', await errOf(saveAnalysis(ctx1, d6.id)), {
            status: 402, code: 'INSUFFICIENT_CREDITS', details: { required: 2, remaining: 1 },
        });
        check('taslak READY kaldı', (await draft(d6.id))?.status, 'READY');
        check('kredi sabit 9', (await credits('APITEST01'))?.usedCredits, 9);
        check('fatura sabit', await invoiceCount('APITEST01'), inv6);
        await setTestCompany('APITEST01', { monthlyCredits: 20 });
        const r6 = await saveAnalysis(ctx1, d6.id);
        createdInvoices.add(r6.invoiceId);
        check('monthlyCredits=20 sonrası 201', r6.replayed, false);
        check('usage 11 / 9', r6.usage, { usedCredits: 11, remainingCredits: 9 });

        console.log('\n--- yeni_ay_sifirlama ---');
        const lastMonth = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - 1, 15, 12, 0, 0);
        await setTestCompany('APITEST01', { monthlyCredits: 50, usedCredits: 49, creditResetAt: lastMonth, isActive: true });
        const d7 = await createDraft('APITEST01');
        const now7 = new Date();
        const r7 = await saveAnalysis(ctx1, d7.id, now7);
        createdInvoices.add(r7.invoiceId);
        const c7 = await credits('APITEST01');
        check('geçen ay 49 kullanılmış → kayıt geçer', r7.replayed, false);
        check('usedCredits = 2', c7?.usedCredits, 2);
        check('creditResetAt = now (bu ay)', c7?.creditResetAt.getTime(), now7.getTime());
        check('usage 2 / 48', r7.usage, { usedCredits: 2, remainingCredits: 48 });

        console.log('\n--- pasif_firma_403 ---');
        await setTestCompany('APITEST01', { monthlyCredits: 50, usedCredits: 0, creditResetAt: thisMonth, isActive: false });
        const d8 = await createDraft('APITEST01');
        const inv8 = await invoiceCount('APITEST01');
        check('403 COMPANY_INACTIVE', await errOf(saveAnalysis(ctx1, d8.id)), { status: 403, code: 'COMPANY_INACTIVE' });
        check('taslak READY kaldı', (await draft(d8.id))?.status, 'READY');
        check('kredi sabit 0', (await credits('APITEST01'))?.usedCredits, 0);
        check('fatura sabit', await invoiceCount('APITEST01'), inv8);
        await setTestCompany('APITEST01', { isActive: true });

        // Bu çalıştırmada t0'dan sonra oluşan tüm test faturaları bizim listemizde olmalı.
        const strays = await prisma.invoice.findMany({
            where: { companyCode: { in: ['APITEST01', 'APITEST02'] }, createdAt: { gte: t0 } },
            select: { id: true },
        });
        check('t0 sonrası faturalar = bizim listemiz', strays.map((s) => s.id).sort(), [...createdInvoices].sort());
    } finally {
        await teardown(orig);
    }
}

async function teardown(orig: Record<TestCode, Awaited<ReturnType<typeof credits>>>) {
    console.log('\n--- teardown ---');
    for (const code of ['APITEST01', 'APITEST02'] as const) {
        assertTestCode(code);
        const c = companies[code];
        if (!c) continue;
        // Faturalar: yalnız bu testin kayıtları + bu testin taslaklarının bağlı olduğu faturalar.
        const drafts = createdDrafts[code].length
            ? await prisma.apiAnalysis.findMany({ where: { id: { in: createdDrafts[code] } }, select: { id: true, companyId: true, invoiceId: true } })
            : [];
        assertOwned(drafts.map((d) => ({ companyId: d.companyId })), code, c.id);
        const invIds = new Set<string>(drafts.flatMap((d) => (d.invoiceId ? [d.invoiceId] : [])));
        for (const id of createdInvoices) invIds.add(id);
        const invoices = invIds.size
            ? await prisma.invoice.findMany({ where: { id: { in: [...invIds] }, companyCode: code }, select: { id: true, companyCode: true } })
            : [];
        assertOwned(invoices, code);
        assertBelowThreshold(invoices.length, 50);
        if (invoices.length) {
            const ids = invoices.map((i) => i.id);
            assertIdList(ids);
            const imgN = await prisma.invoiceImage.count({ where: { invoiceId: { in: ids } } });
            assertBelowThreshold(imgN, 200);
            const img = await prisma.invoiceImage.deleteMany({ where: { invoiceId: { in: ids } } });
            const inv = await prisma.invoice.deleteMany({ where: { id: { in: ids } } });
            console.log(`${code}: ${img.count} görsel, ${inv.count} fatura silindi`);
            if (inv.count !== ids.length) throw new Error('fatura silme sayısı uyuşmadı');
        }
        if (drafts.length) {
            const ids = drafts.map((d) => d.id);
            assertIdList(ids);
            assertBelowThreshold(ids.length, 50);
            const r = await prisma.apiAnalysis.deleteMany({ where: { id: { in: ids } } });
            console.log(`${code}: ${r.count} taslak silindi`);
            if (r.count !== ids.length) throw new Error('taslak silme sayısı uyuşmadı');
        }
        const o = orig[code];
        if (o) {
            await setTestCompany(code, { monthlyCredits: o.monthlyCredits, usedCredits: o.usedCredits, creditResetAt: o.creditResetAt, isActive: o.isActive });
            console.log(`${code}: ayarlar geri yüklendi`);
        }
    }
}

main()
    .catch((e) => { console.error('BEKLENMEYEN HATA:', e instanceof Error ? e.stack ?? e.message : e); fail++; })
    .finally(async () => {
        console.warn = origWarn;
        await prisma.$disconnect();
        console.log(`\n${pass} geçti, ${fail} kaldı`);
        process.exit(fail ? 1 : 0);
    });
