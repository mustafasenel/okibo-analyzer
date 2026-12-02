import './lib/load-env';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import { uploadPageImage, uploadSourcePdfRaw, destroyQuietly, CloudinaryRef } from '../lib/server/cloudinary-server';

const PDF = process.argv[2] ?? path.join(os.homedir(), 'Downloads', 'Rechnung YSEV-190826.PDF');
const IMG = process.argv[3] ?? '/private/tmp/claude-501/-Users-senel-Documents-okibo-analyzer/b750a235-4463-4009-9fdc-3c1c5ced7a50/scratchpad/srv-page-1.jpg';
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

async function main() {
  const uploaded: CloudinaryRef[] = [];
  let failed = false;
  const check = (label: string, ok: boolean, extra = '') => {
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${extra ? ' ' + extra : ''}`);
    if (!ok) failed = true;
  };
  try {
    const pdfBuf = fs.readFileSync(PDF);
    const imgBuf = fs.readFileSync(IMG);

    // app/api/upload/route.ts'in modül yüklenirken yaptığı bozmayı taklit et.
    cloudinary.config({ cloud_name: undefined, api_key: undefined, api_secret: undefined });
    check('simulated bad global cloudinary.config applied', !cloudinary.config().api_key);

    const pdf = await uploadSourcePdfRaw(pdfBuf, 'Rechnung.PDF', 1);
    uploaded.push(pdf);
    const img = await uploadPageImage(imgBuf, 'srv-page-1.jpg');
    uploaded.push(img);
    check('uploads succeeded despite bad global config', true);
    check('pdf publicId has no extension', !/\.[A-Za-z0-9]+$/.test(pdf.publicId));

    const rp = await fetch(pdf.url);
    const pdfBack = Buffer.from(await rp.arrayBuffer());
    console.log('pdf HTTP', rp.status, 'content-type', rp.headers.get('content-type'));
    check('pdf HTTP 200', rp.status === 200);
    check('pdf sha256 equal', sha(pdfBack) === sha(pdfBuf), `(${pdfBack.length} vs ${pdfBuf.length} bytes)`);

    const ri = await fetch(img.url);
    await ri.arrayBuffer();
    const ct = ri.headers.get('content-type') ?? '';
    console.log('image HTTP', ri.status, 'content-type', ct);
    check('image HTTP 200', ri.status === 200);
    check('image content-type image/*', ct.startsWith('image/'));
  } catch (e) {
    failed = true;
    console.error('ERROR', e instanceof Error ? e.message : 'unknown');
  } finally {
    const results = await destroyQuietly(uploaded);
    for (const r of results) console.log('destroy', r.publicId, '->', r.result);
    if (results.some(r => r.result !== 'ok')) failed = true;
  }
  console.log(failed ? 'RESULT FAIL' : 'RESULT OK');
  process.exit(failed ? 1 : 0);
}
main();
