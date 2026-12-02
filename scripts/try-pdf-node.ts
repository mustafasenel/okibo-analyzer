// Kullanım: $TS scripts/try-pdf-node.ts <pdf> <çıktı-dizini> [maxPages]
// renderPdf'i gerçek bir PDF üzerinde çalıştırır, sayfa JPEG'lerini yazar.

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { renderPdf } from '../lib/server/pdf-node';
import { ApiError } from '../lib/api-v1/errors';

async function main() {
    const [pdfPath, outDir, maxPagesArg] = process.argv.slice(2);
    if (!pdfPath || !outDir) {
        console.error('usage: try-pdf-node.ts <pdf> <outDir> [maxPages]');
        process.exit(2);
    }
    const buf = fs.readFileSync(pdfPath);
    const maxPages = maxPagesArg ? Number(maxPagesArg) : undefined;
    const { pages } = await renderPdf(buf, path.basename(pdfPath), maxPages);

    fs.mkdirSync(outDir, { recursive: true });
    console.log(`pages=${pages.length}`);
    for (const p of pages) {
        const meta = await sharp(p.jpeg).metadata();
        const file = path.join(outDir, `page-${p.pdfPage}.jpg`);
        fs.writeFileSync(file, p.jpeg);
        console.log(
            `page=${p.pdfPage} width=${meta.width} height=${meta.height} ` +
            `textUsable=${p.text !== undefined} textChars=${p.text?.length ?? 0} ` +
            `jpegKB=${(p.jpeg.length / 1024).toFixed(1)} file=${file}`
        );
    }
    // Özgün Buffer'ın renderPdf sonrası bozulmadığını göster (kaynak PDF yüklemesi için)
    console.log(`sourceBufferIntact=${buf.length === fs.statSync(pdfPath).size && buf.subarray(0, 5).toString() === '%PDF-'}`);
}

main().catch((err) => {
    if (err instanceof ApiError) {
        console.error(`ApiError code=${err.code} status=${err.status} message=${err.message}`);
    } else {
        console.error(err);
    }
    process.exit(1);
});
