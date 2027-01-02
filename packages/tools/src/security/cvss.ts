/**
 * CVSS 3.1 and 4.0: how serious a weakness in software is, as a score from 0 to 10. CVSS is owned by FIRST.Org, Inc. and used by
 * permission (https://www.first.org/cvss). The way to the 4.0 score, with its table of 270 scores and the most serious vectors of
 * each group, is from FIRST's calculator (© 2023 FIRST.Org, Inc., Red Hat, and contributors, BSD-2-Clause).
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';

export type Version = '4.0' | '3.1';
export type Group = 'attack' | 'harm' | 'others' | 'today' | 'needs' | 'changed' | 'more';
export interface Option {
	code: string;
	/** Its name in the standard, which stays in English. */
	name: string;
	text: UiMessage;
	/** Helps to choose, but says nothing about the weakness at hand, so it isn't for a report. */
	example?: UiMessage;
}
export interface Metric {
	id: string;
	name: string;
	group: Group;
	/** The same in plain words. */
	question: UiMessage;
	options: Option[];
}
export type Values = Record<string, string>;

// ── What can be chosen ─────────────────────────────────────────────────────

type Choice = [code: string, name: string, text: UiMessage, example?: UiMessage];
const toOption = ([code, name, text, example]: Choice): Option => ({ code, name, text, ...(example && { example }) });
const metric = (id: string, name: string, group: Group, question: UiMessage, ...options: Choice[]): Metric => ({
	id, name, group, question, options: options.map(toOption)
});
const Q = {
	special: uiLabel('Does it need special conditions?'),
	read: uiLabel('Can the attacker read data?'),
	change: uiLabel('Can the attacker change data?'),
	stop: uiLabel('Can the attacker stop the system?'),
	known: uiLabel('Is an attack known?')
};
const T = {
	same: uiLabel('No. It works the same way every time.'),
	luck: uiLabel('Yes. The attacker needs luck or preparation.'),
	between: uiLabel('Example: getting between two computers.'),
	yes: uiLabel('Yes.'),
	most: uiLabel('Everything, or what matters most.'),
	nothing: uiLabel('Nothing.'),
	running: uiLabel('No. It keeps running.'),
	unknown: uiLabel('Not known, so the worst is assumed.'),
	shown: uiLabel('There’s a demonstration, but nothing ready to use.'),
	never: uiLabel('No. Neither an attack nor a demonstration is known.'),
	open: uiLabel('Not decided.'),
	above: uiLabel('Same as above'),
	hurt: uiLabel('People could be injured.')
};
const reach: Choice[] = [
	['N', 'Network', uiLabel('Anywhere on the internet.'), uiLabel('Example: a weakness in a public website.')],
	['A', 'Adjacent', uiLabel('In the same network or close by.'), uiLabel('Example: on the same Wi-Fi, or over Bluetooth.')],
	['L', 'Local', uiLabel('On the device itself, or somebody there has to open something.'), uiLabel('Example: a harmful document.')],
	['P', 'Physical', uiLabel('In front of the device.'), uiLabel('Example: plugging a USB stick into a locked laptop.')]
];
const account: Choice[] = [
	['N', 'None', uiLabel('No account at all.')],
	['L', 'Low', uiLabel('An ordinary account.'), uiLabel('Example: a customer’s.')],
	['H', 'High', uiLabel('An administrator’s account, or one with similar rights.')]
];
const reading: Choice[] = [
	['H', 'High', T.most, uiLabel('Example: all passwords.')],
	['L', 'Low', uiLabel('Only part of it, or the attacker can’t choose what.')],
	['N', 'None', T.nothing]
];
const changing: Choice[] = [
	['H', 'High', T.most, uiLabel('Example: who may do what.')],
	['L', 'Low', uiLabel('Some of it, without serious harm.')],
	['N', 'None', T.nothing]
];
const stopping: Choice[] = [
	['H', 'High', uiLabel('Completely, or for as long as the attack goes on.')],
	['L', 'Low', uiLabel('It gets slower, or is gone now and then.')],
	['N', 'None', T.running]
];
const importance: Choice[] = [
	['X', 'Not Defined', T.open],
	['H', 'High', uiLabel('Very. Losing it would be a disaster.')],
	['M', 'Medium', uiLabel('As much as elsewhere.')],
	['L', 'Low', uiLabel('Hardly at all.')]
];
const needs = [
	metric('CR', 'Confidentiality Requirement', 'needs', uiLabel('How important is it that data stays secret?'), ...importance),
	metric('IR', 'Integrity Requirement', 'needs', uiLabel('How important is it that data stays correct?'), ...importance),
	metric('AR', 'Availability Requirement', 'needs', uiLabel('How important is it that the system keeps running?'), ...importance)
];
/** The same once more, as it is in somebody's own systems. */
const changed = (metrics: Metric[], extra: Record<string, Choice[]> = {}): Metric[] =>
	metrics.map(({ id, name, question, options }) => ({
		id: `M${id}`, name: `Modified ${name}`, group: 'changed', question,
		options: [{ code: 'X', name: 'Not Defined', text: T.above }, ...(extra[id] ?? []).map(toOption), ...options]
	}));
/** These say more about a weakness, but don't count for the score. */
const more = (id: string, name: string, ...options: [string, string][]) =>
	metric(id, name, 'more', '', ['X', 'Not Defined', ''], ...options.map(([code, name]): Choice => [code, name, '']));

const base4 = [
	metric('AV', 'Attack Vector', 'attack', uiLabel('Where does the attacker have to be?'), ...reach),
	metric('AC', 'Attack Complexity', 'attack', uiLabel('Does the attacker have to get past a protection?'), ['L', 'Low', T.same], ['H', 'High', T.yes, uiLabel('Example: memory protection (ASLR), or a secret that’s different on every system.')]),
	metric('AT', 'Attack Requirements', 'attack', Q.special, ['N', 'None', T.same], ['P', 'Present', T.luck, T.between]),
	metric('PR', 'Privileges Required', 'attack', uiLabel('Does the attacker need an account?'), ...account),
	metric('UI', 'User Interaction', 'attack', uiLabel('Does somebody else have to do something?'), ['N', 'None', uiLabel('No. The attacker needs nobody.')], ['P', 'Passive', uiLabel('Yes, something ordinary.'), uiLabel('Example: visiting a page.')], ['A', 'Active', uiLabel('Yes, something unusual.'), uiLabel('Example: opening a file and ignoring a warning.')]),
	metric('VC', 'Confidentiality', 'harm', Q.read, ...reading),
	metric('VI', 'Integrity', 'harm', Q.change, ...changing),
	metric('VA', 'Availability', 'harm', Q.stop, ...stopping),
	metric('SC', 'Confidentiality', 'others', Q.read, ...reading),
	metric('SI', 'Integrity', 'others', Q.change, ...changing),
	metric('SA', 'Availability', 'others', Q.stop, ...stopping)
];
const base3 = [
	metric('AV', 'Attack Vector', 'attack', uiLabel('Where does the attacker have to be?'), ...reach),
	metric('AC', 'Attack Complexity', 'attack', Q.special, ['L', 'Low', T.same], ['H', 'High', T.luck, T.between]),
	metric('PR', 'Privileges Required', 'attack', uiLabel('Does the attacker need an account?'), ...account),
	metric('UI', 'User Interaction', 'attack', uiLabel('Does somebody else have to do something?'), ['N', 'None', uiLabel('No. The attacker needs nobody.')], ['R', 'Required', T.yes, uiLabel('Example: clicking a link or opening a file.')]),
	metric('S', 'Scope', 'attack', uiLabel('Does the harm reach beyond the weak part?'), ['U', 'Unchanged', uiLabel('No. It stays in the same system.')], ['C', 'Changed', T.yes, uiLabel('Example: from a virtual machine to the computer it runs on.')]),
	metric('C', 'Confidentiality', 'harm', Q.read, ...reading),
	metric('I', 'Integrity', 'harm', Q.change, ...changing),
	metric('A', 'Availability', 'harm', Q.stop, ...stopping)
];
const safety: Choice[] = [['S', 'Safety', T.hurt]];
export const METRICS: Record<Version, Metric[]> = {
	'4.0': [
		...base4,
		metric('E', 'Exploit Maturity', 'today', Q.known, ['X', 'Not Defined', T.unknown], ['A', 'Attacked', uiLabel('Yes. There have been attacks, or there’s a ready-made program for them.')], ['P', 'POC', T.shown], ['U', 'Unreported', T.never]),
		...needs,
		...changed(base4, { SI: safety, SA: safety }),
		more('S', 'Safety', ['N', 'Negligible'], ['P', 'Present']),
		more('AU', 'Automatable', ['N', 'No'], ['Y', 'Yes']),
		more('R', 'Recovery', ['A', 'Automatic'], ['U', 'User'], ['I', 'Irrecoverable']),
		more('V', 'Value Density', ['D', 'Diffuse'], ['C', 'Concentrated']),
		more('RE', 'Vulnerability Response Effort', ['L', 'Low'], ['M', 'Moderate'], ['H', 'High']),
		more('U', 'Provider Urgency', ['Clear', 'Clear'], ['Green', 'Green'], ['Amber', 'Amber'], ['Red', 'Red'])
	],
	'3.1': [
		...base3,
		metric('E', 'Exploit Code Maturity', 'today', Q.known, ['X', 'Not Defined', T.unknown], ['H', 'High', uiLabel('Yes. It works everywhere, or spreads by itself.')], ['F', 'Functional', uiLabel('Yes. There’s a program for it that mostly works.')], ['P', 'Proof-of-Concept', T.shown], ['U', 'Unproven', T.never]),
		metric('RL', 'Remediation Level', 'today', uiLabel('Is there a repair?'), ['X', 'Not Defined', T.unknown], ['U', 'Unavailable', uiLabel('No, or nobody can use it.')], ['W', 'Workaround', uiLabel('Only a way to avoid it, not from the maker.')], ['T', 'Temporary Fix', uiLabel('Something for the time being from the maker.')], ['O', 'Official Fix', uiLabel('Yes, an update from the maker.')]),
		metric('RC', 'Report Confidence', 'today', uiLabel('How certain is it?'), ['X', 'Not Defined', T.unknown], ['C', 'Confirmed', uiLabel('It’s confirmed, for example by the maker.')], ['R', 'Reasonable', uiLabel('It can be repeated, but the cause isn’t proven.')], ['U', 'Unknown', uiLabel('There are reports, but nobody knows the cause.')]),
		...needs,
		...changed(base3)
	]
};
const isBase = ({ group }: Metric) => group === 'attack' || group === 'harm' || group === 'others';
/** A weakness that does no harm: what somebody starts from. */
export const startOf = (version: Version): Values =>
	Object.fromEntries(METRICS[version].map((metric) => [metric.id, isBase(metric) && metric.group !== 'attack' ? 'N' : metric.options[0]!.code]));

// ── Vectors ────────────────────────────────────────────────────────────────

/** In the order of the standard, without what isn't defined. */
export const vectorOf = (version: Version, values: Values) =>
	[`CVSS:${version}`, ...METRICS[version].flatMap(({ id }) => (values[id] && values[id] !== 'X' ? `${id}:${values[id]}` : []))].join('/');

/** Finds a vector in a text, and reads it. Version 3.0 has the same parts as 3.1. */
export function readVector(text: string): { version: Version; values: Values; isOld: boolean } {
	const [, number = '', rest = ''] = /CVSS:(\d\.\d)\/([\w:/]+)/i.exec(text) ?? [];
	if (!number) {
		if (/\bAu:[NSM]\b/.test(text)) throw new ToolError(uiLabel('This is a vector of version 2. This tool knows versions 3.0, 3.1 and 4.0.'));
		throw new ToolError(uiLabel('No vector found. One starts with CVSS:4.0/ or CVSS:3.1/.'));
	}
	const version = number === '4.0' ? '4.0' : number === '3.1' || number === '3.0' ? '3.1' : undefined;
	if (!version) throw new ToolError(phrase('This tool knows versions 3.0, 3.1 and 4.0, not {version}.', { version: number }));
	const values = startOf(version);
	const metrics = new Map(METRICS[version].map((metric) => [metric.id.toUpperCase(), metric]));
	const seen = new Set<string>();
	for (const part of rest.split('/').filter(Boolean)) {
		const [id = '', code = ''] = part.toUpperCase().split(':');
		const metric = metrics.get(id);
		const option = metric?.options.find((one) => one.code.toUpperCase() === code);
		if (!metric || !option) throw new ToolError(phrase('“{part}” doesn’t belong in a vector of version {version}.', { part: part.slice(0, 30), version: number }));
		if (seen.has(id)) throw new ToolError(phrase('“{part}” is in the vector twice.', { part: id }));
		seen.add(id);
		values[metric.id] = option.code;
	}
	const missing = METRICS[version].filter((metric) => isBase(metric) && !seen.has(metric.id.toUpperCase())).map(({ id }) => id);
	if (missing.length) throw new ToolError(phrase('The vector isn’t complete. Missing: {parts}', { parts: missing.join(', ') }));
	return { version, values, isOld: number === '3.0' };
}

// ── Scores ─────────────────────────────────────────────────────────────────

export type Severity = 'None' | 'Low' | 'Medium' | 'High' | 'Critical';
export const severityOf = (score: number): Severity => (score >= 9 ? 'Critical' : score >= 7 ? 'High' : score >= 4 ? 'Medium' : score > 0 ? 'Low' : 'None');
export interface Scores {
	score: number;
	severity: Severity;
	/** In the standard's words: what went into the score, such as CVSS-BT for the base and the threat. */
	name: string;
	/** Version 3.1 gives one for each group that's filled in. */
	parts: [name: string, score: number][];
}
const isSet = (version: Version, values: Values, ...groups: Group[]) => METRICS[version].some(({ id, group }) => groups.includes(group) && values[id] !== 'X' && values[id] !== undefined);

// 4.0 — every vector belongs to one of 270 groups with a score of its own. What a vector lacks to the most serious one of
// its group takes it down towards the next group. The arithmetic goes step by step as in FIRST's calculator: where the exact
// result lies in the middle, such as 9.05, any other order would round one in 300 vectors differently.

/** Scores times ten, in the order of their numbers. In the third place, 2 goes only with a 1 in the last. */
const TABLE = `100 99 98 95 95 92 100 96 93 87 91 81 93 90 89 80 81 68 98 95 95 92 90 84 93 92 89 81 81 65 88 80 78 70 69 48 92 82 72 79 69 50 69 55 27 99 97 95 92 92 85 95 91 90 83 84 71 92 81 82 71 72 53 95 93 92 85 85 73 92 82 80 72 70 59 84 70 71 52 50 30 86 75 52 71 52 29 63 29 17 98 95 94 87 91 81 94 89 86 74 77 64 87 75 74 63 63 49 94 89 88 77 76 67 86 76 74 58 59 50 72 57 57 52 52 25 83 70 54 65 58 26 53 21 13 95 90 88 76 76 70 90 77 75 62 61 53 77 66 68 59 52 30 89 78 76 67 62 58 74 59 57 57 47 23 61 52 57 29 24 16 71 59 30 58 26 15 23 13 6 93 87 86 72 75 58 86 74 74 61 56 34 70 54 52 40 40 22 85 75 74 55 62 51 72 57 55 41 46 19 53 36 34 19 19 8 64 51 20 47 21 11 24 9 4 88 75 73 53 60 50 73 55 59 40 41 20 54 43 45 22 20 11 75 55 58 45 40 21 61 51 48 18 20 9 46 18 17 7 8 2 53 24 14 24 12 5 10 3 1`.split(' ').map(Number);
type Six = [number, number, number, number, number, number];
function groupScore([a, b, c, d, e, f]: Six): number | undefined {
	if (a > 2 || b > 1 || c > 2 || d > 2 || e > 2 || f > 1 || (c === 2 && !f)) return undefined;
	// 45 for each of the first two, then 18, 18 and 9 for the third.
	return TABLE[(a * 2 + b) * 45 + c * 18 + (c === 2 ? d * 3 + e : (d * 3 + e) * 2 + f)]! / 10;
}
/** From the most to the least serious, each 0.1 apart. */
const LEVELS = [0, 0.1, 0.2, 0.3];
const ORDER: Record<string, string> = { AV: 'NALP', PR: 'NLH', UI: 'NPA', AC: 'LH', AT: 'NP', VC: 'HLN', VI: 'HLN', VA: 'HLN', SC: 'SHLN', SI: 'SHLN', SA: 'SHLN', CR: 'HML', IR: 'HML', AR: 'HML' };
/** The most serious vectors of each group. */
const WORST = {
	a: ['AV:N PR:N UI:N', 'AV:A PR:N UI:N, AV:N PR:L UI:N, AV:N PR:N UI:P', 'AV:P PR:N UI:N, AV:A PR:L UI:P'],
	b: ['AC:L AT:N', 'AC:H AT:N, AC:L AT:P'],
	cf: [
		['VC:H VI:H VA:H CR:H IR:H AR:H', 'VC:H VI:H VA:L CR:M IR:M AR:H, VC:H VI:H VA:H CR:M IR:M AR:M'],
		['VC:L VI:H VA:H CR:H IR:H AR:H, VC:H VI:L VA:H CR:H IR:H AR:H', 'VC:L VI:H VA:L CR:H IR:M AR:H, VC:L VI:H VA:H CR:H IR:M AR:M, VC:H VI:L VA:H CR:M IR:H AR:M, VC:H VI:L VA:L CR:M IR:H AR:H, VC:L VI:L VA:H CR:H IR:H AR:M'],
		['', 'VC:L VI:L VA:L CR:H IR:H AR:H']
	],
	d: ['SC:H SI:S SA:S', 'SC:H SI:H SA:H', 'SC:L SI:L SA:L']
};
/** How many steps it is from there to the least serious one of the group, and one more. */
const DEPTH = { a: [1, 4, 5], b: [1, 2], cf: [[7, 6], [8, 8], [0, 10]], d: [6, 5, 4] };

function score4(values: Values): number {
	const get = (id: string) => {
		const own = values[`M${id}`];
		if (own && own !== 'X') return own;
		const value = values[id] ?? 'X';
		return value !== 'X' ? value : id === 'E' ? 'A' : 'H';
	};
	const is = (...pairs: string[]) => pairs.every((pair) => get(pair.split(':')[0]!) === pair.split(':')[1]);
	if (is('VC:N', 'VI:N', 'VA:N', 'SC:N', 'SI:N', 'SA:N')) return 0;
	const hits = [is('VC:H') && is('CR:H'), is('VI:H') && is('IR:H'), is('VA:H') && is('AR:H')];
	const six: Six = [
		is('AV:N', 'PR:N', 'UI:N') ? 0 : is('AV:P') || !(is('AV:N') || is('PR:N') || is('UI:N')) ? 2 : 1,
		is('AC:L', 'AT:N') ? 0 : 1,
		is('VC:H', 'VI:H') ? 0 : is('VC:H') || is('VI:H') || is('VA:H') ? 1 : 2,
		is('SI:S') || is('SA:S') ? 0 : is('SC:H') || is('SI:H') || is('SA:H') ? 1 : 2,
		is('E:A') ? 0 : is('E:P') ? 1 : 2,
		hits.some(Boolean) ? 0 : 1
	];
	const [a, b, c, d, e, f] = six;
	/** How far it is down from the first of these vectors that's at least as serious in everything. */
	const distanceFrom = (worst: string) => {
		for (const vector of worst.split(', ')) {
			const steps = vector.split(' ').map((pair) => {
				const [id = '', code = ''] = pair.split(':');
				return LEVELS[ORDER[id]!.indexOf(get(id))]! - LEVELS[ORDER[id]!.indexOf(code)]!;
			});
			if (steps.every((step) => step >= 0)) return steps.reduce((sum, step) => sum + step, 0);
		}
		return 0;
	};
	const own = groupScore(six)!;
	const next = (...changed: [place: number, value: number][]) => {
		const lower: Six = [...six];
		for (const [place, value] of changed) lower[place] = value;
		return groupScore(lower);
	};
	// The third and the sixth go down together: first the last, then the third. From 0 and 0 there are two ways.
	const nextHarm = f ? next([2, c + 1]) : c ? next([5, 1]) : Math.max(next([5, 1])!, next([2, 1])!);
	const ways: [lower: number | undefined, share: number][] = [
		[next([0, a + 1]), distanceFrom(WORST.a[a]!) / (DEPTH.a[a]! * 0.1)],
		[next([1, b + 1]), distanceFrom(WORST.b[b]!) / (DEPTH.b[b]! * 0.1)],
		[nextHarm, distanceFrom(WORST.cf[c]![f]!) / (DEPTH.cf[c]![f]! * 0.1)],
		[next([3, d + 1]), distanceFrom(WORST.d[d]!) / (DEPTH.d[d]! * 0.1)],
		[next([4, e + 1]), 0]
	];
	const possible = ways.filter((way): way is [number, number] => way[0] !== undefined);
	const down = possible.reduce((sum, [lower, share]) => sum + (own - lower) * share, 0) / (possible.length || 1);
	return Math.round(Math.min(10, Math.max(0, own - down)) * 10) / 10;
}

// 3.1 — formulas and weights from chapter 7 of the standard.

const WEIGHTS: Record<string, Record<string, number>> = {
	AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 },
	C: { H: 0.56, L: 0.22, N: 0 }, I: { H: 0.56, L: 0.22, N: 0 }, A: { H: 0.56, L: 0.22, N: 0 },
	E: { X: 1, U: 0.91, P: 0.94, F: 0.97, H: 1 }, RL: { X: 1, O: 0.95, T: 0.96, W: 0.97, U: 1 }, RC: { X: 1, U: 0.92, R: 0.96, C: 1 },
	CR: { X: 1, L: 0.5, M: 1, H: 1.5 }, IR: { X: 1, L: 0.5, M: 1, H: 1.5 }, AR: { X: 1, L: 0.5, M: 1, H: 1.5 }
};
/** Up to one decimal, without the tiny errors of binary fractions (appendix A). */
function roundUp(value: number): number {
	const whole = Math.round(value * 100_000);
	return whole % 10_000 === 0 ? whole / 100_000 : (Math.floor(whole / 10_000) + 1) / 10;
}
function score3(values: Values): { base: number; temporal: number; environmental: number } {
	const weigh = (id: string, code = values[id] ?? 'X') => WEIGHTS[id]![code]!;
	const rights = (code: string, isChanged: boolean) => ({ N: 0.85, L: isChanged ? 0.68 : 0.62, H: isChanged ? 0.5 : 0.27 })[code]!;
	const total = (harm: number, get: (id: string) => string, isChanged: boolean) => {
		if (harm <= 0) return 0;
		const ease = 8.22 * weigh('AV', get('AV')) * weigh('AC', get('AC')) * rights(get('PR'), isChanged) * weigh('UI', get('UI'));
		return roundUp(Math.min(10, (isChanged ? 1.08 : 1) * (harm + ease)));
	};
	const today = weigh('E') * weigh('RL') * weigh('RC');

	const wide = values.S === 'C';
	const lost = 1 - (1 - weigh('C')) * (1 - weigh('I')) * (1 - weigh('A'));
	const base = total(wide ? 7.52 * (lost - 0.029) - 3.25 * (lost - 0.02) ** 15 : 6.42 * lost, (id) => values[id]!, wide);

	const own = (id: string) => (values[`M${id}`] && values[`M${id}`] !== 'X' ? values[`M${id}`]! : values[id]!);
	const ownWide = own('S') === 'C';
	const ownLost = Math.min(0.915, 1 - (1 - weigh('CR') * weigh('C', own('C'))) * (1 - weigh('IR') * weigh('I', own('I'))) * (1 - weigh('AR') * weigh('A', own('A'))));
	const ownHarm = ownWide ? 7.52 * (ownLost - 0.029) - 3.25 * (ownLost * 0.9731 - 0.02) ** 13 : 6.42 * ownLost;
	return { base, temporal: roundUp(base * today), environmental: roundUp(total(ownHarm, own, ownWide) * today) };
}

export function scoresOf(version: Version, values: Values): Scores {
	if (version === '4.0') {
		const score = score4(values);
		const name = `CVSS-B${isSet(version, values, 'today') ? 'T' : ''}${isSet(version, values, 'needs', 'changed') ? 'E' : ''}`;
		return { score, severity: severityOf(score), name, parts: [] };
	}
	const { base, temporal, environmental } = score3(values);
	const parts: [string, number][] = [['Base Score', base]];
	if (isSet(version, values, 'today')) parts.push(['Temporal Score', temporal]);
	if (isSet(version, values, 'needs', 'changed')) parts.push(['Environmental Score', environmental]);
	const [name, score] = parts.at(-1)!;
	return { score, severity: severityOf(score), name, parts };
}
