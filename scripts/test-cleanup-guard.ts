// Test verisi koruma (guard) testi (plan T3b). DB'ye yalnız OKUR.
// Çalıştır: ALLOW_DB_TEST=1 npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-cleanup-guard.ts
import './lib/load-env';
import { CODES, assertTestCode, assertTestMarker, assertOwned, assertBelowThreshold, requireAllowDbTest } from './lib/test-guards';
import { cleanupTestCompany } from './api-test-setup';
import { prisma } from '../lib/prisma';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}
function throws(fn: () => unknown): boolean {
    try { fn(); return false; } catch { return true; }
}
async function rejects(fn: () => Promise<unknown>, expected?: RegExp): Promise<boolean> {
    // Mesaj verilirse yalnız o hata sayılır: Prisma'nın where-doğrulama hatası gibi
    // başka bir hata, korumanın DB'den ÖNCE çalıştığını kanıtlamaz.
    try { await fn(); return false; } catch (e) { return expected ? expected.test(String((e as Error)?.message)) : true; }
}

async function main() {
    requireAllowDbTest();

    console.log('--- assertTestCode_reddeder ---');
    check('CODES', CODES, ['APITEST01', 'APITEST02']);
    check('undefined fırlatır', throws(() => assertTestCode(undefined as any)), true);
    check("'' fırlatır", throws(() => assertTestCode('')), true);
    check("'OKIBO01' fırlatır", throws(() => assertTestCode('OKIBO01')), true);
    check("'APITEST03' fırlatır", throws(() => assertTestCode('APITEST03')), true);
    check("'apitest01' fırlatır", throws(() => assertTestCode('apitest01')), true);
    check("'APITEST01' geçer", throws(() => assertTestCode('APITEST01')), false);

    console.log('\n--- assertTestMarker_reddeder ---');
    check("{name:'Market X'} fırlatır", throws(() => assertTestMarker({ name: 'Market X' })), true);
    check('null fırlatır', throws(() => assertTestMarker(null)), true);
    check("{name:'[TEST] API Test 01'} geçer", throws(() => assertTestMarker({ name: '[TEST] API Test 01' })), false);

    console.log('\n--- assertOwned_yabanci_belge_fırlatır ---');
    check('yabancı belge fırlatır', throws(() => assertOwned([{ companyCode: 'APITEST01' }, { companyCode: 'OKIBO01' }], 'APITEST01')), true);
    check('hepsi kendi belgesi geçer', throws(() => assertOwned([{ companyCode: 'APITEST01' }, { companyCode: 'APITEST01' }], 'APITEST01')), false);

    console.log('\n--- esik ---');
    check('esik_201_fırlatır', throws(() => assertBelowThreshold(201)), true);
    check('esik_200_geçer', throws(() => assertBelowThreshold(200)), false);

    console.log('\n--- cleanup_bos_kod_silmeden_firlatir (DB, salt okuma) ---');
    const t0 = new Date();
    const counts = async () => ({
        invoice: await prisma.invoice.count({ where: { createdAt: { lt: t0 } } }),
        invoiceImage: await prisma.invoiceImage.count({ where: { createdAt: { lt: t0 } } }),
        apiKey: await prisma.apiKey.count({ where: { createdAt: { lt: t0 } } }),
    });
    const before = await counts();
    console.log('sayımlar (createdAt < t0) önce:', JSON.stringify(before));
    check('cleanupTestCompany(undefined) fırlatır', await rejects(() => cleanupTestCompany(undefined as any), /Test firması kodu değil/), true);
    check("cleanupTestCompany('OKIBO01') fırlatır", await rejects(() => cleanupTestCompany('OKIBO01' as any), /Test firması kodu değil/), true);
    const after = await counts();
    console.log('sayımlar (createdAt < t0) sonra:', JSON.stringify(after));
    check('sayımlar değişmedi', after, before);
}

main()
    .catch((e) => { console.error('BEKLENMEYEN HATA:', e instanceof Error ? e.message : e); fail++; })
    .finally(async () => {
        await prisma.$disconnect();
        console.log(`\n${pass} geçti, ${fail} kaldı`);
        process.exit(fail ? 1 : 0);
    });
