// PDF → sayfa JPEG'leri (sunucu, Node). Mobil lib/pdf.ts ile aynı ölçek ve metin kuralı.
// Yalnız göreli import (ts-node ile çalışan betikler de kullanır).

import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { TARGET_WIDTH, MAX_SCALE, JPEG_QUALITY, isUsableText, extractPageText } from '../pdf';
import { MAX_PAGES, MAX_RENDER_PIXELS } from '../api-v1/limits';
import { ApiError } from '../api-v1/errors';

export interface RenderedPage {
    jpeg: Buffer;
    /** Metin katmanı; yalnız isUsableText geçerse (mobil ile aynı kural) */
    text?: string;
    /** 1 tabanlı PDF sayfa numarası */
    pdfPage: number;
}

// Belgeyi açar; parola/bozukluk hataları ApiError'a çevrilir (renderPdf ve countPdfPages ortak).
async function openPdf(buf: Buffer, fileName: string): Promise<any> {
    try {
        return await getDocument({
            // new Uint8Array(buf) bir KOPYA üretir: pdf.js veriyi worker'a aktarırken
            // kendi kopyasını ayırır, özgün `buf` kaynak PDF yüklemesi için sağlam kalır.
            data: new Uint8Array(buf),
            standardFontDataUrl: path.join(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts/'),
            wasmUrl: path.join(process.cwd(), 'node_modules/pdfjs-dist/wasm/'),
            // isEvalSupported verilmez: pdfjs-dist 6'da bu seçenek kaldırıldı (tipte yok,
            // kütüphane artık eval/new Function kullanmıyor).
        }).promise;
    } catch (err: any) {
        if (err?.name === 'PasswordException') {
            throw new ApiError('PDF_PASSWORD_PROTECTED', `PDF "${fileName}" is password protected.`);
        }
        throw new ApiError('PDF_UNREADABLE', `PDF "${fileName}" could not be read.`);
    }
}

/** Render etmeden sayfa sayısı (kredi ön kontrolü render'dan önce yapılabilsin diye). */
export async function countPdfPages(buf: Buffer, fileName: string): Promise<number> {
    const pdf = await openPdf(buf, fileName);
    try {
        const total: number = pdf.numPages;
        if (!total) throw new ApiError('PDF_UNREADABLE', `PDF "${fileName}" has no pages.`);
        return total;
    } finally {
        await pdf.destroy?.();
    }
}

export async function renderPdf(
    buf: Buffer,
    fileName: string,
    maxPages: number = MAX_PAGES
): Promise<{ pages: RenderedPage[] }> {
    const pdf = await openPdf(buf, fileName);

    try {
        const total: number = pdf.numPages;
        if (!total) {
            throw new ApiError('PDF_UNREADABLE', `PDF "${fileName}" has no pages.`);
        }
        if (total > maxPages) {
            throw new ApiError(
                'TOO_MANY_PAGES',
                `PDF "${fileName}" has ${total} pages; at most ${maxPages} pages are allowed.`,
                { pages: total, maxPages }
            );
        }

        const pages: RenderedPage[] = [];
        for (let pageNo = 1; pageNo <= total; pageNo++) {
            const page = await pdf.getPage(pageNo);

            let pageText = '';
            try {
                pageText = await extractPageText(page);
            } catch {
                // Metin çıkarılamazsa görselden okunur
            }

            const baseViewport = page.getViewport({ scale: 1 });
            let scale = Math.min(MAX_SCALE, Math.max(1, TARGET_WIDTH / baseViewport.width));
            // Dev MediaBox'lı sayfada tuval tavanı: piksel sayısı MAX_RENDER_PIXELS'i aşmasın
            // (sunucuda ölçek < 1 olabilir; mobil lib/pdf.ts bu kurala tabi değil).
            const pixels = baseViewport.width * scale * baseViewport.height * scale;
            if (pixels > MAX_RENDER_PIXELS) scale *= Math.sqrt(MAX_RENDER_PIXELS / pixels);
            const viewport = page.getViewport({ scale });

            const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
            const context = canvas.getContext('2d');
            // Saydam zemin siyah çıkabilir → beyaz zemin
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvas: canvas as any, canvasContext: context as any, viewport }).promise;

            const jpeg = await canvas.encode('jpeg', Math.round(JPEG_QUALITY * 100));
            pages.push({
                jpeg,
                ...(isUsableText(pageText) ? { text: pageText } : {}),
                pdfPage: pageNo,
            });

            // Mobil ile aynı: ~18 MB'lık yerel tuvali GC'yi beklemeden bırak
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup?.();
        }
        return { pages };
    } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError('PDF_UNREADABLE', `PDF "${fileName}" could not be rendered.`);
    } finally {
        await pdf.destroy?.();
    }
}
