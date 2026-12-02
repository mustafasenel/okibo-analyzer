// Görsel hazırlama (sunucu, sharp). Mobil imageCompression ayarlarının karşılığı:
// analiz 2000 px / 1 MB / 0.85, depolama 1920 px. Yalnız göreli import.

import sharp from 'sharp';

const ANALYSIS_MAX_SIDE = 2000;
const ANALYSIS_MAX_BYTES = 1024 * 1024;
const ANALYSIS_QUALITIES = [85, 75, 65] as const;

const STORAGE_MAX_SIDE = 1920;
const STORAGE_QUALITY = 85;

function encode(buf: Buffer, maxSide: number, quality: number): Promise<Buffer> {
    return sharp(buf)
        .rotate()
        // Saydam PNG'de JPEG'e çevirirken alfa siyaha döner; siyah yazı kaybolur.
        .flatten({ background: '#ffffff' })
        .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality })
        .toBuffer();
}

/** Analiz görseli: en uzun kenar ≤ 2000, q85; 1 MB'ı aşarsa q75, sonra q65. */
export async function prepareAnalysisJpeg(buf: Buffer): Promise<Buffer> {
    let out = await encode(buf, ANALYSIS_MAX_SIDE, ANALYSIS_QUALITIES[0]);
    for (let i = 1; i < ANALYSIS_QUALITIES.length && out.length > ANALYSIS_MAX_BYTES; i++) {
        out = await encode(buf, ANALYSIS_MAX_SIDE, ANALYSIS_QUALITIES[i]);
    }
    return out;
}

/** Depolama görseli: en uzun kenar ≤ 1920, q85. */
export function prepareStorageJpeg(buf: Buffer): Promise<Buffer> {
    return encode(buf, STORAGE_MAX_SIDE, STORAGE_QUALITY);
}
