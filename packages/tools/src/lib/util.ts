import { CancelledError, isLoadFailure, ToolError, type TFile, type ToolDefinition, type UiMessage } from '@tiffin/core';

export function defineTool<T extends ToolDefinition>(meta: T): T {
	return meta;
}

/** Safari can't read more than 100 MB at once of a Blob in memory, as the results of other steps are. A picked file is no problem. */
const AT_ONCE = 2 ** 26;

export async function bytesOf(file: TFile | Blob): Promise<Uint8Array> {
	const blob = 'blob' in file ? file.blob : file;
	if (blob.size <= AT_ONCE) return new Uint8Array(await blob.arrayBuffer());
	const bytes = new Uint8Array(blob.size);
	for (let at = 0; at < blob.size; at += AT_ONCE) bytes.set(new Uint8Array(await blob.slice(at, at + AT_ONCE).arrayBuffer()), at);
	return bytes;
}

/** The same as blob.stream(), for files of any size in every browser. */
export function streamOf(blob: Blob): ReadableStream<Uint8Array<ArrayBuffer>> {
	if (blob.size <= AT_ONCE) return blob.stream();
	let at = 0;
	let part: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
	return new ReadableStream({
		async pull(stream) {
			for (;;) {
				part ??= blob.slice(at, (at += AT_ONCE)).stream().getReader();
				const { value, done } = await part.read();
				if (!done) return stream.enqueue(value);
				part = undefined;
				if (at >= blob.size) return stream.close();
			}
		},
		cancel: (reason) => part?.cancel(reason)
	});
}

/** The same content under another type. Still known as a stored file, if it is one. */
export const withType = (blob: TFile['blob'], type: string): TFile['blob'] =>
	blob.type === type ? blob : Object.assign(blob.slice(0, blob.size, type), { stored: blob.stored });

export function makeFile(name: string, type: string, data: BlobPart | BlobPart[] | Blob): TFile {
	const blob = data instanceof Blob ? withType(data, type) : new Blob(Array.isArray(data) ? data : [data], { type });
	return { name, type, blob };
}

/** `new Blob([u8])` with TS-friendly typing for possibly shared buffers. */
export function u8Part(u8: Uint8Array): BlobPart {
	return u8 as unknown as BlobPart;
}

export function throwIfAborted(signal: AbortSignal): void {
	if (signal.aborted) throw new CancelledError();
}

export function str(v: unknown, fallback = ''): string {
	return typeof v === 'string' ? v : v === undefined || v === null ? fallback : String(v);
}

export function num(v: unknown, fallback = 0): number {
	const n = typeof v === 'number' ? v : Number(v);
	return Number.isFinite(n) ? n : fallback;
}

export function bool(v: unknown): boolean {
	return v === true || v === 'true';
}

/**
 * Runs a tool so that nobody sees an error message meant for developers. Anything unforeseen becomes `detail` and
 * `advice`. The tool's own errors, cancelling and files that couldn't load, which the app explains, keep their meaning.
 */
export async function explained<T>(job: () => Promise<T>, detail: UiMessage, advice: UiMessage): Promise<T> {
	try {
		return await job();
	} catch (e) {
		if (e instanceof ToolError || (e instanceof Error && (e.name === 'AbortError' || isLoadFailure(e.message)))) throw e;
		throw new ToolError(detail, advice, { cause: e });
	}
}

/** Yield to the event loop so progress messages flush and cancellation can land. */
export const tick = () => new Promise<void>((r) => setTimeout(r, 0));
