/** Email files: reading them, and the copies that can be saved. The page cleans the HTML, which needs a DOM. */
import type { TFile } from '@tiffin/core';
import { loadPostalMime, readEmail, toEml, type EmailMessage } from '@tiffin/tools/lib/email';
import type { blocksFromText } from '@tiffin/tools/lib/email-text';
import { u8Part } from '@tiffin/tools/lib/util';
import { writeZip, zipjs } from '@tiffin/tools/lib/zip';
import type { WorkContext } from '../work.js';

const loadPdf = () => import('@tiffin/tools/lib/email-pdf');
export const rest = () => Promise.all([loadPostalMime(), loadPdf(), zipjs()]);

export const read = ({ file }: { file: TFile }) => readEmail(file);

export async function pdf(
	{
		message,
		blocks,
		zone
	}: { message: EmailMessage; blocks: ReturnType<typeof blocksFromText>; zone: string },
	ctx: WorkContext
) {
	const { emailPdf } = await loadPdf();
	const { bytes, ...facts } = await emailPdf(message, blocks, ctx, zone);
	return { ...facts, blob: new Blob([u8Part(bytes)], { type: 'application/pdf' }) };
}

export const eml = ({ message }: { message: EmailMessage }) => toEml(message);

export const zip = ({ files }: { files: TFile[] }, ctx: WorkContext) =>
	writeZip(files, { level: 'auto', onProgress: (done) => ctx.progress(done) });
