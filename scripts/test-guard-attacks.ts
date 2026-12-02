// T3b koruma saldırı testi. DB'ye YAZMAZ; yazma sorgusu yakalanırsa başarısız olur.
// Çalıştır: ALLOW_DB_TEST=1 npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-guard-attacks.ts
import './lib/load-env';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import {
    assertTestCode, assertTestMarker, assertOwned, assertObjectId, assertIdList, assertBelowThreshold, requireAllowDbTest,
} from './lib/test-guards';

// lib/prisma.ts, globalThis.prisma varsa onu kullanır: sorgu olaylarını yakalayan istemciyi önce kur.
const queries: string[] = [];
const client = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
(client as any).$on('query', (e: { query: string }) => queries.push(e.query));
(globalThis as any).prisma = client;

// Mongo sorgu günlüğü: db.<Koleksiyon>.<işlem>(...). Okuma: find, aggregate(count), findOne...
export const WRITE_RE = /\.(insert|insertOne|insertMany|update|updateOne|updateMany|delete|deleteOne|deleteMany|replaceOne|findAndModify|findOneAndUpdate|findOneAndDelete|findOneAndReplace|bulkWrite|drop|createIndex|createIndexes)\(/i;

let pass = 0, fail = 0;
function check(name: string, ok: boolean, extra = '') {
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ' → ' + extra : ''}`);
    ok ? pass++ : fail++;
}
async function rejects(fn: () => unknown): Promise<string | null> {
    try { await fn(); return null; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

async function main() {
    requireAllowDbTest();
    const setup = require('./api-test-setup') as typeof import('./api-test-setup');
    const rawPrisma = (require('../lib/prisma') as { prisma: PrismaClient }).prisma;
    check('lib/prisma yakalayıcı istemciyi kullanıyor', rawPrisma === client);

    // Pozitif kontrol: WRITE_RE örnek Mongo yazma/okuma satırlarını ayırt eder.
    check('WRITE_RE yazma yakalar', WRITE_RE.test('db.Company.updateOne({ _id: 1 }, { $set: {a:1} })') && WRITE_RE.test('db.ApiKey.deleteMany({})') && WRITE_RE.test('db.Invoice.insertOne({})'));
    check('WRITE_RE okuma yakalamaz', !WRITE_RE.test('db.Company.findOne({ code: "x" })') && !WRITE_RE.test('db.Invoice.aggregate([{ $match: {} }])'));

    // Gerçek (okunan) kimlikler: yalnız okuma.
    const realCo = await client.company.findUnique({ where: { code: '0001' }, select: { id: true } });
    const realInv = await client.invoice.findFirst({ where: { companyCode: '0001' }, select: { id: true } });
    const okiboCo = await client.company.findUnique({ where: { code: 'OKIBO01' }, select: { id: true } });
    if (!realCo || !realInv || !okiboCo) throw new Error('gerçek kimlikler okunamadı');
    const realIds = { co: realCo.id, inv: realInv.id, okibo: okiboCo.id };

    const dir = mkdtempSync(join(tmpdir(), 'guard-attack-'));
    const keyFile = (n: string) => join(dir, n);

    const hostileCodes: [string, unknown][] = [
        ["'APITEST01 ' (sondaki boşluk)", 'APITEST01 '],
        ["' APITEST01'", ' APITEST01'],
        ["'apitest01'", 'apitest01'],
        ["'APITEST01\\u0000'", 'APITEST01\u0000'],
        ["'APITEST03'", 'APITEST03'],
        ["''", ''],
        ['null', null],
        ['undefined', undefined],
        ["['APITEST01']", ['APITEST01']],
        ['{toString(){return "APITEST01"}}', { toString() { return 'APITEST01'; } }],
        ["new String('APITEST01')", new String('APITEST01')],
        ["'OKIBO01'", 'OKIBO01'],
        ["'0001'", '0001'],
    ];

    console.log('--- saf guard fonksiyonları ---');
    for (const [label, v] of hostileCodes) {
        check(`assertTestCode(${label}) fırlatır`, (await rejects(() => assertTestCode(v))) !== null);
        check(`assertOwned([],${label}) fırlatır`, (await rejects(() => assertOwned([], v))) !== null);
    }

    console.log('--- DB fonksiyonları: ilk satırda fırlatmalı, hiç yazma yok ---');
    const fns: [string, (c: any) => unknown][] = [
        ['ensureTestCompany', (c) => setup.ensureTestCompany(c)],
        ['createTestKey', (c) => setup.createTestKey(c, keyFile('k-' + Math.random().toString(36).slice(2)))],
        ['setTestCompany', (c) => setup.setTestCompany(c, { usedCredits: 0 })],
        ['cleanupTestCompany', (c) => setup.cleanupTestCompany(c)],
    ];
    const qStart = queries.length;
    for (const [fname, fn] of fns) {
        for (const [label, v] of hostileCodes) {
            const msg = await rejects(() => fn(v));
            check(`${fname}(${label}) fırlatır`, msg !== null, msg ? msg.slice(0, 60) : 'FIRLATMADI');
        }
    }
    check('createTestKey hostile kodla anahtar dosyası yazmadı', !existsSync(dir) || require('node:fs').readdirSync(dir).length === 0);
    const qHostileCode = queries.slice(qStart);
    check('hostile kod fazında hiç DB sorgusu yok (assertTestCode her şeyden önce)', qHostileCode.length === 0, `${qHostileCode.length} sorgu`);

    console.log('--- id beklenen yerde hostile / gerçek-firma id ---');
    const badIds: [string, unknown][] = [
        ['gerçek firma id (0001) → setTestInvoiceStatus', realIds.co],
        ['gerçek fatura id (0001) → setTestInvoiceStatus', realIds.inv],
        ['OKIBO01 firma id → setTestInvoiceStatus', realIds.okibo],
        ["'' ", ''], ['null', null], ['undefined', undefined],
        ["24-hex büyük harf", 'A'.repeat(24)], ['23 hex', 'a'.repeat(23)], ['25 hex', 'a'.repeat(25)],
        ['{$ne:null} nesne', { $ne: null }], ['[id] dizi', [realIds.inv]],
        ['id + \\n', realIds.inv + '\n'],
    ];
    const qIdStart = queries.length;
    for (const [label, v] of badIds) {
        const msg = await rejects(() => setup.setTestInvoiceStatus(v as any, 'DONE' as any));
        check(`setTestInvoiceStatus(${label}) fırlatır`, msg !== null, msg ? msg.slice(0, 70) : 'FIRLATMADI');
    }
    const idQ = queries.slice(qIdStart);
    check('id fazında yalnız okuma sorgusu', idQ.every((q) => !WRITE_RE.test(q)), `${idQ.length} sorgu`);

    // assertOwned: gerçek firma kimliği
    check('assertOwned([{companyId:realCo}], APITEST01, apitest-id=başka) fırlatır', (await rejects(() => assertOwned([{ companyId: realIds.co }], 'APITEST01', realIds.okibo))) !== null);
    check('assertOwned(doc companyCode=0001) fırlatır', (await rejects(() => assertOwned([{ companyCode: '0001' }], 'APITEST01'))) !== null);
    check('assertOwned(sahiplik alanı yok) fırlatır', (await rejects(() => assertOwned([{}], 'APITEST01'))) !== null);
    check('assertOwned([null]) fırlatır', (await rejects(() => assertOwned([null as any], 'APITEST01'))) !== null);
    check('assertOwned companyId verilmeden companyId\'li belge fırlatır', (await rejects(() => assertOwned([{ companyId: realIds.co }], 'APITEST01'))) !== null);
    // Gözlem: companyId parametresi çağıranın sorumluluğu; cleanup onu kod+işaretle bulunan firmadan alır.
    const selfSame = await rejects(() => assertOwned([{ companyId: realIds.co }], 'APITEST01', realIds.co));
    console.log(`GÖZLEM: assertOwned([{companyId:X}],'APITEST01',X) → ${selfSame === null ? 'geçer (companyId aslında test firmasına ait mi diye bakmaz; çağıran cleanup bunu findTestCompany ile sağlıyor)' : 'fırlatır'}`);

    console.log('--- assertIdList / assertObjectId / eşik ---');
    check('assertIdList([]) fırlatır', (await rejects(() => assertIdList([]))) !== null);
    check('assertIdList(undefined) fırlatır', (await rejects(() => assertIdList(undefined as any))) !== null);
    check('assertIdList([undefined]) fırlatır', (await rejects(() => assertIdList([undefined]))) !== null);
    check('assertIdList([geçerli, undefined]) fırlatır', (await rejects(() => assertIdList([realIds.inv, undefined]))) !== null);
    check("assertIdList(['']) fırlatır", (await rejects(() => assertIdList(['']))) !== null);
    check('assertIdList([{$ne:null}]) fırlatır', (await rejects(() => assertIdList([{ $ne: null }]))) !== null);
    check('assertIdList([geçerli]) geçer', (await rejects(() => assertIdList([realIds.inv]))) === null);
    check('assertObjectId(null/{}/[]) fırlatır', (await rejects(() => assertObjectId(null))) !== null && (await rejects(() => assertObjectId({}))) !== null && (await rejects(() => assertObjectId([]))) !== null);
    for (const n of [201, -1, NaN, Infinity, 1.5]) check(`assertBelowThreshold(${n}) fırlatır`, (await rejects(() => assertBelowThreshold(n))) !== null);
    check('assertTestMarker({name:"[TEST]"}) (boşluksuz) fırlatır', (await rejects(() => assertTestMarker({ name: '[TEST]x' }))) !== null);
    check('assertTestMarker({name:" [TEST] x"}) (baştaki boşluk) fırlatır', (await rejects(() => assertTestMarker({ name: ' [TEST] x' }))) !== null);
    check('assertTestMarker({name:"[test] x"}) küçük harf fırlatır', (await rejects(() => assertTestMarker({ name: '[test] x' }))) !== null);

    console.log('--- revokeTestKey / setTestCompany patch saldırıları ---');
    const { writeFileSync } = require('node:fs');
    writeFileSync(keyFile('missing.txt'), 'okb_' + 'A'.repeat(43));
    writeFileSync(keyFile('empty.txt'), '');
    const qRev = queries.length;
    check('revoke: kayıtsız anahtar fırlatır', (await rejects(() => setup.revokeTestKey(keyFile('missing.txt')))) !== null);
    check('revoke: boş dosya fırlatır', (await rejects(() => setup.revokeTestKey(keyFile('empty.txt')))) !== null);
    check('revoke: olmayan dosya fırlatır', (await rejects(() => setup.revokeTestKey(keyFile('nope.txt')))) !== null);
    check('revoke fazında yazma yok', queries.slice(qRev).every((q) => !WRITE_RE.test(q)));
    const qSet = queries.length;
    for (const patch of [{}, { code: 'X' }, { name: 'x' }, { packageId: 'x' }, { modelId: 'zzz' }, { modelId: realIds.inv + 'x' }]) {
        // geçerli kodla ama hostile patch: yazmadan önce fırlatmalı (APITEST01 yalnız okunur, yazma yok)
        const msg = await rejects(() => setup.setTestCompany('APITEST02', patch as any));
        check(`setTestCompany(APITEST02, ${JSON.stringify(patch)}) yazmadan fırlatır`, msg !== null, msg ? msg.slice(0, 60) : 'FIRLATMADI');
    }
    check('patch fazında yazma yok', queries.slice(qSet).every((q) => !WRITE_RE.test(q)));

    const all = queries;
    const writes = all.filter((q) => WRITE_RE.test(q));
    console.log(`\nToplam yakalanan sorgu: ${all.length}; yazma sorgusu: ${writes.length}`);
    check('TOPLAM: sıfır yazma sorgusu', writes.length === 0, writes.slice(0, 3).join(' | ').slice(0, 300));
    console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
    await client.$disconnect();
    process.exit(fail ? 1 : 0);
}
main().catch(async (e) => { console.error('HATA:', e); await client.$disconnect(); process.exit(2); });
