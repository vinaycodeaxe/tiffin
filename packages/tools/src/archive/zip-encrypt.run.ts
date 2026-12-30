import { phrase, formatBytes, ToolError, uniqueNames, type RunFn } from '@tiffin/core';
import { fileFor } from '../lib/result-file';
import { makeFile, str, throwIfAborted } from '../lib/util';
import { writeProtectedZip } from '../lib/zip';

export const run: RunFn = async (files, params, ctx) => {
	const password = str(params.password);
	if (!password) throw new ToolError('Enter a password to protect the ZIP.');
	if (password.length < 8) throw new ToolError('Use a password of at least 8 characters.', 'ZIP encryption is only as strong as its password — a few random words work well.');
	const zipCrypto = str(params.encryption, 'aes256') === 'zipcrypto';
	let name = str(params.name, 'protected.zip').trim() || 'protected.zip';
	if (!/\.zip$/i.test(name)) name += '.zip';
	throwIfAborted(ctx.signal);
	const entries = uniqueNames(files);
	const large = await fileFor(entries.reduce((n, f) => n + f.blob.size, 0), 'zip', ctx);
	const blob = await writeProtectedZip(entries, {
		password,
		zipCrypto,
		level: (str(params.level, 'auto') as 'auto' | 'store' | 'max') || 'auto',
		signal: ctx.signal,
		onProgress: (fraction, file) => ctx.progress(fraction, phrase('Encrypting {file}', { file })),
		file: large
	}).catch(async (error: unknown) => {
		await large?.discard();
		throw error;
	});
	ctx.log(
		phrase('{count} file(s) → {name} ({size}, {value})', {
			count: entries.length,
			name,
			size: formatBytes(blob.size),
			value: zipCrypto ? phrase('ZipCrypto — weak') : 'AES-256'
		})
	);
	if (zipCrypto) ctx.log('ZipCrypto can be cracked in minutes; use it only when the receiver’s tool can’t open AES.');
	return [makeFile(name, 'application/zip', blob)];
};
