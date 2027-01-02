/** What a person wants to know first about event logs: who signed in, who tried to, and what was changed. */
import { Listing, sourceOf } from '../listing';
import { guessed, type Guessed } from '../tries';
import { VIA, type Act, type LogFacts } from './facts';
import { LEVELS, LOGON_TYPES, reason } from './codes';
import { known } from './known';
import { RESULT, UNREADABLE, type EventLog, type LogFile } from './log';
import { isoTime, sane } from '../when';

/** One account from one address, with all its tries. */
export interface SignInRow {
	user: string;
	from: string;
	failed: number;
	worked: number;
	first: number;
	last: number;
	/** Windows' logon types, or the numbers of VIA. */
	via: number[];
	/** Why they failed, as Windows' codes. */
	codes: number[];
}
export interface ActRow extends Act {
	id: number;
	time: number;
	means: string;
	computer: string;
}
export interface KindRow {
	source: string;
	id: number;
	count: number;
	level: number;
	first: number;
	last: number;
	means: string;
}

export type Finding =
	/** Signed in after many failures. */
	| { kind: 'guessed'; list: Guessed[]; count: number }
	| { kind: 'cleared' | 'malware' | 'off' | 'accounts' | 'groups' | 'services' | 'tasks'; list: ActRow[]; count: number; ids: string; source: string }
	/** One address tried many accounts. */
	| { kind: 'spread'; list: { from: string; users: number; failures: number }[]; count: number }
	| { kind: 'failures'; list: SignInRow[]; count: number }
	| { kind: 'locked'; list: string[]; count: number };

export interface LogOverview {
	files: LogFile[];
	events: number;
	/** Milliseconds since 1970. */
	start: number;
	end: number;
	computers: string[];
	sources: { name: string; count: number }[];
	/** By level, as Windows counts them. Checks that refused something are at 6, and those that allowed it at 7. */
	levels: number[];
	timeline: { step: number; all: number[]; bad: number[] };
	findings: Finding[];
	/** Something couldn't be read, so nobody can say that it's harmless. */
	unseen: boolean;
	counts: { signIns: number; account: number; program: number; protection: number; kinds: number };
}

/** Accounts that one address tried, and failures, that are more than a typing mistake. */
const FEW = 5;
const MANY = 10;
/**
 * Groups whose members can do everything, or sign in from far away. By number, those of a computer are administrators,
 * those who look after accounts, servers, printers and backups, Remote Desktop, Hyper-V and remote management, and those of
 * a domain are administrators, of its schema and of all domains, and those who look after policies and keys. By name for
 * groups without a number of their own.
 */
const STRONG_ID = /^S-1-5-32-(?:544|548|549|550|551|555|578|580)$|^S-1-5-21-[\d-]+-(?:512|518|519|520|526|527)$/;
const STRONG = /^(?:Administrat|Domain Admins|Domänen-Admins|Enterprise Admins|Schema Admins|Organisations-Admins|Remote Desktop Users|Remotedesktopbenutzer|Backup Operators|DnsAdmins|Account Operators|Server Operators)/i;

interface SignIn {
	row: number;
	time: number;
	user: string;
	from: string;
	via: number;
	worked: boolean;
	code: number;
}
/** Each try once, oldest first. Windows can write the same one down in more than one place. */
function signIns(log: EventLog, facts: LogFacts): SignIn[] {
	const list: SignIn[] = [];
	const signed = new Set<string>();
	const known = new Set<string>();
	for (let i = 0; i < facts.row.length; i++) {
		const row = facts.row.get(i);
		const one = { row, time: log.time.get(row), user: log.words.text(facts.user.get(i)), from: log.words.text(facts.from.get(i)), via: facts.via.get(i), worked: !!facts.worked.get(i), code: facts.code.get(i) };
		list.push(one);
		const computer = log.computer.get(row);
		if (one.via < VIA.domain) signed.add(String(computer));
		if (one.via < VIA.domain) for (const nearby of [0, 1]) known.add(`${one.worked} ${computer} ${one.user.toLowerCase()} ${Math.floor(one.time / 2000) + nearby}`);
	}
	return list
		.filter(({ via, row, user, time, worked }) => {
			const computer = log.computer.get(row);
			if (via === VIA.session) return !signed.has(String(computer));
			return via !== VIA.check || ![0, 1].some((nearby) => known.has(`${worked} ${computer} ${user.toLowerCase()} ${Math.floor(time / 2000) + nearby}`));
		})
		.sort((a, b) => a.time - b.time || a.row - b.row);
}

function pairsOf(tries: SignIn[]): SignInRow[] {
	const pairs = new Map<string, SignInRow>();
	for (const one of tries) {
		const key = `${one.user.toLowerCase()} ${one.from}`;
		let pair = pairs.get(key);
		if (!pair) pairs.set(key, (pair = { user: one.user, from: one.from, failed: 0, worked: 0, first: one.time, last: one.time, via: [], codes: [] }));
		pair.last = one.time;
		if (one.worked) pair.worked++;
		else pair.failed++;
		if (!pair.via.includes(one.via)) pair.via.push(one.via);
		if (one.code && !pair.codes.includes(one.code)) pair.codes.push(one.code);
	}
	return [...pairs.values()].sort((a, b) => b.failed - a.failed || b.worked - a.worked);
}

export interface LogLists {
	signIns: Listing<SignInRow>;
	account: Listing<ActRow>;
	program: Listing<ActRow>;
	protection: Listing<ActRow>;
	kinds: Listing<KindRow>;
}
export type LogListKind = keyof LogLists;

export function overview(log: EventLog, facts: LogFacts): { overview: LogOverview; lists: LogLists } {
	const { length, words } = log;
	const levels = new Array<number>(8).fill(0);
	const kinds = new Map<string, KindRow>();
	const sources = new Map<number, number>();
	const computers = new Map<number, number>();
	let start = Infinity;
	let end = -Infinity;
	for (let i = 0; i < length; i++) {
		const time = log.time.get(i);
		if (sane(time)) {
			if (time < start) start = time;
			if (time > end) end = time;
		}
		const result = log.result.get(i);
		const level = log.level.get(i);
		levels[result === RESULT.failure ? 6 : result === RESULT.success ? 7 : level in LEVELS ? level : 4]!++;
		const source = log.source.get(i);
		sources.set(source, (sources.get(source) ?? 0) + 1);
		computers.set(log.computer.get(i), (computers.get(log.computer.get(i)) ?? 0) + 1);
		const id = log.id.get(i);
		if (id === UNREADABLE) continue;
		const key = `${source} ${id}`;
		const kind = kinds.get(key);
		if (kind) {
			kind.count++;
			kind.first = Math.min(kind.first, time);
			kind.last = Math.max(kind.last, time);
			if (level && level < kind.level) kind.level = level;
		} else kinds.set(key, { source: words.text(source), id, count: 1, level: level || 4, first: time, last: time, means: known(words.text(source), id)?.means ?? '' });
	}
	if (end < start) start = end = 0;
	const step = Math.max(1000, (end - start) / 120);
	const size = length ? Math.min(121, Math.floor((end - start) / step) + 1) : 0;
	const all = new Array<number>(size).fill(0);
	const bad = new Array<number>(size).fill(0);
	for (let i = 0; i < length; i++) {
		const time = log.time.get(i);
		if (time < start || time > end) continue;
		const at = Math.min(size - 1, Math.floor((time - start) / step));
		all[at]!++;
		const level = log.level.get(i);
		if (log.result.get(i) === RESULT.failure || (level && level < 3)) bad[at]!++;
	}

	const tries = signIns(log, facts);
	const pairs = pairsOf(tries);
	const acts = facts.acts
		.map((act) => {
			const id = log.id.get(act.row);
			return { ...act, id, time: log.time.get(act.row), means: known(words.text(log.source.get(act.row)), id)?.means ?? '', computer: words.text(log.computer.get(act.row)) };
		})
		.sort((a, b) => a.time - b.time);
	const of = (part: Act['part']) => acts.filter((act) => act.part === part);
	const list = (rows: ActRow[]) => new Listing(sourceOf(rows, actText, (act, sort) => (sort === 'time' ? act.time : act.id)), ['Time (UTC)', 'Event ID', 'What happened', 'What', 'Detail', 'By', 'Computer'], (act) => [isoTime(act.time), act.id, act.means, act.what, act.detail, act.by, act.computer]);
	const kindList = [...kinds.values()].sort((a, b) => b.count - a.count);
	const named = [...computers].sort((a, b) => b[1] - a[1]).map(([n]) => words.text(n));
	return {
		overview: {
			files: log.files,
			events: length,
			start,
			end,
			computers: named.filter(Boolean),
			sources: [...sources].map(([n, count]) => ({ name: words.text(n), count })).sort((a, b) => b.count - a.count),
			levels,
			timeline: { step, all, bad },
			findings: findings(log, acts, tries, pairs),
			unseen: log.files.some(({ damaged, cut, more }) => damaged || cut || more),
			counts: { signIns: pairs.length, account: of('account').length, program: of('program').length, protection: of('protection').length, kinds: kindList.length }
		},
		lists: {
			signIns: new Listing(
				sourceOf(pairs, (pair) => `${pair.user} ${pair.from}`, (pair, sort) => (sort === 'last' ? pair.last : sort === 'worked' ? pair.worked : pair.failed)),
				['User', 'Address', 'Failed', 'Succeeded', 'First (UTC)', 'Last (UTC)', 'How', 'Reasons'],
				(pair) => [pair.user, pair.from, pair.failed, pair.worked, isoTime(pair.first), isoTime(pair.last), pair.via.map((via) => LOGON_TYPES[via] ?? '').filter(Boolean).join(', '), pair.codes.map((code) => reason(code) ?? reason(code, true) ?? `0x${code.toString(16)}`).join(', ')]
			),
			account: list(of('account')),
			program: list(of('program')),
			protection: list(of('protection')),
			kinds: new Listing(
				sourceOf(kindList, (kind) => `${kind.id} ${kind.source} ${kind.means}`, (kind, sort) => (sort === 'id' ? kind.id : kind.count)),
				['Event ID', 'Source', 'Events', 'First (UTC)', 'Last (UTC)', 'What happened'],
				(kind) => [kind.id, kind.source, kind.count, isoTime(kind.first), isoTime(kind.last), kind.means]
			)
		}
	};
}
const actText = (act: ActRow) => `${act.id} ${act.what} ${act.detail} ${act.by} ${act.computer}`;

/** In the order of what matters most. */
function findings(log: EventLog, acts: ActRow[], tries: SignIn[], pairs: SignInRow[]): Finding[] {
	const found: Finding[] = [];
	const stories = guessed(tries);
	if (stories.length) found.push({ kind: 'guessed', list: stories.sort((a, b) => b.failures - a.failures).slice(0, 5), count: stories.length });
	const add = (kind: 'cleared' | 'malware' | 'off' | 'accounts' | 'groups' | 'services' | 'tasks', ids: number[], fits: (act: ActRow) => boolean = () => true) => {
		const list = acts.filter((act) => ids.includes(act.id) && fits(act));
		const used = [...new Set(list.map(({ id }) => id))];
		if (list.length) found.push({ kind, list: list.slice(-5).reverse(), count: list.length, ids: used.join(', '), source: new Set(list.map(({ row }) => log.source.get(row))).size === 1 ? log.words.text(log.source.get(list[0]!.row)) : '' });
	};
	add('cleared', [1102, 104]);
	add('malware', [1006, 1116, 1008, 1118, 1119]);
	add('off', [5001, 5010, 5012, 4719]);
	const locked = acts.filter(({ id }) => id === 4740);
	// Strong groups come first, because most others are everyday work.
	add('groups', [4728, 4732, 4756], (act) => STRONG_ID.test(act.group ?? '') || STRONG.test(act.detail));
	add('accounts', [4720]);
	add('services', [4697, 7045]);
	add('tasks', [4698, 106]);
	const from = new Map<string, { users: Set<string>; failures: number }>();
	for (const pair of pairs) {
		if (!pair.failed || !pair.from) continue;
		const one = from.get(pair.from) ?? { users: new Set<string>(), failures: 0 };
		one.users.add(pair.user.toLowerCase());
		one.failures += pair.failed;
		from.set(pair.from, one);
	}
	const spread = [...from].filter(([, { users }]) => users.size >= FEW).map(([address, { users, failures }]) => ({ from: address, users: users.size, failures }));
	if (spread.length) found.push({ kind: 'spread', list: spread.sort((a, b) => b.users - a.users).slice(0, 5), count: spread.length });
	if (locked.length) found.push({ kind: 'locked', list: [...new Set(locked.map(({ what }) => what))].slice(0, 10), count: locked.length });
	const failed = pairs.reduce((sum, pair) => sum + pair.failed, 0);
	if (failed >= MANY) found.push({ kind: 'failures', list: pairs.filter((pair) => pair.failed).slice(0, 5), count: failed });
	return found;
}
