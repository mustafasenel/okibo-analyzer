// POST /api/v1/invoices/analyze — senkron analiz, taslak (ApiAnalysis) üretir (plan §4.1, T12).
import { acquireAnalyze, authenticate } from '@/lib/server/api-auth';
import { analyzeFiles } from '@/lib/server/scan-pipeline';
import { ApiError } from '@/lib/api-v1/errors';
import { errorPayload, errorResponse, json } from '@/lib/api-v1/http';
import { runWithProgress, wantsNdjson } from '@/lib/api-v1/progress-stream';
import { MAX_REQUEST_BYTES } from '@/lib/api-v1/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    let slots: { release(): void } | null = null;
    try {
        // 1. Kimlik
        const ctx = await authenticate(req);

        // 2. Hız sınırı (önce global, sonra anahtar); finally her yolda bırakır
        slots = acquireAnalyze(ctx);

        // 3. Gövde boyutu
        const contentLength = req.headers.get('content-length');
        if (contentLength === null || !/^\d+$/.test(contentLength.trim())) {
            throw new ApiError('LENGTH_REQUIRED', 'A numeric Content-Length header is required.');
        }
        if (Number(contentLength) > MAX_REQUEST_BYTES) {
            throw new ApiError('PAYLOAD_TOO_LARGE', `The request exceeds the ${MAX_REQUEST_BYTES / (1024 * 1024)} MB limit.`, {
                maxBytes: MAX_REQUEST_BYTES,
            });
        }

        if (!process.env.OPENROUTER_API_KEY || !process.env.CLOUDINARY_URL) {
            throw new ApiError('SERVICE_UNAVAILABLE', 'The analysis service is not configured.');
        }

        // 4. multipart gövde; tüm dosya parçaları geliş sırasıyla, alan adı fark etmez
        let form: FormData;
        try {
            form = await req.formData();
        } catch {
            throw new ApiError('VALIDATION_ERROR', 'Request body must be multipart/form-data.');
        }
        const files = [...form.values()].filter((v): v is File => typeof v !== 'string');
        if (files.length === 0) {
            throw new ApiError('VALIDATION_ERROR', 'At least one file is required.');
        }

        // Akışlı yol: slotu analiz bitince akış yardımcısı bırakır (Response erken döner)
        if (wantsNdjson(req)) {
            const release = slots.release.bind(slots);
            slots = null;
            return await runWithProgress((onProgress, signal) => analyzeFiles(ctx, files, signal, onProgress), {
                signal: req.signal,
                release,
                errorPayload,
                okStatus: 201,
            });
        }

        // 5-14
        const result = await analyzeFiles(ctx, files, req.signal);
        return json(result, 201);
    } catch (e) {
        return errorResponse(e);
    } finally {
        slots?.release();
    }
}
