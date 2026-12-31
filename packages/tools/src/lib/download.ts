/** Downloads over bad connections: one that breaks off or hangs is tried again, from where it stopped. */
import { isRunning, share } from './shared';
import { throwIfAborted } from './util';

/** Longer without a byte means that the connection hangs. */
const HANGS = 20_000;
/** Tries without getting any further. */
const TRIES = 5;

export class HttpError extends Error {
	constructor(readonly status: number) {
		super(`HTTP ${status}`);
	}
}

const never = new AbortController().signal;

/** One try. `onStart` gets the answer, and `onChunk` each part of the file. Fails when nothing comes for a while. */
export async function receive(
	url: string,
	{ signal = never, onStart, onChunk, fetch: get = fetch, ...init }: Omit<RequestInit, 'signal'> & { signal?: AbortSignal; onStart?: (res: Response) => void; onChunk: (chunk: Uint8Array) => void; fetch?: typeof fetch }
): Promise<void> {
	throwIfAborted(signal);
	const stop = new AbortController();
	const cancel = () => stop.abort();
	signal.addEventListener('abort', cancel);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let hangs = false;
	const alive = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			hangs = true;
			cancel();
		}, HANGS);
	};
	try {
		alive();
		const res = await get(url, { ...init, signal: stop.signal });
		if (!res.ok || !res.body) throw new HttpError(res.status);
		onStart?.(res);
		for (const reader = res.body.getReader(); ; ) {
			alive();
			const { done, value } = await reader.read();
			if (done) return;
			onChunk(value);
		}
	} catch (error) {
		throwIfAborted(signal);
		// Not an AbortError: nobody has cancelled this.
		throw hangs ? new DOMException('hangs', 'TimeoutError') : error;
	} finally {
		clearTimeout(timer);
		signal.removeEventListener('abort', cancel);
	}
}

export interface DownloadOptions {
	signal?: AbortSignal;
	cache?: RequestCache;
	/** Bytes received so far. */
	onBytes?: (received: number) => void;
	/** False for files that the server sends compressed: their bytes don't count up to a place to go on from. */
	resume?: boolean;
	/** Tests don't wait. */
	wait?: (ms: number) => Promise<void>;
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const mayPass = (status: number) => status === 408 || status === 429 || status >= 500;
/** The server has nothing after what has arrived. */
const NO_MORE = 416;

/** What has arrived of files that failed in the end. The next time goes on from there. */
const unfinished = new Map<string, Uint8Array[]>();

interface Downloaded {
	bytes: Uint8Array<ArrayBuffer>;
	headers: Headers;
}

/** The whole file. Two who want it at the same time get it from one download. */
export async function download(url: string, options: DownloadOptions = {}): Promise<Downloaded> {
	const { signal, onBytes, cache } = options;
	const key = `${cache === 'reload' ? 'again ' : ''}${url}`;
	const joins = isRunning(key);
	const { bytes, headers } = await share<Downloaded, number>(key, (signal, onBytes) => getAll(url, { ...options, signal, onBytes }), { signal, onNews: onBytes });
	// Whoever gets it hands it on to a worker, and then it's gone here.
	return { bytes: joins ? bytes.slice() : bytes, headers };
}

async function getAll(url: string, { signal, cache, onBytes, resume = true, wait = pause }: DownloadOptions): Promise<Downloaded> {
	let chunks = unfinished.get(url) ?? [];
	let received = chunks.reduce((n, chunk) => n + chunk.length, 0);
	let headers = new Headers();
	unfinished.delete(url);
	for (let left = TRIES; ; ) {
		const before = received;
		try {
			await receive(url, {
				signal,
				cache,
				headers: received ? { Range: `bytes=${received}-` } : {},
				onStart(res) {
					headers = res.headers;
					if (res.status !== 206) [chunks, received] = [[], 0];
				},
				onChunk(chunk) {
					chunks.push(chunk);
					received += chunk.length;
					onBytes?.(received);
				}
			});
			const bytes = new Uint8Array(received);
			let at = 0;
			for (const chunk of chunks) {
				bytes.set(chunk, at);
				at += chunk.length;
			}
			return { bytes, headers };
		} catch (error) {
			const status = error instanceof HttpError ? error.status : 0;
			if (!resume || status === NO_MORE) [chunks, received] = [[], 0];
			left = received > before ? TRIES : left - 1;
			const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
			if (signal?.aborted || !left || offline || (status && status !== NO_MORE && !mayPass(status))) {
				if (received) unfinished.set(url, chunks);
				throw error;
			}
			await wait(500 * 2 ** (TRIES - left));
		}
	}
}
