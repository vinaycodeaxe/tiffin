/** Reads server logs, several at once, and says what matters in them. */
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { parseAddress, scopeOf } from '../pcap/addresses';
import { Listing, sourceOf } from '../listing';
import { guessed, type Guessed } from '../tries';
import { aimOf, AIMS, aimWith, answerOf, isScanner, type Aim } from './attempts';
import { detect, NOT, READ, Reader, type Format } from './formats';
import { eachLine, isGzip, own, type Hooks } from './lines';
import { SshStats, type SshTry } from './ssh';
import { Tally, WebStats, type Answered, type Visitor } from './web';
import { isoTime } from '../when';

export interface LogFile {
	name: string;
	size: number;
	format: string;
	lines: number;
	/** Lines of other programs in the same log. */
	other: number;
	/** Lines that couldn't be understood. */
	strange: number;
}
interface Source {
	blob: Blob;
	packed: boolean;
	format: Format['id'];
	year: number;
}

export interface PageRow {
	path: string;
	count: number;
	bytes: number;
	bad: number;
}
export interface ErrorRow {
	status: number;
	path: string;
	count: number;
}
export interface VisitorRow extends Visitor {
	from: string;
}
export interface NameRow {
	name: string;
	count: number;
}
/** One address that tried to sign in with SSH. */
export interface KnockRow {
	from: string;
	failed: number;
	worked: number;
	/** How many names it tried, and the first of them. */
	users: number;
	names: string[];
	first: number;
	last: number;
}
export interface UserRow {
	user: string;
	failed: number;
	worked: number;
	from: number;
	/** The server has no such account. */
	unknown: boolean;
}
export interface SignInRow {
	time: number;
	user: string;
	from: string;
	how: string;
	key: string;
	times: number;
	/** Failures before it, when there were many. */
	after: number;
}

export type Finding =
	| { kind: 'answered'; list: Answered[]; count: number }
	/** The server answers everything in the same way, so nothing can be said. */
	| { kind: 'same'; list: Answered[]; count: number }
	| { kind: 'guessed'; list: Guessed[]; count: number }
	/** Many tries on a sign-in page. */
	| { kind: 'posts'; list: { from: string; posts: number; page: string }[]; count: number }
	| { kind: 'root'; list: SignInRow[]; count: number }
	| { kind: 'broken'; list: ErrorRow[]; count: number; share: number }
	| { kind: 'failures'; list: KnockRow[]; count: number }
	| { kind: 'attempts'; aims: [Aim, number][]; count: number; from: number }
	| { kind: 'scanners'; list: string[]; count: number };

export interface Overview {
	files: LogFile[];
	/** Lines that couldn't be understood, the first ones. */
	strange: string[];
	start: number;
	end: number;
	web?: {
		count: number;
		bytes: number;
		visitors: number;
		/** There were too many different ones to keep them all. */
		rough: boolean;
		statuses: [code: number, count: number][];
		timeline: Timeline;
	};
	ssh?: {
		failed: number;
		worked: number;
		visitors: number;
		hours: number[];
		timeline: Timeline;
	};
	findings: Finding[];
	counts: Record<ListKind, number>;
}
export interface Timeline {
	start: number;
	/** Milliseconds for each value. */
	step: number;
	all: number[];
	bad: number[];
}
export interface Lists {
	answered: Listing<Answered>;
	attempts: Listing<VisitorRow>;
	pages: Listing<PageRow>;
	errors: Listing<ErrorRow>;
	visitors: Listing<VisitorRow>;
	browsers: Listing<NameRow>;
	bots: Listing<NameRow>;
	knocks: Listing<KnockRow>;
	users: Listing<UserRow>;
	signIns: Listing<SignInRow>;
}
export type ListKind = keyof Lists;

/** So many failures with SSH are worth telling. */
const FAILURES = 10;
const EXAMPLES = 20;

/** Logs of Linux leave out the year. Their first line can't be from the future. */
function yearOf(blob: Blob, lines: string[]): number {
	const changed = new Date((blob as File).lastModified || Date.now());
	const reader = new Reader(changed.getUTCFullYear());
	const { read } = reader.formats.find(({ id }) => id === 'syslog')!;
	for (const line of lines) if (read(line, 0, line.length) === READ || /^(?:<\d+>)?[A-Z][a-z]{2} /.test(line)) {
		const month = /^(?:<\d+>)?([A-Z][a-z]{2}) +(\d+)/.exec(line);
		const at = month && Date.parse(`${month[2]} ${month[1]} ${changed.getUTCFullYear()} UTC`);
		return at && at > changed.getTime() + 86_400_000 ? changed.getUTCFullYear() - 1 : changed.getUTCFullYear();
	}
	return changed.getUTCFullYear();
}

function timeline(minutes: ReadonlyMap<number, [all: number, bad: number]>): Timeline {
	const keys = [...minutes.keys()];
	if (!keys.length) return { start: 0, step: 60_000, all: [], bad: [] };
	const first = keys.reduce((a, b) => Math.min(a, b));
	const last = keys.reduce((a, b) => Math.max(a, b));
	const step = Math.max(1, Math.ceil((last - first + 1) / 120));
	const size = Math.floor((last - first) / step) + 1;
	const all = new Array<number>(size).fill(0);
	const bad = new Array<number>(size).fill(0);
	for (const [minute, [n, b]] of minutes) {
		const at = Math.floor((minute - first) / step);
		all[at]! += n;
		bad[at]! += b;
	}
	return { start: first * 60_000, step: step * 60_000, all, bad };
}

const iso = (ms: number) => isoTime(ms).slice(0, 19).replace('T', ' ');
/** Longest first, and a few of the smallest left out. */
const aimText = (aims: VisitorRow['aims']) =>
	(Object.entries(aims) as [Aim, number][])
		.sort((a, b) => b[1] - a[1])
		.map(([aim]) => AIMS[aim])
		.join(', ');

export class ServerLogs {
	readonly files: LogFile[] = [];
	private readonly sources: Source[] = [];
	private readonly web = new WebStats();
	private readonly ssh = new SshStats();
	private readonly strange: string[] = [];
	overview!: Overview;
	lists!: Lists;

	static async open(files: { name: string; blob: Blob }[], hooks: Hooks): Promise<{ logs: ServerLogs; left: UiMessage[] }> {
		const logs = new ServerLogs();
		const left: UiMessage[] = [];
		const size = files.reduce((sum, { blob }) => sum + blob.size, 0) || 1;
		let before = 0;
		for (const { name, blob } of files) {
			try {
				await logs.add(blob, name, { ...hooks, progress: (part) => hooks.progress?.((before + part * blob.size) / size) });
			} catch (error) {
				if (!(error instanceof ToolError) || files.length === 1) throw error;
				left.push(error.detail);
			}
			before += blob.size;
		}
		if (!logs.files.length) throw new ToolError(left[0] ?? 'There’s nothing in this file.');
		logs.finish();
		return { logs, left };
	}

	private async add(blob: Blob, name: string, hooks: Hooks): Promise<void> {
		const packed = await isGzip(blob);
		const head: string[] = [];
		await eachLine(blob, packed, (text, from, to) => head.push(own(text.slice(from, to))) < 200, { signal: hooks.signal });
		if (!head.length) throw new ToolError(phrase('There’s nothing in “{name}”.', { name }));
		const year = yearOf(blob, head);
		const id = detect(head, year);
		const unknown = () =>
			new ToolError(
				phrase('“{name}” isn’t a log that this page knows.', { name }),
				'It reads access logs of Apache, Nginx, IIS and many others, also as JSON, and sign-ins with SSH from auth.log, secure or journalctl.'
			);
		if (!id) throw unknown();
		const source: Source = { blob, packed, format: id, year };
		const number = this.sources.push(source) - 1;
		const reader = new Reader(year);
		const format = reader.formats.find((one) => one.id === id)!;
		const file: LogFile = { name, size: blob.size, format: format.name, lines: 0, other: 0, strange: 0 };
		this.files.push(file);
		const { web, ssh, strange } = this;
		const puzzles = strange.length;
		let understood = false;
		await eachLine(
			blob,
			packed,
			(text, from, to) => {
				file.lines++;
				// On its own, so that nothing looks for the end of a broken line in all that comes after it.
				const line = text.slice(from, to);
				const what = format.read(line, 0, line.length);
				if (what === READ) {
					understood = true;
					if (reader.line.kind === 'web') web.add(reader.line, number, () => line);
					else ssh.add(reader.line);
				} else if (what === NOT) {
					file.strange++;
					if (strange.length < EXAMPLES) strange.push(own(line.slice(0, 500)));
				} else file.other++;
			},
			hooks
		);
		// Every program can write JSON. Without one request in it, this is another one's, and nothing can be said about it.
		if (id !== 'json' || understood) return;
		this.files.pop();
		this.sources.pop();
		strange.length = puzzles;
		throw unknown();
	}

	private finish(): void {
		const { web, ssh } = this;
		web.end_();
		ssh.end_();
		const stories = guessed(ssh.tries);
		const pages = web.pages.top().map(([path, page]) => ({ path, ...page }));
		const errors = web.errors.top().map(([key, { count }]) => ({ status: Number(key.slice(0, 3)), path: key.slice(4), count }));
		const visitors = web.visitors.top().map(([from, one]) => ({ from, ...one }));
		const attempts = visitors.filter((one) => one.attempts || one.guessing).sort((a, b) => b.answered - a.answered || b.attempts + b.posts - a.attempts - a.posts);
		const named = (tally: WebStats['browsers']) => tally.top().map(([name, { count }]) => ({ name, count }));
		const { knocks, users, signIns } = signInLists(ssh.tries, stories);
		// What opens a door comes before what only might.
		const order: Aim[] = ['files', 'backdoor', 'outside', 'command', 'database', 'script'];
		const answered = [...web.answered].sort((a, b) => Number(a.same > 2) - Number(b.same > 2) || order.indexOf(a.aim) - order.indexOf(b.aim) || a.time - b.time);

		const visitorText = (one: VisitorRow) => `${one.from} ${one.page}`;
		const visitorKey = (one: VisitorRow, sort: string) => (sort === 'answered' ? one.answered * 1e9 + one.attempts + one.posts : sort === 'attempts' ? one.attempts + one.posts : sort === 'bytes' ? one.bytes : sort === 'last' ? one.last : one.count);
		const names = (list: NameRow[], head: string) => new Listing(sourceOf(list, (one) => one.name, (one) => one.count), [head, 'Requests'], (one) => [one.name, one.count]);
		this.lists = {
			answered: new Listing(sourceOf(answered, (one) => one.line, (one, sort) => (sort === 'time' ? one.time : -answered.indexOf(one))), ['Time', 'Address', 'Method', 'Path', 'Status', 'Bytes', 'What for', 'Line'], (one) => [iso(one.time), one.from, one.method, one.path, one.status, one.size < 0 ? '' : one.size, AIMS[one.aim], one.line]),
			attempts: new Listing(sourceOf(attempts, visitorText, visitorKey), ['Address', 'Attempts', 'Answered with success', 'Sent to sign-in pages', 'What for', 'First', 'Last'], (one) => [one.from, one.attempts, one.answered, one.posts, aimText(one.aims), iso(one.first), iso(one.last)]),
			pages: new Listing(sourceOf(pages, (one) => one.path, (one, sort) => (sort === 'bytes' ? one.bytes : sort === 'bad' ? one.bad : one.count)), ['Path', 'Requests', 'Bytes', 'Errors'], (one) => [one.path, one.count, one.bytes, one.bad]),
			errors: new Listing(sourceOf(errors, (one) => `${one.status} ${one.path}`, (one, sort) => (sort === 'status' ? one.status : one.count)), ['Status', 'Path', 'Requests'], (one) => [one.status, one.path, one.count]),
			visitors: new Listing(sourceOf(visitors, visitorText, visitorKey), ['Address', 'Requests', 'Bytes', 'Attempts', 'First', 'Last'], (one) => [one.from, one.count, one.bytes, one.attempts, iso(one.first), iso(one.last)]),
			browsers: names(named(web.browsers), 'Browser or program'),
			bots: names(named(web.bots), 'Bot'),
			knocks: new Listing(sourceOf(knocks, (one) => `${one.from} ${one.names.join(' ')}`, (one, sort) => (sort === 'users' ? one.users : sort === 'last' ? one.last : one.failed)), ['Address', 'Failed', 'Succeeded', 'Names tried', 'First', 'Last'], (one) => [one.from, one.failed, one.worked, one.users, iso(one.first), iso(one.last)]),
			users: new Listing(sourceOf(users, (one) => one.user, (one, sort) => (sort === 'from' ? one.from : one.failed)), ['Name', 'Failed', 'Succeeded', 'Addresses', 'On the server'], (one) => [one.user, one.failed, one.worked, one.from, one.unknown ? 'no' : '']),
			signIns: new Listing(sourceOf(signIns, (one) => `${one.user} ${one.from} ${one.key}`, (one, sort) => (sort === 'time' ? one.time : one.after * 1e13 + one.time)), ['Time', 'Name', 'Address', 'How', 'Key', 'Failures before'], (one) => [iso(one.time), one.user, one.from, one.how, one.key, one.after || ''])
		};
		const failed = ssh.tries.reduce((sum, one) => (one.worked ? sum : sum + one.times), 0);
		this.overview = {
			files: this.files,
			strange: this.strange,
			start: Math.min(web.start, ssh.start),
			end: Math.max(web.end, ssh.end),
			web: web.count ? { count: web.count, bytes: web.bytes, visitors: web.visitors.all.size, rough: web.visitors.rough || web.pages.rough, statuses: [...web.statuses].sort((a, b) => b[1] - a[1]), timeline: timeline(web.minutes) } : undefined,
			ssh: ssh.lines ? { failed, worked: signIns.reduce((sum, one) => sum + one.times, 0), visitors: knocks.length, hours: ssh.hours, timeline: timeline(ssh.minutes) } : undefined,
			findings: this.findings({ answered, attempts, errors, knocks, signIns, stories, failed }),
			counts: Object.fromEntries(Object.entries({ answered, attempts, pages, errors, visitors, browsers: named(web.browsers), bots: named(web.bots), knocks, users, signIns }).map(([kind, list]) => [kind, list.length])) as Overview['counts']
		};
	}
	private findings({ answered, attempts, errors, knocks, signIns, stories, failed }: { answered: Answered[]; attempts: VisitorRow[]; errors: ErrorRow[]; knocks: KnockRow[]; signIns: SignInRow[]; stories: Guessed[]; failed: number }): Finding[] {
		const { web } = this;
		const found: Finding[] = [];
		const real = answered.filter((one) => one.same <= 2);
		if (real.length) found.push({ kind: 'answered', list: real.slice(0, 5), count: real.length });
		if (stories.length) found.push({ kind: 'guessed', list: [...stories].sort((a, b) => b.failures - a.failures).slice(0, 5), count: stories.length });
		const root = signIns.filter(({ user, how }) => user === 'root' && /password|keyboard/.test(how));
		if (root.length) found.push({ kind: 'root', list: root.slice(0, 5), count: root.reduce((sum, one) => sum + one.times, 0) });
		const posts = attempts.filter((one) => one.guessing).sort((a, b) => b.posts - a.posts);
		if (posts.length) found.push({ kind: 'posts', list: posts.slice(0, 5).map(({ from, posts: n, page }) => ({ from, posts: n, page })), count: posts.length });
		const broken = errors.filter(({ status }) => status >= 500);
		const brokenCount = broken.reduce((sum, one) => sum + one.count, 0);
		if (brokenCount >= 20 || (brokenCount && brokenCount / web.count > 0.01)) found.push({ kind: 'broken', list: broken.slice(0, 5), count: brokenCount, share: brokenCount / web.count });
		if (answered.length > real.length) found.push({ kind: 'same', list: answered.slice(real.length, real.length + 3), count: answered.length - real.length });
		const tried = attempts.filter((one) => one.attempts);
		if (tried.length) {
			const aims = new Map<Aim, number>();
			for (const one of tried) for (const [aim, n] of Object.entries(one.aims) as [Aim, number][]) aims.set(aim, (aims.get(aim) ?? 0) + n);
			found.push({ kind: 'attempts', aims: [...aims].sort((a, b) => b[1] - a[1]), count: tried.reduce((sum, one) => sum + one.attempts, 0), from: tried.length });
		}
		if (failed >= FAILURES) found.push({ kind: 'failures', list: knocks.slice(0, 5), count: failed });
		const scanners = web.scanners.top(10);
		if (scanners.length) found.push({ kind: 'scanners', list: scanners.map(([name, { count }]) => `${name} × ${count}`), count: scanners.reduce((sum, [, { count }]) => sum + count, 0) });
		return found;
	}

	// ── Lines ─────────────────────────────────────────────────────

	/** The lines that fit, the first `most` of them, and how many there are. */
	async find({ text, only }: Wanted, most: number, { progress, signal }: Hooks): Promise<{ lines: FoundLine[]; count: number }> {
		const words = [...text.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)].map((match) => match[1] ?? match[2]!);
		const lines: FoundLine[] = [];
		let count = 0;
		const size = this.sources.reduce((sum, { blob }) => sum + blob.size, 0) || 1;
		let before = 0;
		for (const [file, { blob, packed, format: id, year }] of this.sources.entries()) {
			const reader = new Reader(year);
			const { read } = reader.formats.find((one) => one.id === id)!;
			let number = 0;
			await eachLine(
				blob,
				packed,
				(block, from, to) => {
					number++;
					const line = block.slice(from, to);
					if (words.length) {
						const low = line.toLowerCase();
						if (!words.every((word) => low.includes(word))) {
							// The names of the columns are needed for what comes after them.
							if (id === 'w3c' && block.charCodeAt(from) === 35) read(line, 0, line.length);
							return;
						}
					}
					const found = describe(read(line, 0, line.length), reader);
					if (only && !found.is.includes(only)) return;
					count++;
					if (lines.length < most) lines.push({ file, number, text: own(line.slice(0, 2000)), status: found.status, aim: found.aim });
				},
				{ signal, progress: (part) => progress?.((before + part * blob.size) / size) }
			);
			before += blob.size;
		}
		return { lines, count };
	}

	/**
	 * Addresses to block. A list for a firewall is better one too short than one too long. So it leaves out those at home,
	 * those that somebody signs in from, search engines, and whoever mostly asked for ordinary pages: that can be the
	 * owner, or an office with one stranger in it.
	 */
	blockList({ from, least, as }: { from: 'attempts' | 'failures'; least: number; as: 'plain' | 'nginx' | 'ufw' }): { text: string; count: number; left: number } {
		const trusted = new Set(this.ssh.tries.filter((one) => one.worked).map((one) => one.from));
		const all: [address: string, all: number, hostile: number, asked: number][] =
			from === 'attempts'
				? [...this.web.visitors.all].map(([address, { attempts, posts, guessing, hostile, count }]) => [address, attempts + (guessing ? posts : 0), hostile[0] + (guessing ? hostile[1] : 0), count])
				: [...tally(this.ssh.tries)].map(([address, n]) => [address, n, n, n]);
		const many = all.filter(([, n]) => n >= least).sort((a, b) => b[1] - a[1]);
		const good = many.filter(([address, , hostile, asked]) => {
			const key = parseAddress(address);
			return key !== undefined && scopeOf(key) === 'public' && !trusted.has(address) && hostile >= least && hostile * 10 >= asked;
		});
		// "prepend" also puts a rule for IPv6 first. "insert 1" refuses that when there are rules for IPv4.
		const line = { plain: (address: string) => address, nginx: (address: string) => `deny ${address};`, ufw: (address: string) => `ufw prepend deny from ${address}` }[as];
		return { text: good.map(([address]) => `${line(address)}\n`).join(''), count: good.length, left: many.length - good.length };
	}
}

export interface Wanted {
	/** All of these words are in the line. Words in quotes stay together. */
	text: string;
	only: '' | 'attempts' | 'answered' | 'errors' | 'broken' | 'worked' | 'failed' | 'strange';
}
export interface FoundLine {
	file: number;
	/** Counted from 1, without empty lines. */
	number: number;
	text: string;
	status: number;
	aim?: Aim;
}
function describe(what: number, reader: Reader): { is: string[]; status: number; aim?: Aim } {
	if (what === NOT) return { is: ['strange'], status: 0 };
	if (what !== READ) return { is: [], status: 0 };
	if (reader.line.kind === 'ssh') return { is: /^Accepted | auth succeeded for /.test(reader.line.message) ? ['worked'] : /^(?:message repeated \d+ times: \[ ?)?(?:Failed |Invalid user|Bad password|Login attempt for nonexistent)|(?:invalid|authenticating) user /.test(reader.line.message) ? ['failed'] : [], status: 0 };
	const { path, method, agent, status } = reader.line;
	const aim = aimWith(aimOf(path, method), method, path, status) ?? (isScanner(agent) ? 'program' : undefined);
	const attempt = aim && aim !== 'password';
	return { is: [attempt ? 'attempts' : '', attempt && aim !== 'signIn' && aim !== 'program' && answerOf(status) === 'yes' ? 'answered' : '', status >= 400 ? 'errors' : '', status >= 500 ? 'broken' : ''], status, aim: aim === 'password' ? 'signIn' : aim };
}

/** Failures by address. */
function tally(tries: readonly SshTry[]): Map<string, number> {
	const all = new Map<string, number>();
	for (const one of tries) if (!one.worked) all.set(one.from, (all.get(one.from) ?? 0) + one.times);
	return all;
}

function signInLists(tries: readonly SshTry[], stories: Guessed[]): { knocks: KnockRow[]; users: UserRow[]; signIns: SignInRow[] } {
	const from = new Map<string, KnockRow & { seen: Set<string> }>();
	const users = new Map<string, UserRow & { seen: Set<string> }>();
	const signIns = new Map<string, SignInRow>();
	const after = new Map(stories.map((one) => [`${one.time} ${one.user} ${one.from}`, one.failures]));
	for (const one of tries) {
		let knock = from.get(one.from);
		if (!knock) from.set(one.from, (knock = { from: one.from, failed: 0, worked: 0, users: 0, names: [], first: one.time, last: one.time, seen: new Set() }));
		let user = users.get(one.user);
		if (!user) users.set(one.user, (user = { user: one.user, failed: 0, worked: 0, from: 0, unknown: false, seen: new Set() }));
		knock.last = one.time;
		if (one.worked) {
			knock.worked += one.times;
			user.worked += one.times;
			const failures = after.get(`${one.time} ${one.user} ${one.from}`) ?? 0;
			// The same person from the same place every morning is one row.
			const key = failures ? `${one.time} ${one.user} ${one.from}` : `${one.user} ${one.from} ${one.how} ${one.key}`;
			const row = signIns.get(key);
			if (row) {
				row.times += one.times;
				row.time = one.time;
			} else signIns.set(key, { time: one.time, user: one.user, from: one.from, how: one.how, key: one.key, times: one.times, after: failures });
			continue;
		}
		knock.failed += one.times;
		user.failed += one.times;
		user.unknown ||= one.unknown;
		if (knock.seen.size < 10_000) knock.seen.add(one.user);
		if (knock.names.length < 6 && !knock.names.includes(one.user)) knock.names.push(one.user);
		if (user.seen.size < 10_000) user.seen.add(one.from);
	}
	const bare = <T extends { seen: Set<string> }>({ seen: _, ...rest }: T) => rest;
	return {
		knocks: [...from.values()].filter((one) => one.failed).map((one) => ({ ...bare(one), users: one.seen.size })).sort((a, b) => b.failed - a.failed),
		users: [...users.values()].filter((one) => one.failed).map((one) => ({ ...bare(one), from: one.seen.size })).sort((a, b) => b.failed - a.failed),
		signIns: [...signIns.values()].sort((a, b) => b.after - a.after || b.time - a.time)
	};
}
export { Tally };
