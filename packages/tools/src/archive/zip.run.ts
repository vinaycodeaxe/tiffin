import { phrase, formatBytes, uniqueNames, type RunFn } from '@tiffin/core';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { makeFile, str, throwIfAborted, u8Part } from '../lib/util';

const STORED = /^(image\/(jpeg|png|webp|avif|gif|heic|heif)|video\/|audio\/(mpeg|mp4|aac|ogg)|application\/(zip|pdf|x-age-encrypted|gzip))/;

export const run: RunFn = async (files, params, ctx) => {
	const level = str(params.level, 'auto');
	let name = str(params.name, 'files.zip').trim() || 'files.zip';
	if (!/\.zip$/i.test(name)) name += '.zip';
	const chunks: Uint8Array[] = [];
	let failed: Error | null = null;
	const zip = new Zip((err, chunk) => {
		if (err) failed = err;
		else chunks.push(chunk);
	});
	const entries = uniqueNames(files);
	for (let i = 0; i < entries.length; i++) {
		throwIfAborted(ctx.signal);
		const f = entries[i]!;
		ctx.progress(i / entries.length, phrase('Adding {name}', { name: f.name }));
		const store = level === 'store' || (level === 'auto' && STORED.test(f.type));
		const entry = store ? new ZipPassThrough(f.name) : new ZipDeflate(f.name, { level: level === 'max' ? 9 : 6 });
		entry.mtime = new Date();
		zip.add(entry);
		const reader = f.blob.stream().getReader();
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			entry.push(value);
		}
		entry.push(new Uint8Array(0), true);
		if (failed) throw failed;
	}
	zip.end();
	if (failed) throw failed;
	const blob = new Blob(chunks.map(u8Part), { type: 'application/zip' });
	ctx.log(phrase('{count} file(s) → {name} ({size})', { count: entries.length, name, size: formatBytes(blob.size) }));
	return [makeFile(name, 'application/zip', blob)];
};
