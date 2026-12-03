// analyze için isteğe bağlı sayfa ilerlemesi (Accept: application/x-ndjson). Yalnız standart Web API, next/* yok.
// İlk ilerleme gelmeden biten iş normal yanıt gibi döner; sonrası ndjson akışıdır, son satır sonuç/hatadır.

export const NDJSON_HEADERS = {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
};

export type OnProgress = (done: number, failed: number, total: number) => void;

export function wantsNdjson(req: Request): boolean {
    return (req.headers.get('accept') ?? '').toLowerCase().includes('application/x-ndjson');
}

interface Options<T> {
    /** İstemci bağlantısı (req.signal); kopunca iş abort edilir */
    signal: AbortSignal;
    /** İş GERÇEKTEN bitince (başarı, hata ya da abort sonrası) tam bir kez çağrılır */
    release: () => void;
    /** Hata → son satırın status/body'si (errorResponse ile aynı gövde) */
    errorPayload: (e: unknown) => { status: number; body: unknown };
    okStatus: number;
    /** Satır çıkmazsa son ilerleme bu aralıkla yinelenir */
    heartbeatMs?: number;
}

/**
 * `run` ilk onProgress'ten önce biterse normal JSON yanıt döner (hata ise fırlatır); iki durumda da release çağrılmıştır.
 * İlk onProgress gelirse 200 ndjson akışı döner; release iş bitince çağrılır.
 */
export async function runWithProgress<T>(
    run: (onProgress: OnProgress, signal: AbortSignal) => Promise<T>,
    opts: Options<T>,
): Promise<Response> {
    const heartbeatMs = opts.heartbeatMs ?? 10_000;
    const encoder = new TextEncoder();
    const ac = new AbortController();
    const onClientAbort = () => ac.abort();
    if (opts.signal.aborted) ac.abort();
    else opts.signal.addEventListener('abort', onClientAbort, { once: true });

    let controller!: ReadableStreamDefaultController<Uint8Array>;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: { done: number; failed: number; total: number } | null = null;
    let notifyStarted!: () => void;
    const started = new Promise<void>((r) => (notifyStarted = r));

    const stream = new ReadableStream<Uint8Array>({
        start(c) {
            controller = c;
        },
        cancel() {
            // İstemci gitti: yazma durur, iş abort edilir (release iş bitince)
            closed = true;
            clearTimeout(timer);
            ac.abort();
        },
    });

    const write = (obj: unknown) => {
        if (closed) return;
        try {
            controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
        } catch {
            closed = true;
        }
    };
    const emit = () => {
        if (!last || closed) return;
        write({ event: 'progress', ...last });
        clearTimeout(timer);
        timer = setTimeout(emit, heartbeatMs);
    };
    const onProgress: OnProgress = (done, failed, total) => {
        last = { done, failed, total };
        emit();
        notifyStarted();
    };

    const outcome = (async () => run(onProgress, ac.signal))().then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
    ).then((o) => {
        clearTimeout(timer);
        opts.signal.removeEventListener('abort', onClientAbort);
        opts.release();
        return o;
    });

    const early = await Promise.race([outcome, started]);
    if (early) {
        closed = true;
        if (!early.ok) throw early.error;
        return Response.json(early.value, { status: opts.okStatus });
    }

    void outcome.then((o) => {
        if (o.ok) write({ event: 'result', status: opts.okStatus, body: o.value });
        else {
            const { status, body } = opts.errorPayload(o.error);
            write({ event: 'result', status, body });
        }
        if (!closed) {
            closed = true;
            try {
                controller.close();
            } catch {
                // zaten kapalı
            }
        }
    });
    return new Response(stream, { status: 200, headers: NDJSON_HEADERS });
}
