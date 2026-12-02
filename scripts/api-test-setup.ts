// API test verisi kurulum ve temizlik betiği (plan T3b). Yalnız göreli import.
//
// GÜVENLİK KURALLARI (DATABASE_URL CANLI DB'yi gösteriyor; her yazma geri alınamaz sayılır):
// - Yalnız sabit literal test kodları: CODES = ['APITEST01','APITEST02'] (scripts/lib/test-guards.ts).
//   Kod alan her fonksiyonun ilk satırı assertTestCode'dur.
// - Her yazma açık ve boş olmayan bir filtre kullanır. deleteMany/updateMany yalnız doğrulanmış,
//   boş olmayan `id: {in: ids}` listesiyle çağrılır; kod ya da undefined olabilecek değerden filtre kurulmaz.
//   (`where: {companyCode: undefined}` Prisma'da TÜM belgelerle eşleşir.)
// - Her silmeden önce sayım: eşik aşılırsa ya da bir belge test firması dışındaki bir
//   companyCode/companyId'ye aitse işlem durur.
// - InvoiceImage, faturalardan önce `invoiceId: {in: ids}` ile açıkça silinir.
// - Test dışı hiçbir firma değiştirilmez. `[TEST] ` işareti olmayan APITEST0x firması yeniden kullanılmaz.
//   OKIBO01'in modelId'si yalnız OKUNUR.
// - `invalid-model` ile oluşturulan `[TEST] invalid` modeli `cleanup` ile silinir.
// - ALLOW_DB_TEST=1 olmadan hiçbir yazma çalışmaz.
// - DATABASE_URL ve anahtar düz metni stdout'a basılmaz; düz metin yalnız verilen dosyaya yazılır.
//
// CLI:
//   create <code> <keyFile> | key <code> <keyFile> | set <code> k=v… | invoice-status <id> <STATUS>
//   invalid-model <code> | cleanup <code> | revoke <keyFile>
import './lib/load-env';
import { readFileSync, writeFileSync } from 'node:fs';
import { Status } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { generateApiKey, hashApiKey } from '../lib/api-key';
import {
    CODES,
    TEST_MARKER,
    TestCode,
    assertTestCode,
    assertTestMarker,
    assertOwned,
    assertBelowThreshold,
    assertObjectId,
    assertIdList,
    requireAllowDbTest,
} from './lib/test-guards';

const REFERENCE_COMPANY = 'OKIBO01'; // yalnız okunur (modelId kopyalanır)
const IMAGE_THRESHOLD = 6000;
export const INVALID_MODEL_OPENROUTER_ID = 'test/invalid-model-apitest';
const INVALID_MODEL_NAME = '[TEST] invalid';

function testCompanyName(code: TestCode): string {
    return `${TEST_MARKER}API Test ${code.slice(-2)}`;
}

// Var olan test firmasını [TEST] işaretiyle birlikte döndürür; yoksa null.
async function findTestCompany(code: TestCode) {
    assertTestCode(code);
    const company = await prisma.company.findUnique({ where: { code } });
    if (!company) return null;
    if (company.code !== code) throw new Error('Kod uyuşmazlığı');
    assertTestMarker(company);
    assertObjectId(company.id);
    return company;
}

async function requireTestCompany(code: TestCode) {
    assertTestCode(code);
    const company = await findTestCompany(code);
    if (!company) throw new Error(`Test firması yok: ${code}`);
    return company;
}

export async function ensureTestCompany(code: TestCode) {
    assertTestCode(code);
    requireAllowDbTest();
    // Var ve [TEST] işareti yoksa findTestCompany fırlatır; firma yeniden kullanılmaz.
    const existing = await findTestCompany(code);
    if (existing) return { company: existing, created: false };

    // OKIBO01 yalnız okunur.
    const ref = await prisma.company.findUnique({ where: { code: REFERENCE_COMPANY }, select: { modelId: true } });
    if (!ref) throw new Error(`${REFERENCE_COMPANY} bulunamadı (modelId kopyalanamadı)`);

    const company = await prisma.company.create({
        data: {
            code,
            name: testCompanyName(code),
            isActive: true,
            monthlyCredits: 50,
            usedCredits: 0,
            modelId: ref.modelId ?? null,
        },
    });
    assertTestMarker(company);
    return { company, created: true };
}

export async function createTestKey(code: TestCode, outFile: string) {
    assertTestCode(code);
    requireAllowDbTest();
    if (typeof outFile !== 'string' || outFile.length === 0) throw new Error('Anahtar dosyası yolu gerekli');
    const company = await requireTestCompany(code);
    const { plaintext, keyHash, keyPrefix } = generateApiKey();
    // Düz metin yalnız dosyaya yazılır; stdout'a basılmaz.
    writeFileSync(outFile, plaintext, { encoding: 'utf8', mode: 0o600 });
    const key = await prisma.apiKey.create({
        data: { companyId: company.id, name: `${TEST_MARKER}${code} key`, keyPrefix, keyHash },
        select: { id: true, companyId: true, createdAt: true },
    });
    return key;
}

export type TestCompanyPatch = Partial<{
    monthlyCredits: number;
    usedCredits: number;
    creditResetAt: Date;
    isActive: boolean;
    modelId: string | null;
}>;
const PATCH_KEYS = ['monthlyCredits', 'usedCredits', 'creditResetAt', 'isActive', 'modelId'] as const;

export async function setTestCompany(code: TestCode, patch: TestCompanyPatch) {
    assertTestCode(code);
    requireAllowDbTest();
    const keys = Object.keys(patch ?? {});
    if (keys.length === 0) throw new Error('Boş patch');
    for (const k of keys) {
        if (!(PATCH_KEYS as readonly string[]).includes(k)) throw new Error(`İzinsiz alan: ${k}`);
    }
    if (patch.modelId != null) assertObjectId(patch.modelId);
    const company = await requireTestCompany(code); // assertTestMarker içinde
    return prisma.company.update({
        where: { id: company.id },
        data: patch,
        select: { code: true, monthlyCredits: true, usedCredits: true, creditResetAt: true, isActive: true, modelId: true },
    });
}

export async function setTestInvoiceStatus(id: string, status: Status) {
    assertObjectId(id);
    requireAllowDbTest();
    if (!(Object.values(Status) as string[]).includes(status)) throw new Error(`Geçersiz durum: ${status}`);
    const inv = await prisma.invoice.findUnique({ where: { id }, select: { id: true, companyCode: true } });
    if (!inv) throw new Error(`Fatura yok: ${id}`);
    assertTestCode(inv.companyCode);
    assertOwned([inv], inv.companyCode);
    await requireTestCompany(inv.companyCode);
    return prisma.invoice.update({ where: { id: inv.id }, data: { status }, select: { id: true, companyCode: true, status: true } });
}

export async function ensureInvalidTestModel() {
    requireAllowDbTest();
    const existing = await prisma.model.findUnique({ where: { openrouterId: INVALID_MODEL_OPENROUTER_ID } });
    if (existing) {
        if (!existing.displayName.startsWith('[TEST]')) throw new Error('Sabit id\'li model [TEST] işaretli değil');
        return existing;
    }
    return prisma.model.create({
        data: { openrouterId: INVALID_MODEL_OPENROUTER_ID, displayName: INVALID_MODEL_NAME, isActive: true },
    });
}

// `[TEST] invalid` modelini yalnız sabit openrouterId ile ve hiçbir firma referans vermiyorsa siler.
// Plan koşulu: test dışı firma referansı 0. Ek olarak diğer test firması da kullanıyorsa
// silinmez (onun modelId'si boşa düşmesin).
async function removeInvalidTestModelIfUnused() {
    requireAllowDbTest();
    const m = await prisma.model.findUnique({ where: { openrouterId: INVALID_MODEL_OPENROUTER_ID } });
    if (!m) return 'yok';
    if (!m.displayName.startsWith('[TEST]')) throw new Error('Sabit id\'li model [TEST] işaretli değil');
    assertObjectId(m.id);
    const nonTestRefs = await prisma.company.count({ where: { modelId: m.id, code: { notIn: [...CODES] } } });
    if (nonTestRefs !== 0) throw new Error(`[TEST] invalid modeli ${nonTestRefs} test dışı firmada kullanılıyor; silinmedi`);
    const allRefs = await prisma.company.count({ where: { modelId: m.id } });
    if (allRefs !== 0) return `atlandı (${allRefs} test firması kullanıyor)`;
    await prisma.model.delete({ where: { id: m.id } });
    return 'silindi';
}

export async function cleanupTestCompany(code: TestCode) {
    // 1. Kod kontrolü: undefined / 'OKIBO01' vb. burada, hiçbir DB işleminden önce fırlatır.
    assertTestCode(code);
    requireAllowDbTest();

    // 2. Firma + [TEST] işareti.
    const company = await findTestCompany(code);
    const report: Record<string, unknown> = { code };
    if (!company) {
        report.company = 'yok';
        report.invalidModel = await removeInvalidTestModelIfUnused();
        return report;
    }
    const companyId = company.id;
    assertObjectId(companyId);

    // 3. Faturalar: sahiplik + eşik.
    const invoices = await prisma.invoice.findMany({ where: { companyCode: code }, select: { id: true, companyCode: true } });
    assertOwned(invoices, code);
    assertBelowThreshold(invoices.length);
    const invoiceIds = invoices.map((i) => i.id);

    // 4. Görseller önce, sonra faturalar; yalnız boş olmayan id listesiyle.
    if (invoiceIds.length > 0) {
        assertIdList(invoiceIds);
        const imageCount = await prisma.invoiceImage.count({ where: { invoiceId: { in: invoiceIds } } });
        assertBelowThreshold(imageCount, IMAGE_THRESHOLD);
        const img = await prisma.invoiceImage.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
        if (img.count !== imageCount) throw new Error(`Görsel silme sayısı uyuşmadı: ${img.count} != ${imageCount}`);
        const inv = await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
        if (inv.count !== invoiceIds.length) throw new Error(`Fatura silme sayısı uyuşmadı: ${inv.count} != ${invoiceIds.length}`);
        report.invoiceImages = img.count;
    }
    report.invoices = invoiceIds.length;

    // 5. Taslaklar ve anahtarlar: companyId ile bulunur, sahiplik + eşik, id listesiyle silinir.
    const analyses = await prisma.apiAnalysis.findMany({ where: { companyId }, select: { id: true, companyId: true } });
    assertOwned(analyses, code, companyId);
    assertBelowThreshold(analyses.length);
    if (analyses.length > 0) {
        const ids = analyses.map((a) => a.id);
        assertIdList(ids);
        const r = await prisma.apiAnalysis.deleteMany({ where: { id: { in: ids } } });
        if (r.count !== ids.length) throw new Error(`Taslak silme sayısı uyuşmadı: ${r.count} != ${ids.length}`);
    }
    report.apiAnalyses = analyses.length;

    const keys = await prisma.apiKey.findMany({ where: { companyId }, select: { id: true, companyId: true } });
    assertOwned(keys, code, companyId);
    assertBelowThreshold(keys.length);
    if (keys.length > 0) {
        const ids = keys.map((k) => k.id);
        assertIdList(ids);
        const r = await prisma.apiKey.deleteMany({ where: { id: { in: ids } } });
        if (r.count !== ids.length) throw new Error(`Anahtar silme sayısı uyuşmadı: ${r.count} != ${ids.length}`);
    }
    report.apiKeys = keys.length;

    // 6. Firma, yalnız id ile.
    await prisma.company.delete({ where: { id: companyId } });
    report.company = 'silindi';

    // `[TEST] invalid` modeli artık kullanılmıyorsa silinir.
    report.invalidModel = await removeInvalidTestModelIfUnused();
    return report;
}

// Dosyadaki anahtarın kaydını bulur; firması test firması ve [TEST] işaretli değilse fırlatır.
export async function revokeTestKey(keyFile: string) {
    requireAllowDbTest();
    const plaintext = readFileSync(keyFile, 'utf8').trim();
    if (!plaintext) throw new Error('Anahtar dosyası boş');
    const key = await prisma.apiKey.findUnique({ where: { keyHash: hashApiKey(plaintext) }, select: { id: true, companyId: true } });
    if (!key) throw new Error('Anahtar kaydı bulunamadı');
    assertObjectId(key.companyId);
    const company = await prisma.company.findUnique({ where: { id: key.companyId }, select: { id: true, code: true, name: true } });
    if (!company) throw new Error('Anahtarın firması yok');
    assertTestCode(company.code);
    assertTestMarker(company);
    assertOwned([key], company.code, company.id);
    return prisma.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() }, select: { id: true, revokedAt: true } });
}

function parsePatch(pairs: string[]): TestCompanyPatch {
    const patch: Record<string, unknown> = {};
    for (const p of pairs) {
        const eq = p.indexOf('=');
        if (eq <= 0) throw new Error(`k=v bekleniyor: ${p}`);
        const k = p.slice(0, eq);
        const v = p.slice(eq + 1);
        switch (k) {
            case 'monthlyCredits':
            case 'usedCredits': {
                if (!/^-?\d+$/.test(v)) throw new Error(`${k} tamsayı olmalı`);
                patch[k] = Number(v);
                break;
            }
            case 'isActive':
                if (v !== 'true' && v !== 'false') throw new Error('isActive true|false olmalı');
                patch[k] = v === 'true';
                break;
            case 'creditResetAt': {
                const d = new Date(v);
                if (Number.isNaN(d.getTime())) throw new Error('creditResetAt geçersiz tarih');
                patch[k] = d;
                break;
            }
            case 'modelId':
                patch[k] = v === 'null' ? null : v;
                break;
            default:
                throw new Error(`İzinsiz alan: ${k}`);
        }
    }
    return patch as TestCompanyPatch;
}

const USAGE = 'Kullanım: create <code> <keyFile> | key <code> <keyFile> | set <code> k=v… | invoice-status <id> <STATUS> | invalid-model <code> | cleanup <code> | revoke <keyFile>';

async function main(argv: string[]) {
    requireAllowDbTest();
    const [cmd, a, b, ...rest] = argv;
    switch (cmd) {
        case 'create': {
            assertTestCode(a);
            if (!b) throw new Error(USAGE);
            const { company, created } = await ensureTestCompany(a);
            const key = await createTestKey(a, b);
            console.log(JSON.stringify({
                company: { id: company.id, code: company.code, name: company.name, isActive: company.isActive, monthlyCredits: company.monthlyCredits, usedCredits: company.usedCredits, modelId: company.modelId },
                created,
                key: { id: key.id, file: b },
            }));
            return;
        }
        case 'key': {
            assertTestCode(a);
            if (!b) throw new Error(USAGE);
            const key = await createTestKey(a, b);
            console.log(JSON.stringify({ code: a, key: { id: key.id, file: b } }));
            return;
        }
        case 'set': {
            assertTestCode(a);
            const r = await setTestCompany(a, parsePatch([b, ...rest].filter((x) => x !== undefined)));
            console.log(JSON.stringify(r));
            return;
        }
        case 'invoice-status': {
            const r = await setTestInvoiceStatus(a, b as Status);
            console.log(JSON.stringify(r));
            return;
        }
        case 'invalid-model': {
            assertTestCode(a);
            await requireTestCompany(a);
            const m = await ensureInvalidTestModel();
            const r = await setTestCompany(a, { modelId: m.id });
            console.log(JSON.stringify({ model: { id: m.id, openrouterId: m.openrouterId, displayName: m.displayName }, company: r }));
            return;
        }
        case 'cleanup': {
            assertTestCode(a);
            console.log(JSON.stringify(await cleanupTestCompany(a)));
            return;
        }
        case 'revoke': {
            if (!a) throw new Error(USAGE);
            console.log(JSON.stringify(await revokeTestKey(a)));
            return;
        }
        default:
            throw new Error(USAGE);
    }
}

if (require.main === module) {
    main(process.argv.slice(2))
        .then(() => prisma.$disconnect())
        .then(() => process.exit(0))
        .catch(async (e) => {
            console.error('HATA:', e instanceof Error ? e.message : e);
            await prisma.$disconnect();
            process.exit(1);
        });
}
