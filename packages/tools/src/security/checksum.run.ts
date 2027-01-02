import { phrase, formatBytes, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { bool, makeFile, str, streamOf, throwIfAborted, tick } from '../lib/util';

const LABEL: Record<string, string> = { sha256: 'SHA-256', sha512: 'SHA-512', sha1: 'SHA-1', md5: 'MD5', blake3: 'BLAKE3' };

async function hasher(algorithm: string) {
	// Named one by one: a page would get the whole library otherwise, which is more than twice as large.
	const { createBLAKE3, createMD5, createSHA1, createSHA256, createSHA512 } = await import('hash-wasm');
	switch (algorithm) {
		case 'sha512':
			return createSHA512();
		case 'sha1':
			return createSHA1();
		case 'md5':
			return createMD5();
		case 'blake3':
			return createBLAKE3();
		default:
			return createSHA256();
	}
}

/** Stream the file in chunks so multi-GB files never sit fully in memory. */
export async function hashBlob(blob: Blob, algorithm: string, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<string> {
	if (signal) throwIfAborted(signal);
	const h = await hasher(algorithm);
	if (signal) throwIfAborted(signal);
	h.init();
	const reader = streamOf(blob).getReader();
	// A pending read must not keep the file alive after cancellation.
	let cancelling: Promise<void> | undefined;
	const cancel = () => { cancelling = reader.cancel(); };
	signal?.addEventListener('abort', cancel, { once: true });
	let done = 0;
	let yielded = performance.now();
	try {
		for (;;) {
			const { value, done: end } = await reader.read();
			if (signal) throwIfAborted(signal);
			if (end) break;
			h.update(value);
			done += value.length;
			onProgress?.(blob.size ? done / blob.size : 1);
			if (performance.now() - yielded > 50) {
				await tick();
				yielded = performance.now();
			}
		}
		if (done !== blob.size) throw new ToolError('A file could not be read completely.');
		return h.digest('hex');
	} finally {
		signal?.removeEventListener('abort', cancel);
		reader.releaseLock();
		await cancelling;
	}
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const algorithm = str(params.algorithm, 'sha256');
	const hex = await hashBlob(f.blob, algorithm, (p) => ctx.progress(p, phrase('Hashing {size}', { size: formatBytes(f.blob.size * p) })), ctx.signal);
	const expected = str(params.expected).trim().toLowerCase().replace(/\s+/g, '');
	if (expected) {
		ctx.log(
			phrase(expected === hex ? '✓ {name}: {value} matches' : '✗ {name}: {value} does NOT match the expected value', {
				name: f.name,
				value: LABEL[algorithm]
			})
		);
	} else {
		ctx.log(`${f.name}: ${LABEL[algorithm]} ${hex}`);
	}
	const out: TFile[] = bool(params.keep) ? [f] : [];
	out.push(makeFile(`${f.name}.${algorithm}`, 'text/plain', `${hex}  ${f.name}\n`));
	return out;
};
