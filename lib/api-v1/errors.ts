// API v1 hata sözleşmesi (plan §4). Yalnız göreli import, next/* yok.

export type ApiErrorCode =
    | 'VALIDATION_ERROR'
    | 'UNAUTHORIZED'
    | 'INSUFFICIENT_CREDITS'
    | 'COMPANY_INACTIVE'
    | 'NOT_FOUND'
    | 'ANALYSIS_NOT_FOUND'
    | 'SAVE_IN_PROGRESS'
    | 'INVOICE_NOT_PENDING'
    | 'ANALYSIS_EXPIRED'
    | 'LENGTH_REQUIRED'
    | 'PAYLOAD_TOO_LARGE'
    | 'UNSUPPORTED_FILE_TYPE'
    | 'TOO_MANY_PAGES'
    | 'PDF_PASSWORD_PROTECTED'
    | 'PDF_UNREADABLE'
    | 'RATE_LIMITED'
    | 'ANALYSIS_FAILED'
    | 'SERVICE_UNAVAILABLE'
    | 'INTERNAL_ERROR';

export const ERROR_STATUS: Record<ApiErrorCode, number> = {
    VALIDATION_ERROR: 400,
    UNAUTHORIZED: 401,
    INSUFFICIENT_CREDITS: 402,
    COMPANY_INACTIVE: 403,
    NOT_FOUND: 404,
    ANALYSIS_NOT_FOUND: 404,
    SAVE_IN_PROGRESS: 409,
    INVOICE_NOT_PENDING: 409,
    ANALYSIS_EXPIRED: 410,
    LENGTH_REQUIRED: 411,
    PAYLOAD_TOO_LARGE: 413,
    UNSUPPORTED_FILE_TYPE: 415,
    TOO_MANY_PAGES: 422,
    PDF_PASSWORD_PROTECTED: 422,
    PDF_UNREADABLE: 422,
    RATE_LIMITED: 429,
    ANALYSIS_FAILED: 502,
    SERVICE_UNAVAILABLE: 503,
    INTERNAL_ERROR: 500,
};

export type RateLimitReason = 'WINDOW' | 'CONCURRENCY' | 'SERVER_BUSY';

export class ApiError extends Error {
    readonly status: number;
    readonly code: ApiErrorCode;
    readonly details?: Record<string, unknown>;

    constructor(code: ApiErrorCode, message: string, details?: Record<string, unknown>) {
        super(message);
        this.name = 'ApiError';
        this.code = code;
        this.status = ERROR_STATUS[code];
        this.details = details;
    }
}
