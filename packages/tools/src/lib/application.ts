import { english, extOf, type Translator } from '@tiffin/core';
import { checkKB, type Verdict } from './byte-limits';

export const roles = ['photo', 'signature', 'pdf'] as const;
export type Role = (typeof roles)[number];
export const roleNames = { photo: 'Photo', signature: 'Handwritten signature', pdf: 'Supporting PDF' };
export const presets = { custom: 'Custom requirements', 'gate-2027': 'GATE 2027', 'ssc-chsl-2026': 'SSC CHSL 2026' };
export type Preset = keyof typeof presets;
export const formats = { image: 'JPEG, PNG or WebP', jpeg: 'JPEG', png: 'PNG', webp: 'WebP', pdf: 'PDF', live: 'Live photo in the official form' };
export type ImageType = 'jpeg' | 'png' | 'webp';

const size = { min: 'minKB', max: 'maxKB', label: 'Size', unit: 'KB', cap: 50000 } as const;
const imageLimits = [
	size,
	{ min: 'minWidth', max: 'maxWidth', label: 'Width', unit: 'px', cap: 20000 },
	{ min: 'minHeight', max: 'maxHeight', label: 'Height', unit: 'px', cap: 20000 },
	{ min: 'minRatio', max: 'maxRatio', label: 'Width / height', unit: '', cap: 100 }
] as const;
const pdfLimits = [size, { min: 'minPages', max: 'maxPages', label: 'Pages', unit: '', cap: 1000 }] as const;
type Limit = (typeof imageLimits)[number] | (typeof pdfLimits)[number];
export type Rule = { format: keyof typeof formats } & Partial<Record<Limit['min' | 'max'], number>>;
export type Rules = Partial<Record<Role, Rule>>;
export interface Checklist {
	preset: Preset;
	rules: Rules;
}

// Reviewed 16 December 2026. These examples are tied to a notice, not future application cycles.
export const sources = {
	gate: 'https://gate2027.iitm.ac.in/photograph_and_signature',
	documents: 'https://gate2027.iitm.ac.in/guideline/',
	ssc: 'https://ssc.gov.in/api/attachment/downloaded?fileName=Notice_of_adv_chsl_2026.pdf&location=NoticeBoards'
};
const gateNames = ['CATEGORY.pdf', 'PWD_CERT.pdf', 'UDID_CERT.pdf'];

export function checklist(preset: Preset): Checklist {
	switch (preset) {
		case 'gate-2027':
			return {
				preset,
				rules: {
					photo: { format: 'jpeg', minKB: 5, maxKB: 600, minWidth: 200, maxWidth: 530, minHeight: 260, maxHeight: 690, minRatio: 0.66, maxRatio: 0.89 },
					signature: { format: 'jpeg', minKB: 3, maxKB: 300, minWidth: 250, maxWidth: 580, minHeight: 80, maxHeight: 180, minRatio: 2.75, maxRatio: 3.75 },
					pdf: { format: 'pdf', minKB: 10, maxKB: 600 }
				}
			};
		case 'ssc-chsl-2026':
			return { preset, rules: { photo: { format: 'live' }, signature: { format: 'jpeg', minKB: 10, maxKB: 20 } } };
		case 'custom':
			return { preset, rules: { photo: { format: 'image' }, signature: { format: 'image' }, pdf: { format: 'pdf' } } };
	}
}

export function limits(rule: Rule): readonly Limit[] {
	return rule.format === 'live' ? [] : rule.format === 'pdf' ? pdfLimits : imageLimits;
}

export function invalidRule(rule: Rule, tr: Translator = english): string | undefined {
	for (const { min, max, label, cap } of limits(rule)) {
		const low = rule[min];
		const high = rule[max];
		for (const n of [low, high]) {
			if (n === undefined) continue;
			if (min === 'minRatio') {
				if (!(n > 0 && n <= cap && Number(n.toFixed(4)) === n)) return tr('Use a ratio above 0 and up to {cap}, with at most four decimal places.', { cap });
			} else if (!Number.isInteger(n) || n < 1 || n > cap) return tr('{label}: use whole numbers from 1 to {cap}, or leave blank.', { label: tr(label), cap });
		}
		if (low !== undefined && high !== undefined && low > high) return tr('{label}: the minimum cannot be greater than the maximum.', { label: tr(label) });
	}
}

function range(rule: Rule, { min, max, unit }: Limit, tr: Translator): string {
	const lo = rule[min];
	const hi = rule[max];
	if (lo === undefined && hi === undefined) return '';
	const text = lo === hi ? `${lo}` : lo === undefined ? tr('up to {hi}', { hi }) : hi === undefined ? tr('at least {lo}', { lo }) : `${lo}–${hi}`;
	return unit ? `${text} ${unit}` : text;
}

export function ruleSummary(rule: Rule, tr: Translator = english): string {
	const parts = [tr(formats[rule.format])];
	for (const field of limits(rule)) {
		const value = range(rule, field, tr);
		if (value) parts.push(field === size ? value : `${tr(field.label)} ${value}`);
	}
	return parts.join(' · ');
}

export type Reading = { name: string; bytes: number } & (
	| { format: ImageType; width: number; height: number }
	| { format: 'pdf'; pages: number; signed: boolean }
);
export interface Check {
	label: string;
	actual: string;
	required: string;
	verdict: Verdict;
}

/** Compare decoded measurements, never formatted/rounded display values. */
export function report(rule: Rule, reading: Reading, preset: Preset, tr: Translator = english, locale = 'en-US') {
	const { name, bytes, format } = reading;
	const pdf = format === 'pdf';
	const extensions = format === 'jpeg' ? ['jpg', 'jpeg'] : [format];
	const gateDocument = pdf && preset === 'gate-2027';
	const rows: Check[] = [
		{
			label: 'Format', actual: tr(formats[format]), required: tr(formats[rule.format]),
			verdict: rule.format === format || (rule.format === 'image' && !pdf) ? 'pass' : 'fail'
		},
		{
			label: 'Filename', actual: name,
			required: gateDocument ? gateNames.join(' / ') : extensions.map((ext) => `.${ext}`).join(` ${tr('or')} `),
			verdict: (gateDocument ? gateNames.includes(name) : extensions.includes(extOf(name))) ? 'pass' : 'fail'
		},
		{
			label: 'Size', actual: tr('{count} bytes', { count: bytes.toLocaleString(locale) }), required: range(rule, size, tr) || tr('No limit'),
			verdict: checkKB(bytes, rule.minKB, rule.maxKB)
		}
	];
	function measure(field: Limit, value: number) {
		const min = rule[field.min] ?? 0;
		const max = rule[field.max] ?? Infinity;
		rows.push({
			label: field.label, actual: field.unit ? `${value} ${field.unit}` : `${Number(value.toFixed(5))}`,
			required: range(rule, field, tr) || tr('No limit'),
			verdict: value >= min && value <= max ? 'pass' : 'fail'
		});
	}
	if (pdf) {
		rows.push({ label: 'PDF', actual: tr('Opens'), required: tr('Readable'), verdict: 'pass' });
		measure(pdfLimits[1], reading.pages);
	} else {
		measure(imageLimits[1], reading.width);
		measure(imageLimits[2], reading.height);
		measure(imageLimits[3], reading.width / reading.height);
	}
	const result: Verdict = rows.some((r) => r.verdict === 'fail') ? 'fail' : rows.some((r) => r.verdict === 'review') ? 'review' : 'pass';
	return { rows, result };
}

/** A smaller copy has as many pages. And that of a signed PDF isn't signed, so it only makes sense if the original is too large. */
export function canShrink(reading: Reading, rows: Check[]): boolean {
	const passes = (label: string) => rows.every((row) => row.label !== label || row.verdict === 'pass');
	return passes('Pages') && !(reading.format === 'pdf' && reading.signed && passes('Size'));
}

// Only these role codes, formats and ordered numeric fields can cross the share/storage boundary.
// Named references travel by ID alone: an edited checklist can't masquerade as a reference.
const codes = { photo: 'p', signature: 's', pdf: 'd' };
function validFormat(role: Role, format: string): format is Rule['format'] {
	if (role === 'pdf') return format === 'pdf';
	return ['image', 'jpeg', 'png', 'webp'].includes(format) || (role === 'photo' && format === 'live');
}

export function encodeChecklist({ preset, rules }: Checklist): string | null {
	if (preset === 'gate-2027' || preset === 'ssc-chsl-2026') return `1~${preset}`;
	const parts = ['1'];
	for (const role of roles) {
		const rule = rules[role];
		if (!rule) continue;
		if (!validFormat(role, rule.format) || invalidRule(rule)) return null;
		const values = limits(rule).flatMap(({ min, max }) => [rule[min], rule[max]]);
		parts.push([codes[role], rule.format, ...values].join(','));
	}
	return parts.length > 1 ? parts.join('~') : null;
}

export function decodeChecklist(code: string): Checklist | null {
	if (code.length > 200 || !code.startsWith('1~')) return null;
	const body = code.slice(2);
	if (body === 'gate-2027' || body === 'ssc-chsl-2026') return checklist(body);
	const rules: Rules = {};
	for (const part of body.split('~')) {
		const [id, format, ...values] = part.split(',');
		const role = roles.find((r) => codes[r] === id);
		if (!role || rules[role] || !format || !validFormat(role, format)) return null;
		const rule: Rule = { format };
		const fields = limits(rule).flatMap(({ min, max }) => [min, max]);
		if (fields.length !== values.length) return null;
		fields.forEach((key, i) => {
			if (values[i]) rule[key] = Number(values[i]);
		});
		rules[role] = rule;
	}
	const result: Checklist = { preset: 'custom', rules };
	return encodeChecklist(result) === code ? result : null;
}
