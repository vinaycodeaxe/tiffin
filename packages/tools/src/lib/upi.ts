/** UPI payment links, as scanned by any UPI app in India. */
import { uiLabel, type UiMessage } from '@tiffin/core';

export interface UpiPayment {
	vpa: string;
	name: string;
	/** Rupees. 0 leaves the amount to the person paying. */
	amount: number;
	note: string;
}

/** Half an emoji, left where a length limit cut it, can't be encoded. */
const encode = (text: string) => encodeURIComponent(text.trim().replace(/\p{Cs}/gu, ''));

/** UPI payment link for QR codes (any UPI app can scan it). */
export function upiLink(o: UpiPayment): string {
	const q = [`pa=${encode(o.vpa).replace(/%40/g, '@')}`, `pn=${encode(o.name)}`];
	if (o.amount > 0) q.push(`am=${o.amount.toFixed(2)}`);
	q.push('cu=INR');
	const note = encode(o.note.trim().slice(0, 50));
	if (note) q.push(`tn=${note}`);
	return `upi://pay?${q.join('&')}`;
}

export const validUpi = (vpa: string) => /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(vpa.trim());

/** What is wrong with a typed UPI ID. Only the format: nobody but the bank can say whose it is. */
export function upiProblem(vpa: string): UiMessage {
	const id = vpa.trim();
	if (!id) return '';
	// Bank handles have no dots, except NPCI's own for account, mobile and Aadhaar numbers.
	if (/@[^@]*\.[^@]*$/.test(id) && !/\.npci$/i.test(id))
		return uiLabel('This looks like an email address. A UPI ID ends in a bank handle, such as name@okhdfcbank.');
	return validUpi(id) ? '' : uiLabel('A UPI ID looks like name@bank.');
}

/** A typed amount in rupees: 0 when left empty, null when it isn't one. Accepts 1,50,000 and ₹99.50. */
export function upiAmount(text: string): number | null {
	const typed = text.replace(/^\s*₹|[\s,]/g, '');
	if (!typed) return 0;
	return /^\d{1,7}(\.\d{1,2})?$/.test(typed) && Number(typed) > 0 ? Number(typed) : null;
}

/** What a scanned UPI code asks for, or null for anything else. `asks` is an amount that isn't plain rupees, as written. */
export function readUpi(text: string): (UpiPayment & { asks?: string }) | null {
	if (!/^upi:\/\/pay\b/i.test(text)) return null;
	const query = new URLSearchParams(text.slice(text.indexOf('?') + 1));
	const vpa = query.get('pa')?.trim();
	if (!vpa) return null;
	const amount = query.get('am')?.trim() ?? '';
	const currency = query.get('cu')?.trim().toUpperCase() || 'INR';
	const plain = /^\d+(\.\d+)?$/.test(amount) && currency === 'INR';
	return {
		vpa,
		name: query.get('pn')?.trim() ?? '',
		amount: plain ? Number(amount) : 0,
		note: query.get('tn')?.trim() ?? '',
		...(amount && !plain ? { asks: currency === 'INR' ? amount : `${amount} ${currency}` } : {})
	};
}
