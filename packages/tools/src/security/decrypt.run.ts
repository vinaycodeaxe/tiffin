import { phrase, mimeFromName, sniffBlob, ToolError, type RunFn } from '@tiffin/core';
import { Decrypter } from 'age-encryption';
import { fromStream } from '../lib/result-file';
import { makeFile, str, streamOf } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const passphrase = str(params.passphrase);
	if (!passphrase) throw new ToolError('Enter the passphrase used to encrypt this file.');
	const d = new Decrypter();
	d.addPassphrase(passphrase);
	ctx.progress(0.1, 'Deriving key (scrypt)…');
	let blob: Blob;
	try {
		blob = await fromStream(await d.decrypt(streamOf(f.blob)), f.blob.size, 'application/octet-stream', 'bin', ctx);
	} catch (e) {
		if (e instanceof ToolError || (e as Error).name === 'AbortError') throw e;
		const msg = (e as Error).message ?? '';
		throw new ToolError(
			/passphrase|identity|stanza|unwrap|decrypt/i.test(msg)
				? "That passphrase didn't unlock the file."
				: phrase("“{name}” isn't a valid age file.", { name: f.name }),
			msg
		);
	}
	const name = f.name.replace(/\.age$/i, '') || 'decrypted';
	const type = mimeFromName(name) !== 'application/octet-stream' ? mimeFromName(name) : await sniffBlob(blob, name);
	ctx.log(phrase('{name} decrypted', { name: f.name }));
	return [makeFile(name, type, blob)];
};
