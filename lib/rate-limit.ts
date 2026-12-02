// Bellek içi hız sınırlayıcı (plan §3, T5). Saf modül; saat enjekte edilebilir.
// Kayan pencere (son windowMs içindeki kabul zamanları) + eşzamanlılık sayacı.
// Reddedilen istek pencereye yazılmaz. `max: Infinity` iken pencere kaydı hiç tutulmaz.

export type LimitReason = 'WINDOW' | 'CONCURRENCY';

// Eşzamanlılık reddinde (CONCURRENCY ve global SERVER_BUSY) önerilen bekleme. Bir analiz 5-130 sn
// sürüyor; 1 sn istemciyi saniyede bir yeniden denemeye iterdi.
export const CONCURRENCY_RETRY_AFTER_SEC = 5;

export type AcquireResult =
    | { ok: true }
    | { ok: false; reason: LimitReason; retryAfterSec: number };

export interface RateLimiter {
    tryAcquire(key: string): AcquireResult;
    release(key: string): void;
}

export interface RateLimiterOptions {
    windowMs: number;
    max: number;
    maxConcurrent: number;
    now?: () => number;
}

export function createRateLimiter({ windowMs, max, maxConcurrent, now = Date.now }: RateLimiterOptions): RateLimiter {
    const hits = new Map<string, number[]>(); // kabul zamanları, artan sırada
    const active = new Map<string, number>();
    const tracksWindow = Number.isFinite(max);

    function prune(key: string, t: number): number[] {
        const list = hits.get(key);
        if (!list) return [];
        let i = 0;
        while (i < list.length && list[i] <= t - windowMs) i++;
        if (i > 0) list.splice(0, i);
        if (list.length === 0) hits.delete(key);
        return list;
    }

    return {
        tryAcquire(key) {
            const t = now();
            if (tracksWindow) {
                const list = prune(key, t);
                if (list.length >= max) {
                    // max: 0 iken liste boş olabilir; list[0] yok → 1 sn
                    const retryAfterSec = list.length ? Math.max(1, Math.ceil((list[0] + windowMs - t) / 1000)) : 1;
                    return { ok: false, reason: 'WINDOW', retryAfterSec };
                }
            }
            const inFlight = active.get(key) ?? 0;
            if (inFlight >= maxConcurrent) {
                return { ok: false, reason: 'CONCURRENCY', retryAfterSec: CONCURRENCY_RETRY_AFTER_SEC };
            }
            active.set(key, inFlight + 1);
            if (tracksWindow) {
                const list = hits.get(key);
                if (list) list.push(t);
                else hits.set(key, [t]);
            }
            return { ok: true };
        },
        release(key) {
            const inFlight = active.get(key) ?? 0;
            if (inFlight <= 1) active.delete(key);
            else active.set(key, inFlight - 1);
        },
    };
}

export const GLOBAL_LIMIT_KEY = '__global__';

export type AnalyzeSlots =
    | { ok: true; release(): void }
    | { ok: false; reason: 'SERVER_BUSY' | LimitReason; retryAfterSec: number };

// Önce global, sonra anahtar başına. Anahtar reddinde global slot hemen bırakılır.
// Dönen release() her slotu tam bir kez bırakır; ikinci çağrı etkisizdir.
export function acquireAnalyzeSlots(global: RateLimiter, perKey: RateLimiter, key: string): AnalyzeSlots {
    const g = global.tryAcquire(GLOBAL_LIMIT_KEY);
    if (!g.ok) return { ok: false, reason: 'SERVER_BUSY', retryAfterSec: g.retryAfterSec };

    const k = perKey.tryAcquire(key);
    if (!k.ok) {
        global.release(GLOBAL_LIMIT_KEY);
        return { ok: false, reason: k.reason, retryAfterSec: k.retryAfterSec };
    }

    let globalAcquired = true;
    let keyAcquired = true;
    return {
        ok: true,
        release() {
            if (keyAcquired) { keyAcquired = false; perKey.release(key); }
            if (globalAcquired) { globalAcquired = false; global.release(GLOBAL_LIMIT_KEY); }
        },
    };
}
