// API v1 analyze hattı (plan §4.1, T12). Mobil akışın (app/page.tsx) sunucu karşılığı:
// sayfalar okunur, görseller paralel yüklenir, sonuç taslak (ApiAnalysis) olarak saklanır.
// Kredi burada DÜŞMEZ; yalnız ön kontrol yapılır, düşüm kayıtta (save-analysis).
// Loglama: dosya baytı, base64, anahtar ve Authorization ASLA loglanmaz.
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { ApiContext } from '@/lib/server/api-auth';
import { analyzePage, resolveModels } from '@/lib/server/openrouter';
import { countPdfPages, renderPdf } from '@/lib/server/pdf-node';
import { prepareAnalysisJpeg, prepareStorageJpeg } from '@/lib/server/image-node';
import {
    destroyQuietly,
    uploadPageImage,
    uploadSourcePdfRaw,
    type CloudinaryRef,
    type CloudinaryResourceType,
} from '@/lib/server/cloudinary-server';
import { assembleInvoice } from '@/lib/assemble';
import { buildFlaggedCells } from '@/lib/flagged';
import { creditCost, effectiveUsed, remaining, resolveMultiplier } from '@/lib/credits';
import { ApiError } from '@/lib/api-v1/errors';
import { sniffFileKind, type FileKind } from '@/lib/api-v1/sniff';
import type { OnProgress } from '@/lib/api-v1/progress-stream';
import {
    ANALYSIS_TTL_MS,
    MAX_FILE_BYTES,
    MAX_PAGES,
    PIPELINE_CONCURRENCY,
    UPLOAD_CONCURRENCY,
} from '@/lib/api-v1/limits';
import type { AnalyzeResponse, PageImage, PageReport, SourcePdfInfo } from '@/lib/api-v1/types';

interface PipelinePage {
    fileName: string;
    pdfPage: number;
    /** Mobil ile aynı ad: PDF sayfası `<ad>-sayfa-<n>.jpg`, görsel kendi adı */
    imageName: string;
    /** PDF sayfası: render JPEG'i; görsel: özgün dosya (depolama görseli bundan üretilir) */
    source: Buffer;
    /** Görselde önceden hazırlanmış analiz JPEG'i; PDF sayfasında metin yoksa işçide hazırlanır */
    analysisJpeg?: Buffer;
    /** Metin katmanı (yalnız isUsableText geçtiyse; mobil ile aynı) */
    text?: string;
    /** PDF sayfasıysa ait olduğu kaynak PDF'in sırası */
    sourceIndex?: number;
}

interface SourcePdf {
    buf: Buffer;
    originalName: string;
    pageCount: number;
    sizeBytes: number;
}

interface PageOutcome {
    ok: boolean;
    result?: any;
    model?: string;
    inputMode: 'text' | 'image';
    itemCount?: number;
    durationMs?: number;
    error?: string;
}

interface CheckedFile {
    file: File;
    buf: Buffer;
    kind: FileKind;
    /** Render'dan önce sayılan sayfa sayısı (görsel = 1) */
    pageCount: number;
}

/** Sınırlı eşzamanlılıkla kuyruk işler; `shouldStop` true olunca yeni iş alınmaz. */
async function runPool<T>(items: T[], size: number, work: (item: T, index: number) => Promise<void>, shouldStop?: () => boolean) {
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            if (shouldStop?.()) return;
            const i = next++;
            await work(items[i], i);
        }
    };
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

function tooManyPages(): ApiError {
    return new ApiError('TOO_MANY_PAGES', `The request has more than ${MAX_PAGES} pages in total.`, { maxPages: MAX_PAGES });
}

// §4.1 adım 5 ve 7: boyut + sihirli bayt, ardından render ETMEDEN sayfa sayımı ve toplam sınır.
// Bir dosya hatalıysa tüm istek reddedilir. Kredi ön kontrolü bu sayımla render'dan önce yapılır;
// yetersiz krediyle 100 sayfa render edilip global slot dakikalarca tutulmasın.
async function checkFiles(files: File[]): Promise<CheckedFile[]> {
    for (const f of files) {
        if (f.size > MAX_FILE_BYTES) {
            throw new ApiError('PAYLOAD_TOO_LARGE', `File "${f.name}" exceeds the ${MAX_FILE_BYTES / (1024 * 1024)} MB limit.`, {
                fileName: f.name,
                maxBytes: MAX_FILE_BYTES,
            });
        }
    }

    const sniffed: Omit<CheckedFile, 'pageCount'>[] = [];
    for (const f of files) {
        const buf = Buffer.from(await f.arrayBuffer());
        const kind = sniffFileKind(buf);
        if (!kind) {
            throw new ApiError('UNSUPPORTED_FILE_TYPE', `File "${f.name}" is not a PDF, JPEG, PNG or WEBP file.`, { fileName: f.name });
        }
        sniffed.push({ file: f, buf, kind });
    }

    const out: CheckedFile[] = [];
    let total = 0;
    for (const s of sniffed) {
        const pageCount = s.kind === 'pdf' ? await countPdfPages(s.buf, s.file.name) : 1;
        total += pageCount;
        if (total > MAX_PAGES) throw tooManyPages();
        out.push({ ...s, pageCount });
    }
    return out;
}

// §4.1 adım 6: PDF render / görsel hazırlama. renderPdf'in kendi sınırı güvenlik ağı olarak kalır.
async function expandFiles(checked: CheckedFile[]): Promise<{ pages: PipelinePage[]; sourcePdfs: SourcePdf[] }> {
    const pages: PipelinePage[] = [];
    const sourcePdfs: SourcePdf[] = [];
    for (const { file, buf, kind } of checked) {
        const budget = MAX_PAGES - pages.length;
        if (budget <= 0) throw tooManyPages();

        if (kind === 'pdf') {
            let rendered;
            try {
                rendered = await renderPdf(buf, file.name, budget);
            } catch (e) {
                if (e instanceof ApiError && e.code === 'TOO_MANY_PAGES') throw tooManyPages();
                throw e;
            }
            const baseName = file.name.replace(/\.pdf$/i, '') || 'fatura';
            const sourceIndex = sourcePdfs.length;
            for (const p of rendered.pages) {
                pages.push({
                    fileName: file.name,
                    pdfPage: p.pdfPage,
                    imageName: `${baseName}-sayfa-${p.pdfPage}.jpg`,
                    source: p.jpeg,
                    sourceIndex,
                    ...(p.text ? { text: p.text } : {}),
                });
            }
            sourcePdfs.push({ buf, originalName: file.name, pageCount: rendered.pages.length, sizeBytes: buf.length });
        } else {
            let analysisJpeg: Buffer;
            try {
                analysisJpeg = await prepareAnalysisJpeg(buf);
            } catch {
                throw new ApiError('VALIDATION_ERROR', `Image "${file.name}" could not be decoded.`, { fileName: file.name });
            }
            pages.push({ fileName: file.name, pdfPage: 1, imageName: file.name, source: buf, analysisJpeg });
        }
    }
    if (pages.length > MAX_PAGES) throw tooManyPages();
    return { pages, sourcePdfs };
}

// §4.1 adım 9: süresi dolmuş taslakların temizliği (yalnız bu firmanın). Beklenmez, isteğe asla fırlatmaz.
// Dosyalar YALNIZ READY taslaklarda silinir: SAVED taslağın görselleri ve kaynak PDF'leri artık bir
// faturaya aittir (InvoiceImage / Invoice.sourcePdfs); silinirse kayıtlı faturanın dosyaları kaybolur.
// Süresi dolmuş SAVED taslakların yalnız DB kaydı silinir (yalnız replay için tutuluyordu).
function cleanupExpiredDrafts(companyId: string, companyCode: string, now: Date): void {
    void (async () => {
        const expiredReady = await prisma.apiAnalysis.findMany({
            where: { companyId, status: 'READY', expiresAt: { lt: now } },
            select: { id: true, images: true, sourcePdfs: true },
            take: 50,
        });
        if (expiredReady.length) {
            const refs: { publicId: string; resourceType: CloudinaryResourceType }[] = [];
            for (const d of expiredReady) {
                // Önce satırı atomik sil; dosyalar yalnız silmeyi bu süreç kazandıysa yok edilir. Eşzamanlı
                // save aynı satırı READY→SAVED claim ediyorsa ikisinden biri kazanır, faturanın dosyası silinmez.
                // Bir taslağın silinmesi (ör. write conflict) fırlatırsa diğerlerinin dosyaları yetim kalmasın.
                let count = 0;
                try {
                    const del = await prisma.apiAnalysis.deleteMany({
                        where: { id: d.id, companyId, status: 'READY', expiresAt: { lt: now } },
                    });
                    count = del.count;
                } catch {
                    continue;
                }
                if (count !== 1) continue;
                for (const img of (Array.isArray(d.images) ? d.images : []) as { publicId?: unknown }[]) {
                    if (typeof img?.publicId === 'string') refs.push({ publicId: img.publicId, resourceType: 'image' });
                }
                for (const pdf of (Array.isArray(d.sourcePdfs) ? d.sourcePdfs : []) as { publicId?: unknown }[]) {
                    if (typeof pdf?.publicId === 'string') refs.push({ publicId: pdf.publicId, resourceType: 'raw' });
                }
            }
            await destroyQuietly(refs);
        }
        await prisma.apiAnalysis.deleteMany({ where: { companyId, status: 'SAVED', expiresAt: { lt: now } } });
    })().catch(() => console.error(`[api-v1] expired draft cleanup failed (${companyCode})`));
}

// onProgress (isteğe bağlı): kredi ön kontrolünden sonra (0 sayfa) ve her sayfa bitince çağrılır; fırlatmamalıdır.
export async function analyzeFiles(
    ctx: ApiContext,
    files: File[],
    signal: AbortSignal,
    onProgress?: OnProgress,
): Promise<AnalyzeResponse> {
    if (files.length === 0) throw new ApiError('VALIDATION_ERROR', 'At least one file is required.');

    // 5, 7 (render'dan önce sayım)
    const checked = await checkFiles(files);
    const totalPages = checked.reduce((n, f) => n + f.pageCount, 0);

    // 8. Kredi ön kontrolü (düşüm yok), render'dan ÖNCE. Çarpan ve modelUsed mobil saveInvoice ile aynı:
    // firmanın atanmış modeli, aktiflik bakılmadan.
    const now = new Date();
    const company = await prisma.company.findUnique({ where: { id: ctx.companyId }, include: { model: true } });
    if (!company || company.isActive === false) throw new ApiError('COMPANY_INACTIVE', 'Company is inactive');
    const multiplier = resolveMultiplier(company.model);
    const modelUsed = company.model?.openrouterId ?? null;
    const required = creditCost(totalPages, multiplier);
    const left = remaining(company.monthlyCredits, effectiveUsed(company, now));
    if (required > left) {
        throw new ApiError('INSUFFICIENT_CREDITS', 'Insufficient credits', { required, remaining: left });
    }

    onProgress?.(0, 0, totalPages);

    // 6
    const { pages, sourcePdfs } = await expandFiles(checked);

    // 9
    cleanupExpiredDrafts(ctx.companyId, ctx.companyCode, now);

    // 10
    const models = await resolveModels(ctx.companyCode);

    // 11. Okuma ve yükleme havuzları paralel
    const started = Date.now();
    const outcomes: PageOutcome[] = pages.map((p) => ({ ok: false, inputMode: p.text ? 'text' : 'image', error: 'NOT_PROCESSED' }));
    const pageUploads: (CloudinaryRef | null)[] = pages.map(() => null);
    const pdfUploads: (CloudinaryRef | null)[] = sourcePdfs.map(() => null);

    let donePages = 0;
    let failedPages = 0;
    const readPool = runPool(
        pages,
        PIPELINE_CONCURRENCY,
        async (page, i) => {
            const t0 = Date.now();
            try {
                const image = page.text ? null : (page.analysisJpeg ?? (await prepareAnalysisJpeg(page.source)));
                const r = await analyzePage({ image, text: page.text ?? null, models });
                const durationMs = Date.now() - t0;
                if (r.ok) {
                    const itemCount = Array.isArray(r.data?.invoice_data) ? r.data.invoice_data.length : 0;
                    outcomes[i] = { ok: true, result: r.data, model: r.usedModel, inputMode: r.inputMode, itemCount, durationMs };
                } else {
                    outcomes[i] = { ok: false, inputMode: outcomes[i].inputMode, durationMs, error: r.reason };
                }
            } catch {
                console.error(`[api-v1] page ${i + 1} analysis error (${ctx.companyCode})`);
                outcomes[i] = { ok: false, inputMode: outcomes[i].inputMode, durationMs: Date.now() - t0, error: 'INTERNAL' };
            }
            donePages++;
            if (!outcomes[i].ok) failedPages++;
            onProgress?.(donePages, failedPages, pages.length);
        },
        () => signal.aborted,
    );

    type UploadJob = { kind: 'page'; i: number } | { kind: 'pdf'; i: number };
    const jobs: UploadJob[] = [
        ...pages.map((_, i) => ({ kind: 'page' as const, i })),
        ...sourcePdfs.map((_, i) => ({ kind: 'pdf' as const, i })),
    ];
    const uploadPool = runPool(
        jobs,
        UPLOAD_CONCURRENCY,
        async (job) => {
            try {
                if (job.kind === 'page') {
                    const p = pages[job.i];
                    pageUploads[job.i] = await uploadPageImage(await prepareStorageJpeg(p.source), p.imageName);
                } else {
                    const s = sourcePdfs[job.i];
                    pdfUploads[job.i] = await uploadSourcePdfRaw(s.buf, s.originalName, s.pageCount);
                }
            } catch {
                // Yükleme hatası analiz sonucunu düşürmez (sayfa ok, imageUploaded:false)
                console.error(`[api-v1] ${job.kind === 'page' ? `page ${job.i + 1} image` : `source pdf ${job.i + 1}`} upload failed (${ctx.companyCode})`);
            }
        },
        () => signal.aborted,
    );

    await Promise.all([readPool, uploadPool]);

    const allRefs = [...pageUploads, ...pdfUploads].filter((r): r is CloudinaryRef => r !== null);

    // İstemci gitti: yanıtı alacak kimse yok, taslak oluşturulmaz, tüm yüklemeler silinir
    if (signal.aborted) {
        await destroyQuietly(allRefs);
        console.warn(`[api-v1] analyze aborted by client: ${pages.length} pages (${ctx.companyCode})`);
        throw new ApiError('ANALYSIS_FAILED', 'Request aborted.');
    }

    const okIdx = outcomes.map((o, i) => (o.ok ? i : -1)).filter((i) => i >= 0);

    // 13. Hiç sayfa okunamadı: tüm yüklemeler silinir, taslak yok
    if (okIdx.length === 0) {
        await destroyQuietly(allRefs);
        console.warn(`[api-v1] analyze failed: 0/${pages.length} pages (${ctx.companyCode})`);
        throw new ApiError('ANALYSIS_FAILED', 'None of the pages could be analyzed.', { pageCount: pages.length });
    }

    try {
        // 12
        const assembled = assembleInvoice(okIdx.map((i) => ({ result: outcomes[i].result })));
        const flaggedCells = buildFlaggedCells(assembled.invoiceData, assembled.invoiceSummary);

        // 13. Okunamayan sayfaların yüklemeleri ve tüm sayfaları okunamayan kaynak PDF'ler silinir
        const pdfHasOkPage = sourcePdfs.map((_, s) => okIdx.some((i) => pages[i].sourceIndex === s));
        const failedRefs = [
            ...pages.map((_, i) => (outcomes[i].ok ? null : pageUploads[i])),
            ...pdfUploads.map((ref, s) => (pdfHasOkPage[s] ? null : ref)),
        ].filter((r): r is CloudinaryRef => r !== null);
        if (failedRefs.length) await destroyQuietly(failedRefs);

        // Sayfalar okunan sayfalar arasında 1..n; images.pageNumber ve pages[].pageNumber aynı numara
        const pageNumberOf = new Map<number, number>(okIdx.map((i, n) => [i, n + 1]));
        const storedImages: { publicId: string; url: string; originalName: string; pageNumber: number }[] = [];
        okIdx.forEach((i, n) => {
            const ref = pageUploads[i];
            if (ref) storedImages.push({ publicId: ref.publicId, url: ref.url, originalName: pages[i].imageName, pageNumber: n + 1 });
        });
        const storedPdfs: (SourcePdfInfo & { publicId: string })[] = [];
        sourcePdfs.forEach((s, i) => {
            const ref = pdfUploads[i];
            if (ref && pdfHasOkPage[i]) {
                storedPdfs.push({ publicId: ref.publicId, url: ref.url, originalName: s.originalName, pageCount: s.pageCount, sizeBytes: s.sizeBytes });
            }
        });

        const report: (PageReport & { pageNumber: number | null })[] = pages.map((p, i) => {
            const o = outcomes[i];
            return {
                index: i + 1,
                pageNumber: pageNumberOf.get(i) ?? null,
                fileName: p.fileName,
                pdfPage: p.pdfPage,
                status: o.ok ? 'ok' : 'failed',
                inputMode: o.inputMode,
                ...(o.model ? { model: o.model } : {}),
                ...(o.itemCount !== undefined ? { itemCount: o.itemCount } : {}),
                ...(o.durationMs !== undefined ? { durationMs: o.durationMs } : {}),
                imageUploaded: o.ok && pageUploads[i] !== null,
                ...(o.ok ? {} : { error: o.error }),
            };
        });

        // 14. Taslak
        const okPages = okIdx.length;
        const cost = creditCost(okPages, multiplier);
        const expiresAt = new Date(Date.now() + ANALYSIS_TTL_MS);
        const draft = await prisma.apiAnalysis.create({
            data: {
                companyId: ctx.companyId,
                apiKeyId: ctx.apiKeyId,
                status: 'READY',
                okPages,
                creditMultiplier: multiplier,
                creditsCost: cost,
                modelUsed,
                invoiceMeta: assembled.invoiceMeta as Prisma.InputJsonValue,
                invoiceData: assembled.invoiceData as Prisma.InputJsonValue,
                invoiceSummary: (assembled.invoiceSummary ?? undefined) as Prisma.InputJsonValue | undefined,
                flaggedCells: flaggedCells as unknown as Prisma.InputJsonValue,
                images: storedImages as unknown as Prisma.InputJsonValue,
                sourcePdfs: storedPdfs.length ? (storedPdfs as unknown as Prisma.InputJsonValue) : undefined,
                pages: report as unknown as Prisma.InputJsonValue,
                expiresAt,
            },
            select: { id: true },
        });

        console.log(
            `[api-v1] analyze ok: ${okPages}/${pages.length} pages, ${Date.now() - started} ms (${ctx.companyCode}, analysis ${draft.id})`,
        );

        const images: PageImage[] = storedImages.map((img) => ({ pageNumber: img.pageNumber, url: img.url }));
        return {
            analysisId: draft.id,
            expiresAt: expiresAt.toISOString(),
            pageCount: pages.length,
            okPages,
            failedPages: pages.length - okPages,
            creditMultiplier: multiplier,
            creditsCost: cost,
            modelUsed,
            pages: report,
            result: {
                invoiceMeta: assembled.invoiceMeta ?? {},
                invoiceData: assembled.invoiceData,
                invoiceSummary: assembled.invoiceSummary,
                flaggedCells,
            },
            images,
            sourcePdfs: storedPdfs.map(({ url, originalName, pageCount, sizeBytes }) => ({ url, originalName, pageCount, sizeBytes })),
        };
    } catch (e) {
        // Taslak oluşmadıysa hiçbir yükleme yetim kalmasın
        await destroyQuietly(allRefs);
        throw e;
    }
}
