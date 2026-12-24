import { PDFDocument } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';
import { requireGlyphs } from '@tiffin/tools/lib/page-art';
import { pdfTextFonts } from '@tiffin/tools/lib/pdf-text';
import { expect, it } from 'vitest';
import { previewProblem } from './preview-problem';

const failure = (work: Promise<unknown>) =>
	work.then(
		() => undefined,
		(e: unknown) => previewProblem(e)
	);

it('offers another try when something didn’t download, but not when the page has to change', async () => {
	const doc = await PDFDocument.create();
	const nowhere = { assetUrl: (path: string) => `http://127.0.0.1:9${path}` };
	expect(await failure(pdfTextFonts(doc, nowhere, ['नमस्ते']))).toMatchObject({ retry: true });
	expect(
		previewProblem(new TypeError('Failed to fetch dynamically imported module: x.js'))
	).toMatchObject({ retry: true });

	const latin = await pdfTextFonts(doc, null, ['cat']);
	const letters = await failure(Promise.resolve().then(() => requireGlyphs(latin, ['猫'])));
	expect(letters).toMatchObject({ retry: false });
	expect(previewProblem(new ToolError('Too long.', 'Shorten it.'))).toEqual({
		text: new ToolError('Too long.', 'Shorten it.').description,
		retry: false
	});
	expect(previewProblem(new Error('x is undefined')).retry).toBe(false);
});
