// runWithProgress (ndjson ilerleme akisi) DB'siz testleri.
// Calistir: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-progress.ts
import { runWithProgress, type OnProgress } from '../lib/api-v1/progress-stream';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errorPayload = (e: unknown) => ({ status: 500, body: { error: { code: 'INTERNAL_ERROR', message: String(e) } } });

async function readLines(res: Response): Promise<any[]> {
    const text = await res.text();
    return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

async function main() {
    process.on('unhandledRejection', (e) => {
        console.log('❌ unhandledRejection', e);
        fail++;
    });

    console.log('--- ilk ilerlemeden once hata ---');
    {
        let released = 0;
        let thrown: unknown;
        try {
            await runWithProgress(async () => { throw new Error('boom'); }, {
                signal: new AbortController().signal, release: () => released++, errorPayload, okStatus: 201,
            });
        } catch (e) { thrown = e; }
        check('hata fırlatılır', (thrown as Error)?.message, 'boom');
        check('slot bir kez', released, 1);
    }

    console.log('--- ilk ilerlemeden once basari ---');
    {
        let released = 0;
        const res = await runWithProgress(async () => ({ a: 1 }), {
            signal: new AbortController().signal, release: () => released++, errorPayload, okStatus: 201,
        });
        check('201 json', [res.status, res.headers.get('content-type')?.startsWith('application/json'), await res.json()], [201, true, { a: 1 }]);
        check('slot bir kez', released, 1);
    }

    console.log('--- normal akis ---');
    {
        let released = 0;
        let releasedAtResponse = -1;
        const res = await runWithProgress(async (p: OnProgress) => {
            p(0, 0, 3);
            await sleep(5); p(1, 0, 3);
            await sleep(5); p(2, 1, 3);
            await sleep(5); p(3, 1, 3);
            return { ok: 1 };
        }, { signal: new AbortController().signal, release: () => released++, errorPayload, okStatus: 201 });
        releasedAtResponse = released;
        check('durum + başlıklar', [res.status, res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-accel-buffering')],
            [200, 'application/x-ndjson; charset=utf-8', 'no-store, no-transform', 'no']);
        check('yanıt dönerken iş sürüyor, slot tutuluyor', releasedAtResponse, 0);
        const lines = await readLines(res);
        check('satır sırası', lines, [
            { event: 'progress', done: 0, failed: 0, total: 3 },
            { event: 'progress', done: 1, failed: 0, total: 3 },
            { event: 'progress', done: 2, failed: 1, total: 3 },
            { event: 'progress', done: 3, failed: 1, total: 3 },
            { event: 'result', status: 201, body: { ok: 1 } },
        ]);
        check('slot bir kez', released, 1);
    }

    console.log('--- akis icinde hata ---');
    {
        let released = 0;
        const res = await runWithProgress(async (p: OnProgress) => {
            p(0, 0, 2);
            await sleep(5);
            throw new Error('sonradan');
        }, { signal: new AbortController().signal, release: () => released++, errorPayload, okStatus: 201 });
        const lines = await readLines(res);
        check('son satır hata', lines[lines.length - 1], { event: 'result', status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Error: sonradan' } } });
        check('ilk satır progress', lines[0], { event: 'progress', done: 0, failed: 0, total: 2 });
        check('slot bir kez', released, 1);
    }

    console.log('--- istemci iptali (req.signal) ---');
    {
        let released = 0;
        let sawAbort = false;
        const client = new AbortController();
        const res = await runWithProgress(async (p: OnProgress, signal) => {
            p(0, 0, 2);
            await new Promise<void>((r) => signal.addEventListener('abort', () => { sawAbort = true; r(); }));
            p(1, 0, 2); // kapanmış akışa yazma fırlatmamalı
            throw new Error('aborted');
        }, { signal: client.signal, release: () => released++, errorPayload, okStatus: 201 });
        check('iptalden önce slot tutulur', released, 0);
        client.abort();
        const lines = await readLines(res);
        check('iş abort edildi', sawAbort, true);
        check('son satır hata', lines[lines.length - 1].event + ':' + lines[lines.length - 1].status, 'result:500');
        check('slot bir kez', released, 1);
    }

    console.log('--- istemci iptali (stream cancel) ---');
    {
        let released = 0;
        let sawAbort = false;
        const res = await runWithProgress(async (p: OnProgress, signal) => {
            p(0, 0, 2);
            await new Promise<void>((r) => signal.addEventListener('abort', () => { sawAbort = true; r(); }));
            await sleep(5);
            p(1, 0, 2);
            throw new Error('aborted');
        }, { signal: new AbortController().signal, release: () => released++, errorPayload, okStatus: 201, heartbeatMs: 5 });
        const reader = res.body!.getReader();
        await reader.read();
        await reader.cancel();
        check('iptal hemen abort eder', sawAbort, true);
        await sleep(30);
        check('slot bir kez', released, 1);
    }

    console.log('--- istemci onceden kopmus ---');
    {
        let released = 0;
        let aborted = false;
        const client = new AbortController();
        client.abort();
        let thrown: unknown;
        try {
            await runWithProgress(async (_p, signal) => { aborted = signal.aborted; throw new Error('x'); }, {
                signal: client.signal, release: () => released++, errorPayload, okStatus: 201,
            });
        } catch (e) { thrown = e; }
        check('iç sinyal abort', aborted, true);
        check('hata + slot bir kez', [(thrown as Error).message, released], ['x', 1]);
    }

    console.log('--- kalp atisi ---');
    {
        let released = 0;
        const res = await runWithProgress(async (p: OnProgress) => {
            p(1, 0, 4);
            await sleep(70);
            p(2, 0, 4);
            return 'bitti';
        }, { signal: new AbortController().signal, release: () => released++, errorPayload, okStatus: 201, heartbeatMs: 20 });
        const lines = await readLines(res);
        const progress = lines.filter((l) => l.event === 'progress');
        check('son progress yinelendi (>=3 satır, ilk ikisi aynı)', [progress.length >= 4, progress[0], progress[1]],
            [true, { event: 'progress', done: 1, failed: 0, total: 4 }, { event: 'progress', done: 1, failed: 0, total: 4 }]);
        check('son satır sonuç', lines[lines.length - 1], { event: 'result', status: 201, body: 'bitti' });
        const before = lines.length;
        await sleep(60);
        check('bitişten sonra zamanlayıcı yok (süreç kendiliğinden çıkar)', before, lines.length);
        check('slot bir kez', released, 1);
    }

    console.log(`\n${pass} gecti, ${fail} kaldi`);
    process.exit(fail ? 1 : 0);
}
main();
