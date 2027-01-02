/** What spam filters wrote into a mail. Each has its own way, and the larger the number, the more it looks like spam. */
import { uiLabel } from '@tiffin/core';
import { first as whole, type Header } from './headers';

export interface Score {
	/** The filter. */
	name: string;
	score: string;
	/** From here on it's spam, or the highest there is. */
	limit: string;
	/** Undefined when the line doesn't tell. */
	spam?: boolean;
	text: string;
	/** What the filter looked at, as it's written there. */
	details: string;
}

const SPAM = uiLabel('Spam');
const NOT_SPAM = uiLabel('Not spam');
/** Microsoft's short names for what a mail is (CAT). */
const KINDS: Record<string, string> = {
	BULK: uiLabel('Mass mail'), PHSH: uiLabel('Phishing'), HPHSH: uiLabel('Phishing'), HPHISH: uiLabel('Phishing'), MALW: uiLabel('Harmful file'), AMP: uiLabel('Harmful file'), SAP: uiLabel('Harmful file'), FTBP: uiLabel('Harmful file'),
	SPOOF: uiLabel('Fake sender'), DIMP: uiLabel('Fake sender'), UIMP: uiLabel('Fake sender'), GIMP: uiLabel('Fake sender'), BIMP: uiLabel('Fake sender'), INTOS: uiLabel('Phishing'), SPM: SPAM, HSPM: SPAM, OSPM: SPAM
};

/** No filter writes more than this. */
const LONGEST = 5000;
const first = (headers: readonly Header[], name: string) => whole(headers, name).slice(0, LONGEST);

export function scoresIn(headers: readonly Header[]): Score[] {
	const out: Score[] = [];
	const report = first(headers, 'x-forefront-antispam-report');
	const facts = Object.fromEntries(Array.from(report.matchAll(/([A-Z]+):([^;]*)/g), ([, name, value]) => [name!, value!]));
	const level = facts.SCL || first(headers, 'x-ms-exchange-organization-scl');
	if (report || level) {
		const kind = KINDS[(facts.CAT ?? '').toUpperCase()];
		const spam = Number(level) >= 5 || /^(?:SPM|SKB|SKS|BLK)$/.test(facts.SFV ?? '') || (kind !== undefined && facts.CAT !== 'BULK');
		out.push({ name: 'Microsoft 365', score: level ?? '', limit: '9', spam, text: kind ?? (level === '-1' ? uiLabel('Not checked, because somebody allowed the sender') : spam ? SPAM : NOT_SPAM), details: ['CIP', 'CTRY', 'SFV', 'CAT'].filter((name) => facts[name]).map((name) => `${name}:${facts[name]}`).join(' ') });
	}
	const bulk = /\bBCL:(\d)/.exec(first(headers, 'x-microsoft-antispam'))?.[1];
	if (bulk && Number(bulk) >= 4) out.push({ name: 'Microsoft 365', score: bulk, limit: '9', text: KINDS.BULK!, details: `BCL:${bulk}` });

	// SpamAssassin: Yes, score=7.1 required=5.0 tests=[…]
	const status = first(headers, 'x-spam-status');
	if (/^(?:yes|no)\b/i.test(status)) {
		const number = (name: string) => new RegExp(`\\b${name}=(-?[\\d.]+)`, 'i').exec(status)?.[1] ?? '';
		const spam = /^yes/i.test(status);
		out.push({ name: 'SpamAssassin', score: number('score') || number('hits'), limit: number('required'), spam, text: spam ? SPAM : NOT_SPAM, details: /\btests=\[?([^\]\s][^\]]*?)\]?(?=\s+(?:autolearn|version|shortcircuit)\b|$)/i.exec(status)?.[1]?.slice(0, 2000) ?? '' });
	} else {
		const score = /^-?[\d.]+/.exec(first(headers, 'x-spam-score'))?.[0];
		const flag = first(headers, 'x-spam-flag') || status;
		if (score || /^(?:yes|no)\b/i.test(flag)) out.push({ name: 'X-Spam', score: score ?? '', limit: '', spam: flag ? /^yes/i.test(flag) : undefined, text: flag ? (/^yes/i.test(flag) ? SPAM : NOT_SPAM) : '', details: '' });
	}
	// Rspamd: default: False [1.20 / 15.00]; NAME(0.10)[…]; …
	const rspamd = first(headers, 'x-spamd-result');
	const [, flag, score, limit] = /(True|False)[^[]*\[\s*(-?[\d.]+)\s*\/\s*(-?[\d.]+)\s*\]/i.exec(rspamd) ?? [];
	if (score) out.push({ name: 'Rspamd', score, limit: limit!, spam: /true/i.test(flag!), text: /true/i.test(flag!) ? SPAM : NOT_SPAM, details: Array.from(rspamd.matchAll(/\b([A-Z][A-Z\d_]{2,})\((-?[\d.]+)\)/g), ([, name, own]) => `${name}=${own}`).join(', ').slice(0, 2000) });

	const proofpoint = first(headers, 'x-proofpoint-spam-details');
	const own = /\bspamscore=(\d+)/.exec(proofpoint)?.[1];
	if (own) {
		const spam = /\bclassifier=(?:spam|phish|malware)/i.test(proofpoint) || Number(own) >= 50;
		out.push({ name: 'Proofpoint', score: own, limit: '100', spam, text: spam ? SPAM : NOT_SPAM, details: Array.from(proofpoint.matchAll(/\b(\w+score|classifier|policy)=(\w+)/g), ([found]) => found).join(' ') });
	}

	// Others, as they are. Some are encoded, and only their makers can read them.
	const known = /^(?:x-forefront-antispam-report|x-ms-exchange-organization-scl|x-microsoft-antispam|x-spam-(?:status|score|flag|level|checker-version|report|bar)|x-spamd-(?:result|bar)|x-rspamd-\w+|x-proofpoint-.*)$/i;
	for (const { name, value: long } of headers) {
		const value = long.slice(0, LONGEST);
		if (/^x-.*(?:spam|phish|virus|scanned|threat|junk)/i.test(name) && !known.test(name) && !/^x-(?:ms|microsoft|forefront)/i.test(name) && value && !/[\w+/]{60}|^[\w+/=\s]{80,}$/.test(value) && out.length < 20) out.push({ name, score: '', limit: '', text: '', details: value.slice(0, 500) });
	}
	return out;
}
