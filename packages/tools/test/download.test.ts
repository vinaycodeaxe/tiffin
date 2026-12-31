import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { download, HttpError } from '../src/lib/download';
import { ENGINE } from '../src/lib/engine';

const FILE = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
type Answer = { upTo?: number; status?: number; hangs?: boolean; ranges?: boolean };

/** A server that breaks off or hangs as told, one answer after another, and then works. */
function server(...answers: Answer[]) {
	const asked: (string | undefined)[] = [];
	const answer = async (_: string, { headers, signal }: { headers?: Record<string, string>; signal: AbortSignal }) => {
		const { upTo = FILE.length, status, hangs, ranges = true } = answers[asked.length] ?? {};
		asked.push(headers?.Range);
		if (status) return new Response('', { status });
		const from = ranges ? Number(/bytes=(\d+)-/.exec(headers?.Range ?? '')?.[1] ?? 0) : 0;
		let sent = from;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent < upTo) return controller.enqueue(FILE.slice(sent, (sent = Math.min(upTo, sent + 100))));
				if (upTo === FILE.length) return controller.close();
				if (!hangs) return controller.error(new TypeError('network error'));
				return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
			}
		});
		return new Response(body, { status: from ? 206 : 200 });
	};
	vi.stubGlobal('fetch', answer);
	return asked;
}
const options = { wait: async () => {} };

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('downloads', () => {
	it('go on from where a connection broke off', async () => {
		const asked = server({ upTo: 300 }, { upTo: 700 });
		const seen: number[] = [];
		expect((await download('/x', { ...options, onBytes: (n) => seen.push(n) })).bytes).toEqual(FILE);
		expect(asked).toEqual([undefined, 'bytes=300-', 'bytes=700-']);
		expect(seen).toEqual([...seen].sort((a, b) => a - b));
	});

	it('start again where the server can’t go on', async () => {
		server({ upTo: 300 }, { ranges: false });
		expect((await download('/x', options)).bytes).toEqual(FILE);
		const asked = server({ upTo: 300 });
		expect((await download('/x', { ...options, resume: false })).bytes).toEqual(FILE);
		expect(asked).toEqual([undefined, undefined]);
		const over = server({ upTo: 300 }, { status: 416 });
		expect((await download('/x', options)).bytes).toEqual(FILE);
		expect(over).toEqual([undefined, 'bytes=300-', undefined]);
	});

	it('don’t wait for a connection that hangs', async () => {
		vi.useFakeTimers();
		server({ upTo: 200, hangs: true });
		const done = download('/x', options);
		await vi.advanceTimersByTimeAsync(20_000);
		expect((await done).bytes).toEqual(FILE);
	});

	it('give up when nothing comes any more, or when the file isn’t there', async () => {
		const broken = server(...Array.from({ length: 9 }, () => ({ upTo: 0 })));
		await expect(download('/x', options)).rejects.toThrow('network error');
		expect(broken).toHaveLength(5);
		const gone = server({ status: 404 });
		await expect(download('/x', options)).rejects.toEqual(new HttpError(404));
		expect(gone).toHaveLength(1);
		const busy = server({ status: 503 });
		expect((await download('/x', options)).bytes).toEqual(FILE);
		expect(busy).toHaveLength(2);
	});

	it('are shared by two who want the same file, until nobody does', async () => {
		const asked = server();
		const seen: number[] = [];
		const [one, two] = [new AbortController(), new AbortController()];
		const a = download('/x', { ...options, signal: one.signal });
		const b = download('/x', { ...options, signal: two.signal, onBytes: (n) => seen.push(n) });
		const files = await Promise.all([a, b]);
		expect(files.map(({ bytes }) => bytes)).toEqual([FILE, FILE]);
		// Each can give its own away.
		expect(files[0].bytes.buffer).not.toBe(files[1].bytes.buffer);
		expect([asked, seen.at(-1)]).toEqual([[undefined], FILE.length]);

		server({ upTo: 200, hangs: true }, {});
		const c = download('/y', { ...options, signal: one.signal });
		const d = download('/y', { ...options, signal: two.signal });
		vi.useFakeTimers();
		one.abort();
		await expect(c).rejects.toMatchObject({ name: 'AbortError' });
		await vi.advanceTimersByTimeAsync(20_000);
		expect((await d).bytes).toEqual(FILE);
	});

	it('stop at once when cancelled', async () => {
		const stop = new AbortController();
		const asked = server({ upTo: 200, hangs: true });
		const done = download('/x', { ...options, signal: stop.signal });
		setTimeout(() => stop.abort(), 10);
		await expect(done).rejects.toMatchObject({ name: 'AbortError' });
		expect(asked).toHaveLength(1);
	});
});

it('knows the size of ONNX Runtime', () => {
	const file = createRequire(import.meta.url).resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm');
	expect(statSync(file).size).toBe(ENGINE.bytes);
});
