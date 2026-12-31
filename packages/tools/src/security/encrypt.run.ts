import { phrase, ToolError, type RunFn } from '@tiffin/core';
import { Encrypter } from 'age-encryption';
import { fromStream } from '../lib/result-file';
import { makeFile, str, streamOf } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const passphrase = str(params.passphrase);
	if (passphrase.length < 8) throw new ToolError('Use a passphrase of at least 8 characters.', 'Four random words are easy to type and very strong.');
	const e = new Encrypter();
	e.setPassphrase(passphrase);
	ctx.progress(0.1, 'Deriving key (scrypt)…');
	const blob = await fromStream(await e.encrypt(streamOf(f.blob)), f.blob.size, 'application/x-age-encrypted', 'age', ctx);
	ctx.log(phrase('{name} encrypted', { name: f.name }));
	return [makeFile(`${f.name}.age`, 'application/x-age-encrypted', blob)];
};
