// API v1 sorgu ayrıştırma + dosya türü tespiti testi (T7).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-query.ts
import { Status } from '@prisma/client';
import { parseListQuery, parseObjectId } from '../lib/api-v1/query';
import { sniffFileKind } from '../lib/api-v1/sniff';
import { ApiError } from '../lib/api-v1/errors';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}
function errCode(fn: () => unknown): string {
    try { fn(); return 'NO_ERROR'; }
    catch (e) { return e instanceof ApiError ? `${e.code}/${e.status}` : `OTHER:${String(e)}`; }
}
const q = (s: string) => new URLSearchParams(s);

console.log('--- parseListQuery ---');
const d = parseListQuery(q(''));
check('varsayilanlar', { ...d, from: d.from?.toISOString(), to: d.to?.toISOString() },
    { order: 'desc', page: 1, pageSize: 20 });
check('pageSize_0_hata', errCode(() => parseListQuery(q('pageSize=0'))), 'VALIDATION_ERROR/400');
check('pageSize_101_hata', errCode(() => parseListQuery(q('pageSize=101'))), 'VALIDATION_ERROR/400');
check('pageSize_abc_hata', errCode(() => parseListQuery(q('pageSize=abc'))), 'VALIDATION_ERROR/400');
check('pageSize_1.5_hata', errCode(() => parseListQuery(q('pageSize=1.5'))), 'VALIDATION_ERROR/400');
check('page_0_hata', errCode(() => parseListQuery(q('page=0'))), 'VALIDATION_ERROR/400');
check('pageSize_100_ok', parseListQuery(q('pageSize=100&page=3')).pageSize, 100);
check('page_3', parseListQuery(q('pageSize=100&page=3')).page, 3);
check('order_asc', parseListQuery(q('order=ASC')).order, 'asc');
check('order_bozuk_hata', errCode(() => parseListQuery(q('order=up'))), 'VALIDATION_ERROR/400');

console.log('\n--- status ---');
check('status_kucuk_harf_kabul', parseListQuery(q('status=pending')).status, 'PENDING');
check('status_karisik_harf', parseListQuery(q('status=Processing')).status, 'PROCESSING');
check('status_completed', parseListQuery(q('status=completed')).status, 'COMPLETED');
check('status_done', parseListQuery(q('status=done')).status, 'DONE');
check('status_cancelled', parseListQuery(q('status=cancelled')).status, 'CANCELLED');
for (const s of Object.values(Status)) {
    check(`status_enum_${s}`, parseListQuery(q(`status=${s.toLowerCase()}`)).status, s);
}
check('status_FOO_hata', errCode(() => parseListQuery(q('status=FOO'))), 'VALIDATION_ERROR/400');
check('status_bos_hata', errCode(() => parseListQuery(q('status='))), 'VALIDATION_ERROR/400');

console.log('\n--- from / to ---');
check('from_gun', parseListQuery(q('from=2026-12-01')).from?.toISOString(), '2026-12-01T00:00:00.000Z');
check('to_gun', parseListQuery(q('to=2026-12-01')).to?.toISOString(), '2026-12-01T23:59:59.999Z');
check('iso_saat_dilimli', parseListQuery(q('from=2026-12-01T10:00:00%2B02:00')).from?.toISOString(), '2026-12-01T08:00:00.000Z');
check('iso_Z', parseListQuery(q('to=2026-12-01T10:00:00Z')).to?.toISOString(), '2026-12-01T10:00:00.000Z');
check('iso_saat_dilimsiz_hata', errCode(() => parseListQuery(q('from=2026-12-01T10:00:00'))), 'VALIDATION_ERROR/400');
check('from_buyuk_to_hata', errCode(() => parseListQuery(q('from=2026-12-05&to=2026-12-01'))), 'VALIDATION_ERROR/400');
check('from_esit_to_ok', errCode(() => parseListQuery(q('from=2026-12-01&to=2026-12-01'))), 'NO_ERROR');
check('bozuk_tarih_hata', errCode(() => parseListQuery(q('from=yarin'))), 'VALIDATION_ERROR/400');
check('imkansiz_gun_hata', errCode(() => parseListQuery(q('to=2026-02-30'))), 'VALIDATION_ERROR/400');

console.log('\n--- parseObjectId ---');
check('objectId_ok', parseObjectId('674c1f0a1b2c3d4e5f6a7b8c'), '674c1f0a1b2c3d4e5f6a7b8c');
check('objectId_buyuk_harf_kucultulur', parseObjectId('674C1F0A1B2C3D4E5F6A7B8C'), '674c1f0a1b2c3d4e5f6a7b8c');
check('objectId_kisa_hata', errCode(() => parseObjectId('abc')), 'VALIDATION_ERROR/400');
check('objectId_hex_degil_hata', errCode(() => parseObjectId('zzzc1f0a1b2c3d4e5f6a7b8c')), 'VALIDATION_ERROR/400');
check('objectId_bos_hata', errCode(() => parseObjectId('')), 'VALIDATION_ERROR/400');

console.log('\n--- sniffFileKind ---');
check('pdf', sniffFileKind(Buffer.from('%PDF-1.7\n...')), 'pdf');
check('jpeg', sniffFileKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])), 'jpeg');
check('png', sniffFileKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png');
check('webp', sniffFileKind(Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')])), 'webp');
check('wav_riff_webp_degil', sniffFileKind(Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WAVEfmt ')])), null);
check('gif', sniffFileKind(Buffer.from('GIF89a......')), null);
check('bos', sniffFileKind(Buffer.alloc(0)), null);
check('kisa', sniffFileKind(Buffer.from([0xff, 0xd8])), null);

// ISO dalında takvim doğrulaması (review C3): new Date() taşan tarihi sessizce kaydırıyordu
{
    const iso = (k: string, v: string) => { try { parseListQuery(new URLSearchParams({ [k]: v })); return 'kabul'; } catch (e: any) { return e?.code ?? 'hata'; } };
    check('iso_tasan_gun_400', iso('from', '2026-02-30T00:00:00Z'), 'VALIDATION_ERROR');
    check('iso_saat_24_400', iso('to', '2026-12-01T24:00:00Z'), 'VALIDATION_ERROR');
    check('iso_ay_13_400', iso('from', '2026-13-01T00:00:00Z'), 'VALIDATION_ERROR');
    check('iso_gecerli_kabul', iso('from', '2026-02-28T10:00:00+01:00'), 'kabul');
    check('iso_artik_yil_kabul', iso('from', '2028-02-29T00:00:00Z'), 'kabul');
}

console.log(`\n${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
