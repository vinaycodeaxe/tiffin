/** Email files: reading them, and the copies that can be saved. The page cleans the HTML, which needs a DOM. */
import type { TFile } from '@tiffin/core';
import { loadPostalMime, readEmail, toEml, type EmailMessage } from '@tiffin/tools/lib/email';
import { blocksFromHtml, blocksToText, emailBlocks, emailText } from '@tiffin/tools/lib/email-text';
import { u8Part } from '@tiffin/tools/lib/util';
import { writeZip, zipjs } from '@tiffin/tools/lib/zip';
import type { WorkContext } from '../work.js';

const loadPdf = () => import('@tiffin/tools/lib/email-pdf');
export const rest = () => Promise.all([loadPostalMime(), loadPdf(), zipjs()]);

export const read = ({ file }: { file: TFile }) => readEmail(file);

/** The text of HTML that was too much for the page to clean. */
export const words = ({ html }: { html: string }) => blocksToText(blocksFromHtml(html));

/** An email to copy, and its cleaned HTML if that's what the page shows. */
interface Copy {
	message: EmailMessage;
	html?: string;
	zone: string;
}

export async function pdf({ message, html, zone }: Copy, ctx: WorkContext) {
	const { emailPdf } = await loadPdf();
	const blocks = emailBlocks(message.text, html);
	const { bytes, ...facts } = await emailPdf(message, blocks, ctx, zone);
	return { ...facts, blob: new Blob([u8Part(bytes)], { type: 'application/pdf' }) };
}

export const text = ({ message, html, zone }: Copy) =>
	new Blob([emailText(message, html, zone)], { type: 'text/plain' });

export const eml = ({ message }: { message: EmailMessage }) => toEml(message);

export const zip = ({ files }: { files: TFile[] }, ctx: WorkContext) =>
	writeZip(files, { level: 'auto', onProgress: (done) => ctx.progress(done) });
