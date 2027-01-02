/** Counts what a web server's log is made of, one request after another. */
import { aimOf, aimWith, answerOf, isHelper, isScanner, type Aim } from './attempts';
import type { Hit } from './formats';
import { own } from './lines';
import { sane } from '../when';

/** Different addresses, pages and programs that are counted one by one. Rare ones make room when there are more. */
const MOST = 200_000;
/** Letters of a name or an address that are kept. Strangers choose them, and can send very many. */
const LONGEST = 1000;
/** So many passwords within a day from one address are more than a mistyped one. */
const GUESSING = 10;
const DAY = 86_400_000;

/** Counts by name. When there are too many names, those that came only once or twice are given up. */
export class Tally<T extends { count: number }> {
	readonly all = new Map<string, T>();
	/** Names were given up, so the smallest counts can be too low. */
	rough = false;
	constructor(
		private readonly make: () => T,
		private readonly most = MOST
	) {}
	of(name: string): T {
		if (name.length > LONGEST) name = name.slice(0, LONGEST);
		let one = this.all.get(name);
		if (!one) {
			if (this.all.size >= this.most) this.prune();
			this.all.set(own(name), (one = this.make()));
		}
		return one;
	}
	private prune(): void {
		this.rough = true;
		for (let least = 1; this.all.size > this.most * 0.7; least *= 2) for (const [name, { count }] of this.all) if (count <= least) this.all.delete(name);
	}
	top(most = Infinity): [string, T][] {
		return [...this.all].sort((a, b) => b[1].count - a[1].count).slice(0, most);
	}
}

export interface Page {
	count: number;
	bytes: number;
	/** Answers that say something went wrong: 400 and up. */
	bad: number;
}
export interface Visitor {
	count: number;
	bytes: number;
	first: number;
	last: number;
	/** What somebody from here was after, each as often as it was asked for. */
	aims: Partial<Record<Aim, number>>;
	attempts: number;
	/** Attempts that the server answered with success. */
	answered: number;
	/** Passwords that were sent, and the page the last one went to. */
	posts: number;
	page: string;
	/** Many of them within a day. */
	guessing: boolean;
	/** Attempts and passwords without those of search engines and of WordPress' own apps, as far as they say so. */
	hostile: [attempts: number, posts: number];
}
/** An attempt that the server answered with success. */
export interface Answered {
	time: number;
	from: string;
	method: string;
	path: string;
	status: number;
	/** -1 when the log doesn't say. */
	size: number;
	aim: Aim;
	/** As it's in the log. */
	line: string;
	file: number;
	/** Files with other names that were asked for and got an answer of exactly this size. Then it's probably one page for everything. */
	same: number;
}
const MOST_ANSWERED = 2000;
/** These only mean something when the answer was a success. A sign-in page that answers is normal. */
const TELLING = new Set<Aim>(['files', 'backdoor', 'outside', 'command', 'database', 'script']);

const count = () => ({ count: 0 });

export class WebStats {
	count = 0;
	bytes = 0;
	start = Infinity;
	end = -Infinity;
	/** Requests and server errors in each minute. */
	readonly minutes = new Map<number, [all: number, bad: number]>();
	readonly statuses = new Map<number, number>();
	readonly pages = new Tally<Page>(() => ({ count: 0, bytes: 0, bad: 0 }));
	/** "404 /old-page" */
	readonly errors = new Tally(count);
	readonly visitors = new Tally<Visitor>(() => ({ count: 0, bytes: 0, first: Infinity, last: -Infinity, aims: {}, attempts: 0, answered: 0, posts: 0, page: '', guessing: false, hostile: [0, 0] }));
	readonly browsers = new Tally(count, 2000);
	readonly bots = new Tally(count, 2000);
	readonly scanners = new Tally(count, 2000);
	readonly answered: Answered[] = [];
	answeredCount = 0;
	private readonly sizes = new Map<number, Set<string>>();
	/** When the last passwords came, for each visitor who sent some. */
	private readonly recent = new WeakMap<Visitor, number[]>();
	private readonly agents = new Map<string, [kind: 'browsers' | 'bots' | 'scanners', name: string, helper: boolean]>();
	private readonly known = new Map<string, Aim | undefined>();

	add(hit: Hit, file: number, line: () => string): void {
		const { time, method, path, status } = hit;
		// Servers that listen to both kinds of addresses write the older kind like this.
		const from = hit.from.startsWith('::') ? hit.from.replace(/^::ffff:(?=\d+\.)/i, '') : hit.from;
		const size = Math.max(0, hit.size);
		const dated = sane(time);
		this.count++;
		this.bytes += size;
		if (dated) {
			if (time < this.start) this.start = time;
			if (time > this.end) this.end = time;
			const minute = Math.floor(time / 60_000);
			const now = this.minutes.get(minute);
			const broken = status >= 500 ? 1 : 0;
			if (now) {
				now[0]++;
				now[1] += broken;
			} else this.minutes.set(minute, [1, broken]);
		}
		this.statuses.set(status, (this.statuses.get(status) ?? 0) + 1);
		const mark = path.indexOf('?');
		const plain = mark < 0 ? path : path.slice(0, mark);
		const page = this.pages.of(plain);
		page.count++;
		page.bytes += size;
		if (status >= 400) {
			page.bad++;
			this.errors.of(`${status} ${plain}`).count++;
		}
		const visitor = this.visitors.of(from);
		visitor.count++;
		visitor.bytes += size;
		if (dated && time < visitor.first) visitor.first = time;
		if (dated && time > visitor.last) visitor.last = time;
		const said = hit.agent.length > 400 ? hit.agent.slice(0, 400) : hit.agent;
		let agent = this.agents.get(said);
		if (!agent) {
			if (this.agents.size > 50_000) this.agents.clear();
			this.agents.set(own(said), (agent = [...nameOf(said), isHelper(said)]));
		}
		this[agent[0]].of(agent[1]).count++;

		const key = method === 'POST' ? `POST ${path}` : path;
		let asked = this.known.get(key);
		if (!asked && !this.known.has(key)) {
			asked = aimOf(path, method);
			if (this.known.size > 50_000) this.known.clear();
			if (key.length < LONGEST) this.known.set(own(key), asked);
		}
		const aim = aimWith(asked, method, path, status) ?? (agent[0] === 'scanners' ? 'program' : undefined);
		if (!aim) return;
		if (!agent[2]) visitor.hostile[aim === 'password' ? 1 : 0]++;
		if (aim === 'password') return this.password(visitor, time, plain);
		visitor.attempts++;
		visitor.aims[aim] = (visitor.aims[aim] ?? 0) + 1;
		if (answerOf(status) !== 'yes' || !TELLING.has(aim)) return;
		// A .php file is run and not shown, so a page without content gave nothing away.
		if (aim === 'files' && method === 'GET' && hit.size >= 0 && size < 6 && /\.php$/i.test(plain)) return;
		visitor.answered++;
		this.answeredCount++;
		if (comparable(hit)) {
			const sizes = this.sizes.get(size) ?? this.sizes.set(size, new Set()).get(size)!;
			// The same file in many folders is no proof that it isn't there.
			if (sizes.size < 50) sizes.add(own(plain.replace(/\/$/, '').split('/').at(-1)!.slice(0, LONGEST)));
		}
		if (this.answered.length < MOST_ANSWERED) this.answered.push({ time, from: own(from), method, path: own(path.slice(0, 2000)), status, size: hit.size, aim, line: own(line().slice(0, 4000)), file, same: 0 });
	}
	private password(visitor: Visitor, time: number, page: string): void {
		visitor.posts++;
		if (visitor.page !== page) visitor.page = own(page.slice(0, LONGEST));
		const times = this.recent.get(visitor) ?? this.recent.set(visitor, []).get(visitor)!;
		times.push(time);
		if (times.length > GUESSING) times.shift();
		if (times.length === GUESSING && Math.abs(time - times[0]!) < DAY) visitor.guessing = true;
	}
	/** Once everything was read. */
	end_(): void {
		for (const one of this.answered) one.same = comparable(one) ? (this.sizes.get(one.size)?.size ?? 1) - 1 : 0;
	}
}
/** Without a size, or when only the head was asked for, nothing says that two answers were the same. */
const comparable = ({ method, size }: { method: string; size: number }): boolean => size > 0 && method !== 'HEAD';

const BROWSERS: [RegExp, string][] = [
	[/\bEdgA?\/|\bEdge\//, 'Edge'],
	[/\bOPR\/|\bOpera\b/, 'Opera'],
	[/SamsungBrowser\//, 'Samsung Internet'],
	[/\bFirefox\/|\bFxiOS\//, 'Firefox'],
	[/\b(?:Chrome|CriOS|Chromium)\//, 'Chrome'],
	[/\bVersion\/[\d.]+.*Safari\//, 'Safari'],
	[/\bMSIE |Trident\//, 'Internet Explorer']
];
/** What a program calls itself. Anybody can write anything there. */
export function nameOf(agent: string): ['browsers' | 'bots' | 'scanners', string] {
	if (!agent) return ['browsers', '–'];
	if (isScanner(agent)) return ['scanners', /^[\w .-]{2,40}/.exec(agent.replace(/^Mozilla\/5\.0 \(?(?:compatible;? ?)?/, ''))?.[0].trim() || agent.slice(0, 40)];
	const bot = /([\w.-]*(?:bot|crawl(?:er)?|spider|slurp|archiver|facebookexternalhit|monitor|preview)[\w-]*)/i.exec(agent);
	if (bot) return ['bots', bot[1]!.replace(/^[-.]+|[-.]+$/g, '')];
	for (const [looks, name] of BROWSERS) if (looks.test(agent)) return ['browsers', name];
	// curl/8.1, python-requests/2.31, and Mozilla/5.0 (compatible; Something/1.0)
	const own = agent.replace(/^Mozilla\/\d\.\d \((?:compatible;? ?)?/, '');
	return ['browsers', /^[\w .-]{2,40}/.exec(own)?.[0].trim() || own.slice(0, 40)];
}
