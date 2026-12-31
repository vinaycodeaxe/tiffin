import { phrase, formatBytes, uniqueNames, type RunFn, type TFile } from '@tiffin/core';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { fileFor } from '../lib/result-file';
import { makeFile, str, streamOf, throwIfAborted, u8Part } from '../lib/util';

const STORED = /^(image\/(jpeg|png|webp|avif|gif|heic|heif)|video\/|audio\/(mpeg|mp4|aac|ogg)|application\/(zip|pdf|x-age-encrypted|gzip))/;

export const run: RunFn = async (files, params, ctx) => {
	const level = str(params.level, 'auto');
	let name = str(params.name, 'files.zip').trim() || 'files.zip';
	if (!/\.zip$/i.test(name)) name += '.zip';
	const entries = uniqueNames(files);
	const stored = ({ type }: TFile) => level === 'store' || (level === 'auto' && STORED.test(type));
	// What isn't packed already gets much smaller, usually to less than a third.
	const large = await fileFor(entries.reduce((n, f) => n + f.blob.size / (stored(f) ? 1 : 3), 0), 'zip', ctx);
	const chunks: Uint8Array[] = [];
	let failed: Error | null = null;
	const zip = new Zip((err, chunk) => {
		if (err) failed = err;
		else if (large) large.write(chunk);
		else chunks.push(chunk);
	});
	try {
		for (let i = 0; i < entries.length; i++) {
			const f = entries[i]!;
			ctx.progress(i / entries.length, phrase('Adding {name}', { name: f.name }));
			const entry = stored(f) ? new ZipPassThrough(f.name) : new ZipDeflate(f.name, { level: level === 'max' ? 9 : 6 });
			entry.mtime = new Date();
			zip.add(entry);
			const reader = streamOf(f.blob).getReader();
			for (;;) {
				const { value, done } = await reader.read();
				throwIfAborted(ctx.signal);
				if (done) break;
				entry.push(value);
			}
			entry.push(new Uint8Array(0), true);
			if (failed) throw failed;
		}
		zip.end();
		if (failed) throw failed;
		const blob = large ? await large.finish('application/zip') : new Blob(chunks.map(u8Part), { type: 'application/zip' });
		ctx.log(phrase('{count} file(s) → {name} ({size})', { count: entries.length, name, size: formatBytes(blob.size) }));
		return [makeFile(name, 'application/zip', blob)];
	} catch (error) {
		await large?.discard();
		throw error;
	}
};
