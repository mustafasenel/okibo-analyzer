// GET /api/v1/invoices sorgu ayrıştırma (plan §4.3). Yalnız göreli import, next/* yok.
import { Status } from '@prisma/client';
import { ApiError } from './errors';
import { LIST_PAGE_SIZE_DEFAULT, LIST_PAGE_SIZE_MAX } from './limits';

export interface ListQuery {
    status?: Status;
    from?: Date;
    to?: Date;
    order: 'asc' | 'desc';
    page: number;
    pageSize: number;
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const INT_RE = /^\d+$/;

function bad(message: string): never {
    throw new ApiError('VALIDATION_ERROR', message);
}

function parseIntParam(raw: string | null, name: string, min: number, max: number, def: number): number {
    if (raw === null) return def;
    if (!INT_RE.test(raw)) bad(`"${name}" must be an integer`);
    const n = Number(raw);
    if (n < min || n > max) bad(`"${name}" must be between ${min} and ${max}`);
    return n;
}

function parseDate(raw: string, name: string, endOfDay: boolean): Date {
    const m = DAY_RE.exec(raw);
    if (m) {
        const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
        const date = endOfDay ? new Date(Date.UTC(y, mo - 1, d, 23, 59, 59, 999)) : new Date(Date.UTC(y, mo - 1, d));
        // 2026-02-30 gibi taşan günleri reddet.
        if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
            bad(`"${name}" is not a valid date`);
        }
        return date;
    }
    if (ISO_TZ_RE.test(raw)) {
        // new Date() taşan tarihi sessizce kaydırır (2026-02-30 → 03-02) ve T24'ü
        // ertesi güne çevirir; gün dalıyla tutarlı olsun diye yazılan tarihi doğrula.
        const [y, mo, d] = [Number(raw.slice(0, 4)), Number(raw.slice(5, 7)), Number(raw.slice(8, 10))];
        const check = new Date(Date.UTC(y, mo - 1, d));
        const hour = Number(raw.slice(11, 13));
        if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || hour > 23) {
            bad(`"${name}" is not a valid date`);
        }
        const date = new Date(raw);
        if (!Number.isNaN(date.getTime())) return date;
    }
    return bad(`"${name}" must be YYYY-MM-DD or an ISO-8601 timestamp with a time zone`);
}

export function parseListQuery(sp: URLSearchParams): ListQuery {
    const out: ListQuery = {
        order: 'desc',
        page: parseIntParam(sp.get('page'), 'page', 1, Number.MAX_SAFE_INTEGER, 1),
        pageSize: parseIntParam(sp.get('pageSize'), 'pageSize', 1, LIST_PAGE_SIZE_MAX, LIST_PAGE_SIZE_DEFAULT),
    };

    const status = sp.get('status');
    if (status !== null) {
        const match = Object.values(Status).find(s => s === status.toUpperCase());
        if (!match) bad(`"status" must be one of ${Object.values(Status).join(', ')}`);
        out.status = match;
    }

    const order = sp.get('order');
    if (order !== null) {
        const o = order.toLowerCase();
        if (o !== 'asc' && o !== 'desc') bad('"order" must be "asc" or "desc"');
        out.order = o;
    }

    const from = sp.get('from');
    if (from !== null) out.from = parseDate(from, 'from', false);
    const to = sp.get('to');
    if (to !== null) out.to = parseDate(to, 'to', true);
    if (out.from && out.to && out.from.getTime() > out.to.getTime()) bad('"from" must not be after "to"');

    return out;
}

export function parseObjectId(s: string): string {
    if (!OBJECT_ID_RE.test(s)) bad('Invalid id');
    return s.toLowerCase();
}
