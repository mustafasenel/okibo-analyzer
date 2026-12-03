// API v1 yanıt yardımcıları (plan §6). next/* yalnız bu dosyada.
import { NextResponse } from 'next/server';
import { ApiError } from './errors';

export function json(body: unknown, status = 200, headers?: Record<string, string>) {
    return NextResponse.json(body, { status, headers });
}

// ApiError dışındaki her şey 500 INTERNAL_ERROR olur; ayrıntı sızdırılmaz.
// Normal yanıt (errorResponse) ve ndjson akışının son satırı aynı gövdeyi kullanır.
export function errorPayload(e: unknown): { status: number; body: unknown; headers: Record<string, string> } {
    if (!(e instanceof ApiError)) {
        // Yanıta sızdırılmaz ama canlıda 500'ün nedeni görünsün. İstek gövdesi ve anahtar loglanmaz.
        // Dışarıdan gelen hata metni bağlantı dizesi ya da anahtar taşıyabilir: maskele
        const msg = (e instanceof Error ? e.message : String(e))
            .replace(/okb_[A-Za-z0-9_-]+/g, 'okb_***')
            .replace(/(mongodb(?:\+srv)?:\/\/)[^@\s]*@/gi, '$1***@')
            .replace(/(sk-or-v1-)[A-Za-z0-9]+/g, '$1***')
            .replace(/\b(password|passwd|pwd|secret|api_secret)=\S+/gi, '$1=***');
        console.error('[api-v1] beklenmeyen hata:', msg);
    }
    const err = e instanceof ApiError ? e : new ApiError('INTERNAL_ERROR', 'Internal server error');
    const headers: Record<string, string> = {};
    const retryAfter = err.details?.retryAfterSec;
    if (err.code === 'RATE_LIMITED' && typeof retryAfter === 'number') {
        headers['Retry-After'] = String(retryAfter);
    }
    if (err.code === 'UNAUTHORIZED') {
        headers['WWW-Authenticate'] = 'Bearer';
    }
    return {
        status: err.status,
        body: { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } },
        headers,
    };
}

export function errorResponse(e: unknown) {
    const { status, body, headers } = errorPayload(e);
    return json(body, status, headers);
}
