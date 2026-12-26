import { phrase, renameFile, sniffMime, uiLabel, type RunFn } from '@tiffin/core';
import { withoutMetadata } from '../lib/exif';
import { officeToMarkdown } from '../lib/office-markdown';
import { bool, bytesOf, explained, makeFile, u8Part } from '../lib/util';
import { writeZip } from '../lib/zip';

export const run: RunFn = (files, params, ctx) => {
	const file = files[0]!;
	return explained(
		async () => {
			const { markdown, pictures, notes } = await officeToMarkdown(await bytesOf(file), file.name, { pictures: bool(params.pictures), notes: bool(params.notes), hidden: bool(params.hidden) });
			ctx.signal.throwIfAborted();
			for (const note of notes) ctx.log(note);
			const document = makeFile(renameFile(file.name, { ext: 'md' }), 'text/markdown', markdown);
			if (!pictures.length) return [document];
			ctx.log(phrase('{count} picture(s) are in the images folder of the ZIP.', { count: pictures.length }));
			// They may well end up on the web, in a README for example.
			const images = await Promise.all(
				pictures.map(async ({ name, data }) => {
					const picture = makeFile(`images/${name}`, sniffMime(data.subarray(0, 512), name), u8Part(data));
					return (await withoutMetadata(picture)) ?? picture;
				})
			);
			const zip = await writeZip([document, ...images], { level: 'auto' });
			return [makeFile(renameFile(file.name, { ext: 'zip' }), 'application/zip', zip)];
		},
		phrase('Couldn’t convert “{name}”.', { name: file.name }),
		uiLabel('It may be damaged, or too large for this device. Open it in Office, save a new copy and try again.')
	);
};
