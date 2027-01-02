/** Unpacks .gz files of any size, piece by piece. */

/** Needed only for files that were joined. */
export const loadGunzip = () => import('fflate');

/** Counts what's read from a stream, to say how far it is. */
const counted = (stream: ReadableStream<Uint8Array>, seen: (bytes: number) => void) =>
	stream.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, out) {
				seen(chunk.length);
				out.enqueue(chunk);
			}
		})
	);

/**
 * What's in a .gz file. The browser's own reader is several times faster, but it stops after the first part of files that
 * were joined, as servers do with their logs. Then fflate goes on from there. `cut` is called when the file ends early.
 */
export async function* gunzipped(blob: Blob, { progress, cut }: { progress?: (fraction: number) => void; cut?: () => void } = {}): AsyncGenerator<Uint8Array> {
	let given = 0;
	let read = 0;
	const seen = (bytes: number) => progress?.((read += bytes) / blob.size);
	try {
		const packed = counted(blob.stream(), seen) as ReadableStream<Uint8Array<ArrayBuffer>>;
		const reader = packed.pipeThrough(new DecompressionStream('gzip')).getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			given += value.length;
			yield value;
		}
	} catch (error) {
		if (!(error instanceof TypeError)) throw error;
	}
	const { Gunzip } = await loadGunzip();
	let out: Uint8Array[] = [];
	let skip = given;
	const unpack = new Gunzip((data) => {
		const rest = data.subarray(Math.min(skip, data.length));
		skip -= data.length - rest.length;
		if (rest.length) out.push(rest);
	});
	const reader = blob.stream().getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			unpack.push(value ?? new Uint8Array(), done);
			yield* out;
			out = [];
			if (done) return;
		}
	} catch {
		yield* out;
		cut?.();
	}
}

const PIECE = 16 * 1024 * 1024;

/** The same as one Blob, which browsers can keep on disk. Undefined when it's more than `limit` bytes. */
export async function gunzipToBlob(blob: Blob, limit: number, hooks: Parameters<typeof gunzipped>[1] = {}): Promise<Blob | undefined> {
	const pieces: Blob[] = [];
	let part: Uint8Array[] = [];
	let size = 0;
	let total = 0;
	for await (const chunk of gunzipped(blob, hooks)) {
		total += chunk.length;
		if (total > limit) return undefined;
		part.push(chunk);
		size += chunk.length;
		if (size < PIECE) continue;
		pieces.push(new Blob(part as BlobPart[]));
		part = [];
		size = 0;
	}
	return new Blob([...pieces, ...(part as BlobPart[])]);
}
