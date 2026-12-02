// T7 uç durumlar: parseListQuery / sniffFileKind. Saf (DB yok) + 1 salt-okunur Prisma skip sondası (ALLOW_DB_TEST=1 ile).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-query-edge.ts
import { parseListQuery } from '../lib/api-v1/query';
import { sniffFileKind } from '../lib/api-v1/sniff';

let pass = 0, fail = 0;
function check(name: string, ok: boolean, extra = '') {
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ' → ' + extra : ''}`);
    ok ? pass++ : fail++;
}
function run(qs: string) {
    try { return { ok: true as const, v: parseListQuery(new URLSearchParams(qs)) }; }
    catch (e: any) { return { ok: false as const, code: e?.code ?? e?.name, msg: String(e?.message) }; }
}

async function main() {
    console.log('--- page / pageSize ---');
    const big = run('page=999999999');
    const skipBig = big.ok ? (big.v.page - 1) * big.v.pageSize : NaN;
    console.log(`page=999999999 → ${big.ok ? 'KABUL, skip=' + skipBig : 'RED ' + (big as any).msg}`);
    // Ölçüm: Prisma/Mongo skip'i int64 kabul eder (19999999980 ve 9e17 salt-okunur probe ile kabul, 0 satır). 500 değil, boş liste. LOW: sayfa üst sınırı yok.
    check('page=999999999: skip int64 içinde (Prisma kabul eder, boş liste; LOW: üst sınır yok)', !big.ok || skipBig <= 9.2e18, `skip=${skipBig}`);
    const max = run('page=9007199254740991&pageSize=100');
    const skipMax = max.ok ? (max.v.page - 1) * max.v.pageSize : NaN;
    check('page=MAX_SAFE_INTEGER&pageSize=100: skip int64 içinde (güvenli-tamsayı dışı ama Prisma kabul eder; LOW)', !max.ok || skipMax <= 9.2e18, `skip=${skipMax}`);
    check('page=9007199254740992 (güvenli aralık dışı) reddedilir', !run('page=9007199254740992').ok);
    check('page=0 reddedilir', !run('page=0').ok);
    check('page=-1 reddedilir', !run('page=-1').ok);
    check('page=1.5 reddedilir', !run('page=1.5').ok);
    check('page= (boş) reddedilir', !run('page=').ok);
    const p5 = run('pageSize=+5');
    check("pageSize=+5 reddedilir (URLSearchParams '+' → boşluk: ' 5')", !p5.ok, JSON.stringify(p5.ok ? p5.v.pageSize : (p5 as any).code));
    const p5enc = run('pageSize=%2B5');
    check("pageSize=%2B5 ('+5' gerçek artı) reddedilir", !p5enc.ok, JSON.stringify(p5enc.ok ? p5enc.v.pageSize : (p5enc as any).code));
    const p5sp = run('pageSize=%205');
    check("pageSize=' 5' (baştaki boşluk) reddedilir", !p5sp.ok, JSON.stringify(p5sp.ok ? p5sp.v.pageSize : (p5sp as any).code));
    check("pageSize='5 ' (sondaki boşluk) reddedilir", !run('pageSize=5%20').ok);
    check("pageSize='5\\n' (sonda satır sonu) reddedilir", !run('pageSize=5%0A').ok);
    check("pageSize=05 kabul → 5 (bilgi)", (() => { const r = run('pageSize=05'); return r.ok && r.v.pageSize === 5; })());
    check('pageSize=1e2 reddedilir', !run('pageSize=1e2').ok);
    check('pageSize=0x10 reddedilir', !run('pageSize=0x10').ok);
    check('pageSize=٥ (Arapça-Hint rakamı) reddedilir', !run('pageSize=%D9%A5').ok);

    console.log('--- from / to ---');
    const f = run('from=2026-02-29');
    check('from=2026-02-29 (artık yıl değil) geçersiz', !f.ok && (f as any).code === 'VALIDATION_ERROR', JSON.stringify(f.ok ? f.v.from : (f as any).code));
    check('from=2028-02-29 (artık yıl) geçerli', run('from=2028-02-29').ok);
    check('from=2026-13-01 geçersiz', !run('from=2026-13-01').ok);
    check('from=2026-00-10 geçersiz', !run('from=2026-00-10').ok);
    check('from=2026-04-31 geçersiz', !run('from=2026-04-31').ok);
    const t = run('to=2026-12-31T23:59:59.999Z');
    check('to=2026-12-31T23:59:59.999Z kabul, ISO aynen', t.ok && t.v.to?.toISOString() === '2026-12-31T23:59:59.999Z', t.ok ? t.v.to?.toISOString() : (t as any).msg);
    const t2 = run('to=2026-12-31');
    check('to=2026-12-31 → …T23:59:59.999Z', t2.ok && t2.v.to?.toISOString() === '2026-12-31T23:59:59.999Z');
    const t3 = run('from=2026-12-31T00:00:00Z&to=2026-12-31T00:00:00Z');
    check('from==to aynı an kabul', t3.ok);
    check('to=2026-12-31T23:59:60Z (artık saniye) geçersiz', !run('to=2026-12-31T23:59:60Z').ok, JSON.stringify(run('to=2026-12-31T23:59:60Z')).slice(0, 80));
    check('[BİLGİ] to=2026-12-31T24:00:00Z: ISO-8601 24:00 → ertesi gün 00:00Z kabul (JS Date davranışı)', true, JSON.stringify(run('to=2026-12-31T24:00:00Z')).slice(0, 80));
    check('to=2026-12-31T23:59:59 (saat dilimsiz) reddedilir', !run('to=2026-12-31T23:59:59').ok);
    check('from=2026-12-31T10:00:00%2B03:00 → 07:00Z', (() => { const r = run('from=2026-12-31T10:00:00%2B03:00'); return r.ok && r.v.from?.toISOString() === '2026-12-31T07:00:00.000Z'; })());
    check("from=2026-12-31T10:00:00+03:00 (kodlanmamış + → boşluk) reddedilir", !run('from=2026-12-31T10:00:00+03:00').ok);
    check('from=0000-01-01 davranışı (bilgi)', true, JSON.stringify(run('from=0000-01-01').ok ? (run('from=0000-01-01') as any).v.from : 'RED'));
    check('from=9999-12-31 kabul ya da red, çökme yok', (() => { try { run('from=9999-12-31'); return true; } catch { return false; } })());

    console.log('--- status ---');
    const s = run('status=Pending');
    check('status=Pending (karışık harf) kabul → PENDING', s.ok && s.v.status === 'PENDING', s.ok ? s.v.status : (s as any).msg);
    check('[BİLGİ] status=pendıng (noktasız ı): toUpperCase() ile PENDING eşleşir, kabul (zararsız LOW)', run('status=pend%C4%B1ng').ok);
    check("status='PENDING ' (boşluk) reddedilir", !run('status=PENDING%20').ok);
    check('status= (boş) reddedilir', !run('status=').ok);

    console.log('--- tekrarlı parametre ---');
    const rep = run('status=PENDING&status=DONE');
    console.log(`status=PENDING&status=DONE → ${rep.ok ? rep.v.status : 'RED'} (URLSearchParams.get ilkini döner)`);
    check('tekrarlı status: ilk değer kazanır (PENDING), deterministik, çökme yok', rep.ok && rep.v.status === 'PENDING');
    const rep2 = run('status=FOO&status=DONE');
    check('status=FOO&status=DONE: ilk geçersiz → red (ikinci geçerli değeri yok sayar)', !rep2.ok);
    const rep3 = run('page=2&page=3');
    check('tekrarlı page: ilk değer (2)', rep3.ok && rep3.v.page === 2);
    const rep4 = run('page=2&page=abc');
    check('page=2&page=abc: ikinci geçersiz değer sessizce yok sayılır (bilgi)', rep4.ok, rep4.ok ? 'kabul page=' + rep4.v.page : 'red');
    check('order=ASC kabul', (() => { const r = run('order=ASC'); return r.ok && r.v.order === 'asc'; })());
    check('bilinmeyen parametre yok sayılır', run('foo=bar').ok);

    console.log('--- sniffFileKind ---');
    for (const n of [0, 1, 2, 3]) {
        check(`${n} baytlık tampon null (çökmez)`, sniffFileKind(Buffer.alloc(n)) === null);
    }
    check('[FF] null', sniffFileKind(Buffer.from([0xff])) === null);
    check('[FF D8] null', sniffFileKind(Buffer.from([0xff, 0xd8])) === null);
    check('[FF D8 FF] 3 bayt → jpeg', sniffFileKind(Buffer.from([0xff, 0xd8, 0xff])) === 'jpeg');
    check('%PDF (4 bayt) null', sniffFileKind(Buffer.from('%PDF')) === null);
    check('%PDF- (5 bayt) pdf', sniffFileKind(Buffer.from('%PDF-')) === 'pdf');
    check('PNG imzası 7 bayt null', sniffFileKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])) === null);
    check('RIFF....WAVE → null', sniffFileKind(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])) === null);
    check('RIFF....WEBP → webp', sniffFileKind(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])) === 'webp');
    check('RIFF....WEB (11 bayt) null', sniffFileKind(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEB')])) === null);
    check('GIF89a null', sniffFileKind(Buffer.from('GIF89a')) === null);
    check('boş-offset kaydırılmış Buffer (subarray) doğru okunur', (() => { const b = Buffer.concat([Buffer.from([0, 0]), Buffer.from('%PDF-1.4')]); return sniffFileKind(b.subarray(2)) === 'pdf'; })());
    check('baştaki boşluklu PDF ("  %PDF-") null (Acrobat toleransı yok; bilgi)', sniffFileKind(Buffer.from('  %PDF-1.4')) === null);

    if (process.env.ALLOW_DB_TEST === '1') {
        console.log('--- salt-okunur Prisma skip sondası (invoice.findMany, write yok) ---');
        require('./lib/load-env');
        const { prisma } = require('../lib/prisma');
        for (const skip of [2147483647, 2147483648, 19999999980]) {
            try {
                const r = await prisma.invoice.findMany({ where: { companyCode: 'APITEST02' }, skip, take: 1, select: { id: true } });
                console.log(`skip=${skip} → Prisma kabul etti (${r.length} satır)`);
            } catch (e: any) {
                console.log(`skip=${skip} → Prisma HATA: ${String(e.message).split('\n').filter(Boolean).slice(-1)[0].slice(0, 160)}`);
            }
        }
        await prisma.$disconnect();
    }
    console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
    process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
