import { phrase, ToolError, type RunFn } from '@tiffin/core';
import { Encrypter } from 'age-encryption';
import { makeFile, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const passphrase = str(params.passphrase);
	if (passphrase.length < 8) throw new ToolError('Use a passphrase of at least 8 characters.', 'Four random words are easy to type and very strong.');
	const e = new Encrypter();
	e.setPassphrase(passphrase);
	ctx.progress(0.1, 'Deriving key (scrypt)…');
	const stream = await e.encrypt(f.blob.stream());
	const blob = await new Response(stream).blob();
	ctx.log(phrase('{name} encrypted', { name: f.name }));
	return [makeFile(`${f.name}.age`, 'application/x-age-encrypted', blob)];
};
