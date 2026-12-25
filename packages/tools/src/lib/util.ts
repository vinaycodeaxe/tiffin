import { CancelledError, ToolError, type TFile, type ToolDefinition, type UiMessage } from '@tiffin/core';

export function defineTool<T extends ToolDefinition>(meta: T): T {
	return meta;
}

export async function bytesOf(file: TFile | Blob): Promise<Uint8Array> {
	const blob = 'blob' in file ? file.blob : file;
	return new Uint8Array(await blob.arrayBuffer());
}

export function makeFile(name: string, type: string, data: BlobPart | BlobPart[] | Blob): TFile {
	const blob = data instanceof Blob && data.type === type ? data : new Blob(Array.isArray(data) ? data : [data], { type });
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

/** Yield to the event loop so progress messages flush and cancellation can land. */
/** Browsers' words for code or files that couldn't be fetched. The app explains those itself. */
const NOT_LOADED = /dynamically imported module|Importing a module script failed|Failed to fetch|Load failed|NetworkError/i;

/**
 * Runs a tool so that nobody sees an error message meant for developers. Anything unforeseen becomes `detail` and
 * `advice`. The tool's own errors, cancelling and files that couldn't load keep their meaning.
 */
export async function explained<T>(job: () => Promise<T>, detail: UiMessage, advice: UiMessage): Promise<T> {
	try {
		return await job();
	} catch (e) {
		if (e instanceof ToolError || (e instanceof Error && (e.name === 'AbortError' || NOT_LOADED.test(e.message)))) throw e;
		throw new ToolError(detail, advice);
	}
}

export const tick = () => new Promise<void>((r) => setTimeout(r, 0));
