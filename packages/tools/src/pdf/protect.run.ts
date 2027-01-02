import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { dropArchiveClaim, stripPdfMetadata } from '../lib/pdf-metadata';
import { SIGNED_COPY } from '../lib/pdf-review';
import { flattenSignatures } from '../lib/pdf-signatures';
import { bool, bytesOf, makeFile, str, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const password = str(params.password);
	if (password.length < 4) {
		throw new ToolError('Choose a password with at least 4 characters.', 'Longer passphrases are much stronger.');
	}
	const doc = await loadPdf(await bytesOf(f), f.name);
	const signed = await flattenSignatures(doc);
	if (dropArchiveClaim(doc)) ctx.log('Archive PDFs (PDF/A) can’t have a password, so the protected copy is an ordinary PDF.');
	if (bool(params.strip)) await stripPdfMetadata(doc);
	doc.encrypt({
		userPassword: password,
		ownerPassword: str(params.owner) || password,
		permissions: {
			printing: bool(params.printing) ? 'highResolution' : false,
			copying: bool(params.copying),
			modifying: bool(params.modifying),
			annotating: bool(params.modifying),
			fillingForms: true,
			contentAccessibility: true,
			documentAssembly: bool(params.modifying)
		}
	});
	ctx.log('Encrypted with AES-256');
	if (signed) ctx.log(SIGNED_COPY, true);
	return [makeFile(renameFile(f.name, { suffix: 'protected' }), PDF_MIME, u8Part(await savePdf(doc)))];
};
