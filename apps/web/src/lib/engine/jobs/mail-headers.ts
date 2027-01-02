/** Mail headers, for the header analyser. The mail stays here, to check its signatures. */
import { phrase, ToolError, uiLabel, type TFile } from '@tiffin/core';
import { loadPostalMime, MAX_EMAIL_BYTES, msgHeaders } from '@tiffin/tools/lib/email';
import { analyse, type Analysis } from '@tiffin/tools/security/mail/analyse';
import { isSigned, signaturesIn } from '@tiffin/tools/security/mail/dkim';
import { noHeaders, splitMail, type Mail } from '@tiffin/tools/security/mail/headers';
import { SAMPLE_MAIL, SAMPLE_RECORD } from '@tiffin/tools/security/mail/sample';

let mail: Mail = { headers: [], body: null };

async function look(bytes: Uint8Array, isPasted = false): Promise<Analysis> {
	mail = splitMail(bytes);
	if (!mail.headers.length) throw noHeaders();
	return analyse(mail, isPasted);
}

export const read = ({ text }: { text: string }) => look(new TextEncoder().encode(text), true);

export async function open({ file: { name, blob } }: { file: TFile }): Promise<Analysis> {
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	if (blob.size > MAX_EMAIL_BYTES)
		throw new ToolError(
			phrase('“{name}” is larger than {count} MB, the most this device can open here.', {
				name,
				count: MAX_EMAIL_BYTES / 1024 / 1024
			})
		);
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const other = () =>
		new ToolError(
			phrase('“{name}” isn’t an email file.', { name }),
			'Choose a message saved as .eml or .msg.'
		);
	if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
		const headers = msgHeaders(bytes);
		if (headers === null) throw other();
		if (!headers.trim())
			throw new ToolError(
				phrase('“{name}” has no headers.', { name }),
				uiLabel('Outlook keeps none for mails that never left your company.')
			);
		return look(new TextEncoder().encode(headers));
	}
	const opened = await look(bytes).catch(() => null);
	if (!opened) throw other();
	return opened;
}

/** One signature, with the key that somebody looked up. */
export const signed = ({ index, record }: { index: number; record: string }) =>
	isSigned(mail, signaturesIn(mail.headers)[index]!, record);

export const sample = () => ({ text: SAMPLE_MAIL, record: SAMPLE_RECORD });
export const rest = () => loadPostalMime();
