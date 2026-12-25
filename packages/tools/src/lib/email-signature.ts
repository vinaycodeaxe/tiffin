/**
 * Email signatures as tables with inline styles: the subset of HTML that desktop Outlook's Word engine, Gmail
 * and Apple Mail all keep. Style blocks, classes, web fonts and SVG are dropped by at least one of them.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { contrastRatio, parseColor } from './color';

export interface SignatureLink {
	label: string;
	url: string;
}

export interface SignatureDetails {
	name: string;
	role: string;
	company: string;
	phone: string;
	email: string;
	website: string;
	address: string;
	note: string;
	links: SignatureLink[];
	/** Public https address of a picture. It is never loaded here. */
	logo: string;
	logoWidth: number;
	accent: string;
	font: SignatureFont;
	layout: 'side' | 'stacked';
}

export const SIGNATURE_FONTS = {
	Arial: 'Arial,Helvetica,sans-serif',
	Verdana: 'Verdana,Geneva,sans-serif',
	Tahoma: 'Tahoma,Geneva,sans-serif',
	'Trebuchet MS': "'Trebuchet MS',Arial,sans-serif",
	Georgia: 'Georgia,serif',
	'Times New Roman': "'Times New Roman',Times,serif"
} as const;
export type SignatureFont = keyof typeof SIGNATURE_FONTS;

export const MAX_LINKS = 6;
/** Gmail refuses longer signatures. */
export const GMAIL_LIMIT = 10_000;

const TEXT_LIMIT = 120;
const LONG_LIMIT = 500;

export const blankSignature = (): SignatureDetails => ({
	name: '', role: '', company: '', phone: '', email: '', website: '', address: '', note: '', links: [],
	logo: '', logoWidth: 96, accent: '#0b57d0', font: 'Arial', layout: 'side'
});

export const sampleSignature = (): SignatureDetails => ({
	...blankSignature(),
	name: 'Asha Rao',
	role: 'Head of Design',
	company: 'Example Studio',
	phone: '+91 98765 43210',
	email: 'asha@example.com',
	website: 'example.com',
	address: '12 Lake Road, Pune 411001',
	links: [{ label: 'LinkedIn', url: 'https://www.linkedin.com/in/example' }],
	logo: 'https://example.com/logo.png'
});

/** A piece of a signature: text, or an element. Kept as data, so a page can draw it without raw HTML. */
export type SignaturePart = string | { tag: string; attrs: Record<string, string>; inside: SignaturePart[] };

const part = (tag: string, attrs: Record<string, string>, ...inside: SignaturePart[]): SignaturePart => ({ tag, attrs, inside });
/** The parts with something between each two. */
const between = (parts: SignaturePart[], separator: SignaturePart) => parts.flatMap((p, i) => (i ? [separator, p] : [p]));
const GAP = '\u00a0|\u00a0';

/** Markup, and the characters beyond ASCII that the layout adds, as numbers. */
const escape = (s: string) => s.replace(/[&<>"'\u00a0\u00b7]/g, (c) => `&#${c.charCodeAt(0)};`);
function toHtml(piece: SignaturePart): string {
	if (typeof piece === 'string') return escape(piece);
	const { tag, attrs, inside } = piece;
	const open = `<${tag}${Object.entries(attrs).map(([name, value]) => ` ${name}="${escape(value)}"`).join('')}>`;
	return /^(?:img|br)$/.test(tag) ? open : `${open}${inside.map(toHtml).join('')}</${tag}>`;
}
const lines = (s: string) => s.split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean);

/** A web address people can open, or an error that says which field to fix. */
export function webAddress(input: string, label: UiMessage): string {
	const text = input.trim();
	const fail = () => new ToolError(phrase('{label}: use a full web address, like https://example.com.', { label: phrase(label) }));
	let url: URL;
	try {
		url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+:\d/.test(text) ? text : `https://${text}`);
	} catch {
		throw fail();
	}
	if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname.includes('.') || /\s/.test(text)) throw fail();
	return url.href;
}

/** A number to dial. Text with an extension or more than one number gets no link, because it would call a wrong one. */
function dialled(phone: string): string {
	// +44 (0)20 … is dialled without the zero. So is +91 080 …, because no number in India starts with one.
	const text = phone.trim().replace(/^(\+\d{1,3})[\s.–-]*\(0\)/, '$1').replace(/^(\+91[\s.(–-]*)0/, '$1');
	const digits = text.replace(/\D/g, '');
	if (!/^\+?[\d\s().–-]+$/.test(text) || digits.length < 5 || digits.length > 15) return '';
	// 2222 3333-34 is two lines: a whole Indian number, with or without its area code, then more digits.
	const groups = text.replace(/[^\d+]+/g, ' ').trim();
	if (/^(?:\+91 ?|0)?[1-9](?: ?\d){9} \d/.test(groups)) return '';
	// A local number has six to eight digits. But 9876 5432 10 is one mobile number, unlike 6666 1234-35.
	const mobile = /^(?:91)?[6-9]\d{9}$/.test(digits) && !/^(?:\+91[\s–-]*)?[67].*[–-]/.test(text);
	if (!mobile && /^(?:\+91 ?)?[2-9]\d\d(?:\d ?\d{4} \d| ?\d{3,4} \d\d?$)/.test(groups)) return '';
	return text.startsWith('+') ? `+${digits}` : digits;
}

/** Why a logo address can't work in an email, judged from the address alone. */
function logoAddress(input: string): string {
	const text = input.trim();
	if (/^(?:data|blob|file):/i.test(text) || /^(?:[a-z]:)?[\\/]/i.test(text))
		throw new ToolError('Logo: this picture is only on your device. Use the web address of a copy that anyone can open.');
	const href = webAddress(text, uiLabel('Logo'));
	const { protocol, hostname } = new URL(href);
	if (protocol !== 'https:') throw new ToolError('Logo: use an address starting with https://. Many email apps block others.');
	if (/^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.)/.test(hostname) || /\.(?:local|internal|lan|test|localhost)$/.test(hostname))
		throw new ToolError('Logo: this address only works on your own network. Use one that anyone can open.');
	return href;
}

interface Checked extends Omit<SignatureDetails, 'links'> {
	links: SignatureLink[];
	websiteText: string;
	tel: string;
}

function check(d: SignatureDetails): Checked {
	const fields: [UiMessage, string, number][] = [
		[uiLabel('Name'), d.name, TEXT_LIMIT], [uiLabel('Job title'), d.role, TEXT_LIMIT], [uiLabel('Company'), d.company, TEXT_LIMIT],
		[uiLabel('Phone'), d.phone, TEXT_LIMIT], [uiLabel('Email'), d.email, TEXT_LIMIT], [uiLabel('Website'), d.website, 500],
		[uiLabel('Address'), d.address, LONG_LIMIT], [uiLabel('Closing note'), d.note, LONG_LIMIT], [uiLabel('Logo'), d.logo, 1000]
	];
	for (const [label, value, max] of fields)
		if (value.length > max) throw new ToolError(phrase('{label}: use up to {max} characters.', { label: phrase(label), max }));
	if (!d.name.trim()) throw new ToolError('Enter your name first.');
	const email = d.email.trim();
	if (email && !/^[^\s@<>"'(),;:\\[\]]+@[^\s@<>"'(),;:\\[\]]+\.[^\s@<>"'(),;:\\[\]]+$/.test(email)) throw new ToolError('Email: check this address. It should look like name@example.com.');
	if (d.links.length > MAX_LINKS) throw new ToolError(phrase('Limit reached: {max} lines.', { max: MAX_LINKS }));
	const links = d.links.filter((l) => l.label.trim() || l.url.trim()).map((l, i) => {
		const label = phrase('Link {index}', { index: i + 1 });
		if (!l.label.trim() || l.label.length > 60) throw new ToolError(phrase('{label}: enter a name of up to 60 characters.', { label }));
		return { label: l.label.trim(), url: webAddress(l.url, label) };
	});
	if (!/^#[0-9a-f]{6}$/i.test(d.accent)) throw new ToolError('Main colour: use a six-digit code, like #0b57d0.');
	if (!Number.isInteger(d.logoWidth) || d.logoWidth < 16 || d.logoWidth > 400) throw new ToolError('Logo width: use 16 to 400 pixels.');
	if (!Object.hasOwn(SIGNATURE_FONTS, d.font)) throw new ToolError('Choose an option from the list.');
	return {
		...d,
		name: d.name.trim(), role: d.role.trim(), company: d.company.trim(), phone: d.phone.trim(), email,
		website: d.website.trim() ? webAddress(d.website, uiLabel('Website')) : '',
		websiteText: d.website.trim().replace(/^https?:\/\//i, '').replace(/\/$/, ''),
		logo: d.logo.trim() ? logoAddress(d.logo) : '',
		tel: dialled(d.phone),
		links
	};
}

export interface Signature {
	html: string;
	/** The same with the logo as an empty box, so showing it never contacts the logo's site. */
	preview: SignaturePart;
	text: string;
	/** Whether the accent is readable on white (4.5:1). */
	readable: boolean;
}

/** Hebrew, Arabic and related scripts. */
const RIGHT_TO_LEFT = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;

export function makeSignature(details: SignatureDetails): Signature {
	const d = check(details);
	const font = SIGNATURE_FONTS[d.font];
	// The name decides, whatever the direction of the page or of the email around it.
	const rtl = RIGHT_TO_LEFT.test(d.name);
	const [near, far] = rtl ? ['right', 'left'] : ['left', 'right'];
	const table = (...rows: SignaturePart[]) => part('table', { role: 'presentation', dir: rtl ? 'rtl' : 'ltr', cellpadding: '0', cellspacing: '0', border: '0', style: 'border-collapse:collapse;' }, ...rows);
	const row = (inside: SignaturePart[], { size = 13, line = 19, colour = '#333333', more = '' } = {}) =>
		part('tr', {}, part('td', { style: `font-family:${font};font-size:${size}px;line-height:${line}px;color:${colour};${more}` }, ...inside));
	// A new tab suits websites. For mail and phone links it can leave an empty one behind.
	const anchor = (href: string, label: string) =>
		part('a', { href, ...(/^http/.test(href) ? { target: '_blank' } : {}), style: `color:${d.accent};text-decoration:none;` }, label);
	/** Numbers and addresses read left to right in every language. */
	const code = (inside: SignaturePart) => (rtl ? part('span', { dir: 'ltr' }, inside) : inside);
	const broken = (text: string) => between(lines(text), part('br', {}));

	const rows = [row([d.name], { size: 16, line: 22, colour: d.accent, more: 'font-weight:bold;' })];
	const job = [d.role, d.company].filter(Boolean);
	if (job.length) rows.push(row([job.join(' \u00b7 ')], { more: 'padding-bottom:6px;' }));
	const contact: SignaturePart[] = [];
	if (d.phone) contact.push(code(d.tel ? anchor(`tel:${d.tel}`, d.phone) : d.phone));
	if (d.email) contact.push(code(anchor(`mailto:${d.email.replace(/[%?&#]/g, encodeURIComponent)}`, d.email)));
	if (contact.length) rows.push(row(between(contact, ` ${GAP} `)));
	if (d.website) rows.push(row([code(anchor(d.website, d.websiteText))]));
	if (d.address.trim()) rows.push(row(broken(d.address)));
	if (d.links.length) rows.push(row(between(d.links.map((l) => anchor(l.url, l.label)), ` ${GAP} `), { more: 'padding-top:6px;' }));
	if (d.note.trim()) rows.push(row(broken(d.note), { size: 11, line: 15, colour: '#666666', more: 'padding-top:10px;' }));
	const body = table(...rows);

	const alt = d.company || d.name;
	const image = part('img', { src: d.logo, alt, width: String(d.logoWidth), border: '0', style: `display:block;width:${d.logoWidth}px;height:auto;border:0;` });
	const box = part('div', { style: `box-sizing:border-box;width:${d.logoWidth}px;height:${Math.round(d.logoWidth / 2)}px;border:1px dashed #767676;font:11px/1.2 ${font};color:#555555;text-align:center;overflow:hidden;padding-top:${Math.max(0, Math.round(d.logoWidth / 4) - 8)}px;` }, alt);
	const whole = (logo: SignaturePart) => {
		if (!d.logo) return body;
		if (d.layout === 'stacked') return table(part('tr', {}, part('td', { style: 'padding-bottom:10px;' }, logo)), part('tr', {}, part('td', {}, body)));
		return table(part('tr', {},
			part('td', { valign: 'top', style: `padding-${far}:16px;` }, logo),
			part('td', { valign: 'top', style: `padding-${near}:16px;border-${near}:2px solid ${d.accent};` }, body)));
	};

	const plain = [
		d.name,
		[d.role, d.company].filter(Boolean).join(', '),
		d.phone,
		d.email,
		d.websiteText,
		...lines(d.address),
		...d.links.map((l) => `${l.label}: ${l.url}`),
		...(d.note.trim() ? ['', ...lines(d.note)] : [])
	];
	const accent = parseColor(d.accent)!;
	return {
		html: toHtml(whole(image)),
		preview: whole(box),
		text: plain.filter((line, i) => line || i >= plain.length - lines(d.note).length - 1).join('\n').trim(),
		readable: contrastRatio(accent, parseColor('#ffffff')!) >= 4.5
	};
}
