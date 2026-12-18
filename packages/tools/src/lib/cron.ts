/** Cron expressions: parse (5, 6 or 7 fields, Quartz extras), explain in plain English, list next runs. */
import { english, phrase, MessageError, uiLabel, type Translator, type UiMessage } from '@tiffin/core';
import { MONTHS, WEEKDAYS } from './dates';

import { wallTime, wallToInstant } from './datetime';

export class CronError extends MessageError {
	constructor(
		message: UiMessage,
		readonly field?: string
	) {
		super(message);
		this.name = 'CronError';
	}
}

interface FieldSpec {
	name: string;
	min: number;
	max: number;
	names?: string[];
}

const SECOND: FieldSpec = { name: 'second', min: 0, max: 59 };
const MINUTE: FieldSpec = { name: 'minute', min: 0, max: 59 };
const HOUR: FieldSpec = { name: 'hour', min: 0, max: 23 };
const DOM: FieldSpec = { name: 'day-of-month', min: 1, max: 31 };
const MONTH: FieldSpec = { name: 'month', min: 1, max: 12, names: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] };
const DOW: FieldSpec = { name: 'day-of-week', min: 0, max: 7, names: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] };
const YEAR: FieldSpec = { name: 'year', min: 1970, max: 2199 };

export interface Field {
	/** Raw text of the field. */
	text: string;
	values: number[];
	/** `*` or `?` — no restriction. */
	any: boolean;
}

export interface Cron {
	source: string;
	macro?: string;
	reboot?: boolean;
	hasSeconds: boolean;
	second: Field;
	minute: Field;
	hour: Field;
	dom: Field & { last: boolean; lastOffset: number; lastWeekday: boolean; nearest: number[] };
	month: Field;
	dow: Field & { nth: [number, number][]; last: number[] };
	year: Field | null;
}

export const MACROS: Record<string, string> = {
	'@yearly': '0 0 1 1 *',
	'@annually': '0 0 1 1 *',
	'@monthly': '0 0 1 * *',
	'@weekly': '0 0 * * 0',
	'@daily': '0 0 * * *',
	'@midnight': '0 0 * * *',
	'@hourly': '0 * * * *'
};

function value(token: string, spec: FieldSpec): number {
	const up = token.toUpperCase();
	if (spec.names) {
		const i = spec.names.indexOf(up);
		if (i >= 0) return spec === MONTH ? i + 1 : i;
	}
	if (!/^\d+$/.test(token)) {
		throw new CronError(
			phrase("“{token}” isn't a valid {name}{value}.", {
				token,
				name: phrase(spec.name),
				value: spec.names
					? phrase(' (use {min}–{max} or {value}–{value2})', {
							min: spec.min,
							max: spec.max,
							value: spec.names[0],
							value2: spec.names[spec.names.length - 1]
						})
					: phrase(' (use {min}–{max})', { min: spec.min, max: spec.max })
			}),
			spec.name
		);
	}
	const n = parseInt(token, 10);
	if (n < spec.min || n > spec.max) throw new CronError(
		phrase('{value} {count} is out of range — use {min}–{max}.', {
			value: phrase(cap(spec.name)),
			count: n,
			min: spec.min,
			max: spec.max
		}),
		spec.name
	);
	return n;
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function parseField(text: string, spec: FieldSpec): Field {
	if (!text) throw new CronError(phrase('The {name} field is empty.', { name: phrase(spec.name) }), spec.name);
	const out = new Set<number>();
	let any = false;
	for (const part of text.split(',')) {
		if (!part) throw new CronError(
			phrase('The {name} field has an empty item (check the commas).', { name: phrase(spec.name) }),
			spec.name
		);
		const [range, stepText, extra] = part.split('/');
		if (extra !== undefined) throw new CronError(phrase('“{part}” has more than one “/”.', { part }), spec.name);
		let step = 1;
		if (stepText !== undefined) {
			if (!/^\d+$/.test(stepText) || parseInt(stepText, 10) < 1) throw new CronError(
				phrase('The step in “{part}” must be a whole number of at least 1.', { part }),
				spec.name
			);
			step = parseInt(stepText, 10);
		}
		let lo: number;
		let hi: number;
		if (range === '*' || range === '?') {
			lo = spec.min;
			hi = spec === DOW ? 6 : spec.max;
			if (step === 1 && text.split(',').length === 1) any = true;
		} else if (range!.includes('-')) {
			const [a, b, more] = range!.split('-');
			if (more !== undefined || !a || !b) throw new CronError(
				phrase("“{part}” isn't a valid range (use start-end, like 1-5).", { part }),
				spec.name
			);
			lo = value(a, spec);
			hi = value(b, spec);
		} else {
			lo = value(range!, spec);
			hi = stepText !== undefined ? (spec === DOW ? 6 : spec.max) : lo;
		}
		if (hi >= lo) for (let v = lo; v <= hi; v += step) out.add(v);
		else {
			// Wrap-around ranges such as FRI-MON or 22-2.
			const top = spec === DOW ? 6 : spec.max;
			let v = lo;
			const seq: number[] = [];
			for (; v <= top; v++) seq.push(v);
			for (v = spec.min; v <= hi; v++) seq.push(v);
			seq.forEach((x, i) => i % step === 0 && out.add(x));
		}
	}
	let values = [...out].sort((a, b) => a - b);
	if (spec === DOW) values = [...new Set(values.map((v) => v % 7))].sort((a, b) => a - b);
	return { text, values, any };
}

function parseDom(text: string): Cron['dom'] {
	const extra = { last: false, lastOffset: 0, lastWeekday: false, nearest: [] as number[] };
	const plain: string[] = [];
	for (const part of text.toUpperCase().split(',')) {
		let m: RegExpExecArray | null;
		if (part === 'L') extra.last = true;
		else if (part === 'LW') extra.lastWeekday = true;
		else if ((m = /^L-(\d+)$/.exec(part))) {
			extra.last = true;
			extra.lastOffset = Math.min(30, parseInt(m[1]!, 10));
		} else if ((m = /^(\d+)W$/.exec(part))) extra.nearest.push(value(m[1]!, DOM));
		else plain.push(part);
	}
	if (!plain.length) return { text, values: [], any: false, ...extra };
	const f = parseField(plain.join(','), DOM);
	return { ...f, text, any: f.any && !extra.last && !extra.lastWeekday && !extra.nearest.length, ...extra };
}

function parseDow(text: string): Cron['dow'] {
	const nth: [number, number][] = [];
	const last: number[] = [];
	const plain: string[] = [];
	for (const part of text.toUpperCase().split(',')) {
		let m: RegExpExecArray | null;
		if ((m = /^(\w+)#(\d)$/.exec(part))) {
			const k = parseInt(m[2]!, 10);
			if (k < 1 || k > 5) throw new CronError(phrase('“{part}”: the week number after # must be 1–5.', { part }), DOW.name);
			nth.push([value(m[1]!, DOW) % 7, k]);
		} else if ((m = /^(\w+)L$/.exec(part)) && part !== 'L') last.push(value(m[1]!, DOW) % 7);
		else if (part === 'L') last.push(6);
		else plain.push(part);
	}
	if (!plain.length) return { text, values: [], any: false, nth, last };
	const f = parseField(plain.join(','), DOW);
	return { ...f, text, any: f.any && !nth.length && !last.length, nth, last };
}

/** Parse a cron expression. Six fields mean seconds first (Quartz, Spring, node-cron); seven add a year. */
export function parseCron(input: string): Cron {
	const source = input.trim().replace(/\s+/g, ' ');
	if (!source) throw new CronError('Type a cron expression, e.g. “*/15 * * * *”.');
	const lower = source.toLowerCase();
	if (lower === '@reboot') {
		const any = parseField('*', MINUTE);
		return { source, macro: '@reboot', reboot: true, hasSeconds: false, second: { text: '0', values: [0], any: false }, minute: any, hour: parseField('*', HOUR), dom: parseDom('*'), month: parseField('*', MONTH), dow: parseDow('*'), year: null };
	}
	let text = source;
	let macro: string | undefined;
	if (lower.startsWith('@')) {
		const m = MACROS[lower];
		if (!m) throw new CronError(phrase('Unknown shortcut “{source}”. Try @hourly, @daily, @weekly, @monthly or @yearly.', { source }));
		macro = lower;
		text = m;
	}
	const parts = text.split(' ');
	if (parts.length < 5 || parts.length > 7) {
		throw new CronError(
			phrase('Expected 5 fields (minute hour day month weekday){value} — got {count}.', {
				value: parts.length > 4 ? phrase(', 6 with seconds or 7 with a year') : '',
				count: parts.length
			})
		);
	}
	const hasSeconds = parts.length >= 6;
	const [s, mi, h, dom, mo, dow, y] = hasSeconds ? parts : ['0', ...parts];
	return {
		source,
		macro,
		hasSeconds,
		second: parseField(s!, SECOND),
		minute: parseField(mi!, MINUTE),
		hour: parseField(h!, HOUR),
		dom: parseDom(dom!),
		month: parseField(mo!, MONTH),
		dow: parseDow(dow!),
		year: y ? parseField(y, YEAR) : null
	};
}

// Schedule descriptions
const ORD = ['', uiLabel('first'), uiLabel('second'), uiLabel('third'), uiLabel('fourth'), uiLabel('fifth')];

const list = (items: string[], tr: Translator) => items.length <= 1 ? items.join('') :
	tr('{items} and {last}', { items: items.slice(0, -1).join(', '), last: items.at(-1) });
const ordinal = (n: number) => {
	const s = ['th', 'st', 'nd', 'rd'];
	const v = n % 100;
	return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
};
const two = (n: number) => String(n).padStart(2, '0');

/** Describe consecutive runs compactly: [1,2,3,5] → "1–3 and 5" style groups. */
function runs(values: number[]): [number, number][] {
	const out: [number, number][] = [];
	for (const v of values) {
		const last = out[out.length - 1];
		if (last && v === last[1] + 1) last[1] = v;
		else out.push([v, v]);
	}
	return out;
}

/** A field written as "*\/n" or "a-b/n" or "a/n": return the step and range. */
function stepOf(f: Field, spec: FieldSpec): { step: number; from: number; to: number } | null {
	const m = /^(\*|\?|(\d+)(?:-(\d+))?)\/(\d+)$/.exec(f.text);
	if (!m) return null;
	return { step: parseInt(m[4]!, 10), from: m[2] ? parseInt(m[2], 10) : spec.min, to: m[3] ? parseInt(m[3], 10) : spec === DOW ? 6 : spec.max };
}

function timeOfDay(h: number, m: number, s: number | null) {
	return `${two(h)}:${two(m)}${s !== null ? `:${two(s)}` : ''}`;
}

function describeTime(c: Cron, tr: Translator): string {
	const sec = c.hasSeconds ? c.second : null;
	const { minute: mi, hour: h } = c;
	const single = (f: Field) => !f.any && f.values.length === 1;
	const secPart = () => {
		if (!sec || (single(sec) && sec.values[0] === 0)) return '';
		if (sec.any) return tr('every second');
		const st = stepOf(sec, SECOND);
		if (st && st.from === 0 && st.to === 59) return tr('every {step} seconds', { step: st.step });
		return tr('at second {seconds}', { seconds: list(sec.values.map(String), tr) });
	};
	// Fixed time(s) of day.
	if (single(mi) && !h.any && h.values.length <= 6 && (!sec || single(sec))) {
		const s = sec ? sec.values[0]! : null;
		return tr('At {times}', {
			times: list(
				h.values.map((hh) => timeOfDay(hh, mi.values[0]!, s)),
				tr
			)
		});
	}
	const minuteText = (() => {
		if (mi.any) return tr('every minute');
		const st = stepOf(mi, MINUTE);
		if (st && st.from === 0 && st.to === 59) return tr('every {step} minutes', { step: st.step });
		if (st) return tr('every {step} minutes from minute {from} to {to}', st);
		if (single(mi)) return tr('at minute {minute}', { minute: mi.values[0] });
		return tr('at minutes {minutes}', {
			minutes: list(
				runs(mi.values).map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)),
				tr
			)
		});
	})();
	let past = false;
	const hourText = (() => {
		if (h.any) {
			past = true;
			return mi.any || stepOf(mi, MINUTE) ? '' : tr('past every hour');
		}
		const st = stepOf(h, HOUR);
		if (st && st.from === 0 && st.to === 23) {
			past = true;
			return tr('past every {step} hour', { step: tr === english ? ordinal(st.step) : st.step });
		}
		const r = runs(h.values);
		if (r.length === 1 && r[0]![0] !== r[0]![1]) return tr('between {from}:00 and {to}:59', { from: two(r[0]![0]), to: two(r[0]![1]) });
		if (single(h)) return tr('during the {hour}:00 hour', { hour: two(h.values[0]!) });
		return tr('during hours {hours}', {
			hours: list(
				h.values.map((x) => `${two(x)}:00`),
				tr
			)
		});
	})();
	const s = secPart();
	const main = s && mi.any ? s : [s, minuteText].filter(Boolean).join(', ');
	if (!hourText) return cap(main);
	return cap(past ? `${main} ${hourText}` : `${main}, ${hourText}`);
}

function describeDays(c: Cron, tr: Translator): string {
	const { dom, dow } = c;
	const domParts: string[] = [];
	if (!dom.any) {
		if (dom.values.length) {
			const st = stepOf(dom, DOM);
			if (st && st.step > 1) domParts.push(tr('every {step} day of the month', { step: tr === english ? ordinal(st.step) : st.step }) + (st.from > 1 ? ` ${tr('starting on day {from}', { from: st.from })}` : ''));
			else {
				const r = runs(dom.values);
				const items = r.map(([a, b]) => (a === b ? String(a) : tr('{from} through {to}', { from: a, to: b })));
				domParts.push(tr(dom.values.length > 1 ? 'on days {days} of the month' : 'on day {days} of the month', {
					days: list(items, tr)
				}));
			}
		}
		if (dom.last) domParts.push(dom.lastOffset ? tr(
			dom.lastOffset > 1
				? '{count} days before the last day of the month'
				: '{count} day before the last day of the month',
			{ count: dom.lastOffset }
		) : tr('on the last day of the month'));
		if (dom.lastWeekday) domParts.push(tr('on the last weekday of the month'));
		for (const n of dom.nearest) domParts.push(tr('on the weekday nearest day {day} of the month', { day: n }));
	}
	const dowParts: string[] = [];
	if (!dow.any) {
		if (dow.values.length) {
			const r = runs(dow.values);
			if (r.length === 1 && r[0]![1] - r[0]![0] >= 2) dowParts.push(tr('{from} through {to}', { from: tr(WEEKDAYS[r[0]![0]]!), to: tr(WEEKDAYS[r[0]![1]]!) }));
			else dowParts.push(tr('on {days}', {
				days: list(
					dow.values.map((d) => tr(WEEKDAYS[d]!)),
					tr
				)
			}));
		}
		for (const [d, k] of dow.nth) dowParts.push(tr('on the {ordinal} {weekday} of the month', {
			ordinal: tr(ORD[k]!),
			weekday: tr(WEEKDAYS[d]!)
		}));
		for (const d of dow.last) dowParts.push(tr('on the last {weekday} of the month', { weekday: tr(WEEKDAYS[d]!) }));
	}
	const a = list(domParts, tr);
	const b = list(dowParts, tr);
	if (a && b) return tr('{days}, or {weekdays}', { days: a, weekdays: b });
	return a || b;
}

function describeMonths(c: Cron, tr: Translator): string {
	const m = c.month;
	if (m.any) return '';
	const st = stepOf(m, MONTH);
	if (st && st.step > 1) return tr('every {step} months', { step: st.step }) + (st.from > 1 ? ` ${tr('starting in {month}', { month: tr(MONTHS[st.from - 1]!) })}` : '');
	const r = runs(m.values);
	if (r.length === 1 && r[0]![1] - r[0]![0] >= 2) return tr('from {from} through {to}', {
		from: tr(MONTHS[r[0]![0] - 1]!),
		to: tr(MONTHS[r[0]![1] - 1]!)
	});
	return tr('in {months}', {
		months: list(
			m.values.map((v) => tr(MONTHS[v - 1]!)),
			tr
		)
	});
}

export function describeCron(c: Cron, tr: Translator = english): string {
	if (c.reboot) return tr('Once, when the system starts up');
	const parts = [describeTime(c, tr), describeDays(c, tr), describeMonths(c, tr)];
	if (c.year && !c.year.any) parts.push(tr('in {years}', {
		years: list(
			runs(c.year.values).map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)),
			tr
		)
	}));
	return parts.filter(Boolean).join(', ');
}

// ── Next runs ─────────────────────────────────────────────────────

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function nearestWeekday(y: number, m: number, day: number): number {
	const last = daysIn(y, m);
	const d = Math.min(day, last);
	const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	if (wd === 6) return d === 1 ? 3 : d - 1;
	if (wd === 0) return d === last ? d - 2 : d + 1;
	return d;
}

function dayMatches(c: Cron, y: number, m: number, d: number): boolean {
	const { dom, dow } = c;
	const last = daysIn(y, m);
	const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	const domOk =
		dom.values.includes(d) ||
		(dom.last && d === last - dom.lastOffset) ||
		(dom.lastWeekday && d === nearestWeekday(y, m, last)) ||
		dom.nearest.some((n) => nearestWeekday(y, m, n) === d && n <= last);
	const dowOk = dow.values.includes(wd) || dow.nth.some(([x, k]) => x === wd && Math.ceil(d / 7) === k) || dow.last.some((x) => x === wd && d + 7 > last);
	if (dom.any && dow.any) return true;
	if (dom.any) return dowOk;
	if (dow.any) return domOk;
	// Both restricted: classic cron runs when EITHER matches.
	return domOk || dowOk;
}

/**
 * The next `count` run times after `from`, evaluated on the wall clock of `zone`.
 * Times skipped by a daylight-saving jump are left out; repeated times run once.
 */
export function nextRuns(c: Cron, from: Date, count: number, zone: string): Date[] {
	if (c.reboot) return [];
	const out: Date[] = [];
	const stepMs = c.hasSeconds ? 1000 : 60_000;
	const start = from.getTime();
	const w = wallTime(start, zone);
	let t = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, c.hasSeconds ? w.second : 0) + stepMs;
	const horizon = t + 10 * 366 * 86_400_000;
	const has = (f: Field, v: number) => f.any || f.values.includes(v);
	let guard = 0;
	while (out.length < count && t < horizon && guard++ < 500_000) {
		const d = new Date(t);
		const Y = d.getUTCFullYear();
		const Mo = d.getUTCMonth() + 1;
		const D = d.getUTCDate();
		const H = d.getUTCHours();
		const Mi = d.getUTCMinutes();
		const S = d.getUTCSeconds();
		if (c.year && !has(c.year, Y)) {
			const next = c.year.values.find((v) => v > Y);
			if (next === undefined) break;
			t = Date.UTC(next, 0, 1);
			continue;
		}
		if (!has(c.month, Mo)) {
			t = Date.UTC(Y, Mo, 1);
			continue;
		}
		if (!dayMatches(c, Y, Mo, D)) {
			t = Date.UTC(Y, Mo - 1, D + 1);
			continue;
		}
		if (!has(c.hour, H)) {
			t = Date.UTC(Y, Mo - 1, D, H + 1);
			continue;
		}
		if (!has(c.minute, Mi)) {
			t = Date.UTC(Y, Mo - 1, D, H, Mi + 1);
			continue;
		}
		if (c.hasSeconds && !has(c.second, S)) {
			t += 1000;
			continue;
		}
		const at = wallToInstant(t, zone);
		if (!at.gap && at.ms > start && (!out.length || at.ms > out[out.length - 1]!.getTime())) out.push(new Date(at.ms));
		t += stepMs;
	}
	return out;
}

export const PRESETS: { label: string; expr: string }[] = [
	{ label: 'Every minute', expr: '* * * * *' },
	{ label: 'Every 5 minutes', expr: '*/5 * * * *' },
	{ label: 'Every 15 minutes', expr: '*/15 * * * *' },
	{ label: 'Every hour', expr: '0 * * * *' },
	{ label: 'Every day at midnight', expr: '0 0 * * *' },
	{ label: 'Weekdays at 09:00', expr: '0 9 * * 1-5' },
	{ label: 'Every Monday at 09:30', expr: '30 9 * * MON' },
	{ label: 'Twice a day (09:00, 18:00)', expr: '0 9,18 * * *' },
	{ label: 'First day of the month', expr: '0 0 1 * *' },
	{ label: 'Last day of the month', expr: '0 18 L * *' },
	{ label: 'Every quarter', expr: '0 0 1 */3 *' },
	{ label: 'Every 30 seconds', expr: '*/30 * * * * *' }
];
