/** Who tried to sign in with SSH, and who managed to, from what the server wrote. */
import type { Try } from '../tries';
import type { Said } from './formats';
import { own } from './lines';
import { sane } from '../when';

export interface SshTry extends Try {
	times: number;
	/** password, publickey … */
	how: string;
	/** The key's fingerprint, when one was used. */
	key: string;
	/** There's no such account on the server. */
	unknown: boolean;
}

/** Tries that are kept one by one. After that, those of one minute, account and address are put together. */
const MOST = 1_000_000;

/*
 * Strangers choose the name, and can put an address into it: "x from 192.0.2.77 port 22 ssh2". So nothing but the server's
 * own words may come after the real one. Those are a key's kind and fingerprint.
 */
const FAILED = /^Failed (\S+) for (invalid user )?(.*) from (\S+) port (\d+)(?: ssh\d)?(?:: \S+ \S+)?(?: \[preauth\])?$/;
/** With a certificate or for a whole computer, the server adds names, which the stranger chose as well. */
const FAILED_LONGER = /^Failed (\S+) for (invalid user )?(.*?) from (\S+) port (\d+) ssh\d: (.*)$/;
// Here the name is that of an account on the server.
const ACCEPTED = /^Accepted (\S+) for (.*?) from (\S+) port (\d+)(?: ssh\d)?(?:: (.*))?/;
const INVALID = /^Invalid user (.*) from (\S+?)(?: port (\d+))?(?: \[preauth\])?$/;
const ENDED = /^(?:Connection (?:closed|reset)|Disconnected) (?:by|from) (invalid|authenticating) user (.*) (\S+) port (\d+)(?: \[preauth\])?$/;
const REPEATED = /^message repeated (\d+) times?: \[ ?(.*?)\]?$/;
const DROPBEAR_BAD = /^(?:Bad (?:PAM )?password attempt|Login attempt) for (nonexistent user )?(?:'(.*)' )?from (\S+):(\d+)$/;
const DROPBEAR_GOOD = /^(?:PAM )?(\S+) auth succeeded for '(.*?)'(?: with (?:key (?:\S+ )?|\S+ key )(\S+))? from (\S+):(\d+)$/;

export class SshStats {
	/** In the order of the log. */
	readonly tries: SshTry[] = [];
	start = Infinity;
	end = -Infinity;
	lines = 0;
	readonly minutes = new Map<number, [all: number, bad: number]>();
	/** Failures for each hour of the day, by the server's clock. */
	readonly hours = new Array<number>(24).fill(0);
	/** Connections that named somebody and have no failure yet. Some servers don't write one down. */
	private readonly open = new Map<string, { user: string; from: string; time: number; unknown: boolean }>();
	/** Connections whose failures were counted. */
	private readonly counted = new Set<string>();
	private readonly merged = new Map<string, SshTry>();

	add({ time, message }: Said): void {
		this.lines++;
		if (sane(time)) {
			if (time < this.start) this.start = time;
			if (time > this.end) this.end = time;
		}
		let times = 1;
		const repeated = REPEATED.exec(message);
		if (repeated) [times, message] = [Number(repeated[1]), repeated[2]!];
		const first = message.charCodeAt(0);
		let match: RegExpExecArray | null;
		// F, A, I, C or D
		if (first === 70 && (match = FAILED.exec(message) ?? FAILED_LONGER.exec(message))) {
			const [, how, unknown, user, address, port, more] = match;
			// With a second address in there, nobody can tell which one the server wrote.
			const from = more && / from \S+ port \d/.test(more) ? '–' : address;
			// Asking which ways there are to sign in isn't a try.
			if (how === 'none') return;
			const key = `${from}:${port}`;
			// Older servers say who it was without the port.
			this.open.delete(key) || this.open.delete(`${from}:`);
			this.note(key);
			this.put({ time, user: user!, from: from!, worked: false, times, how: how!, key: '', unknown: !!unknown });
		} else if (first === 65 && (match = ACCEPTED.exec(message))) {
			const [, how, user, from, port, key] = match;
			this.open.delete(`${from}:${port}`);
			this.put({ time, user: user!, from: from!, worked: true, times, how: how!, key: key ?? '', unknown: false });
		} else if (first === 73 && (match = INVALID.exec(message))) {
			const [, user, from, port] = match;
			const key = `${from}:${port ?? ''}`;
			if (!this.counted.has(key)) this.wait(key, { user: user!, from: from!, time, unknown: true });
		} else if ((first === 67 || first === 68) && (match = ENDED.exec(message))) {
			const [, kind, user, from, port] = match;
			const key = `${from}:${port}`;
			if (this.counted.has(key)) return;
			this.open.delete(key) || this.open.delete(`${from}:`);
			this.note(key);
			this.put({ time, user: user!, from: from!, worked: false, times: 1, how: '', key: '', unknown: kind === 'invalid' });
		} else if (first === 66 || first === 76) {
			match = DROPBEAR_BAD.exec(message);
			if (match) this.put({ time, user: match[2] ?? '–', from: match[3]!, worked: false, times, how: 'password', key: '', unknown: !!match[1] });
		} else if (message.includes(' auth succeeded for ') && (match = DROPBEAR_GOOD.exec(message))) this.put({ time, user: match[2]!, from: match[4]!, worked: true, times, how: match[1]!.toLowerCase(), key: match[3] ?? '', unknown: false });
	}
	private wait(key: string, one: { user: string; from: string; time: number; unknown: boolean }): void {
		if (this.open.size > 10_000) {
			const [oldest, left] = this.open.entries().next().value!;
			this.open.delete(oldest);
			this.give(left);
		}
		this.open.set(own(key), { ...one, user: own(one.user), from: own(one.from) });
	}
	private note(key: string): void {
		if (this.counted.size > 20_000) this.counted.clear();
		this.counted.add(own(key));
	}
	private give(one: { user: string; from: string; time: number; unknown: boolean }): void {
		this.put({ ...one, worked: false, times: 1, how: '', key: '' });
	}
	private put(one: SshTry): void {
		const minute = Math.floor(one.time / 60_000);
		if (sane(one.time)) {
			const now = this.minutes.get(minute);
			const bad = one.worked ? 0 : one.times;
			if (now) {
				now[0] += one.times;
				now[1] += bad;
			} else this.minutes.set(minute, [one.times, bad]);
			if (!one.worked) this.hours[new Date(one.time).getUTCHours()]! += one.times;
		}
		const user = own(one.user.slice(0, 200));
		if (this.tries.length >= MOST) {
			if (one.worked) return void this.tries.push({ ...one, user, from: own(one.from), key: own(one.key) });
			const key = `${minute} ${user} ${one.from}`;
			const before = this.merged.get(key);
			if (before) return void (before.times += one.times);
			if (this.merged.size > MOST) this.merged.clear();
			const copy = { ...one, user, from: own(one.from), key: '' };
			this.merged.set(key, copy);
			this.tries.push(copy);
			return;
		}
		this.tries.push({ ...one, user, from: own(one.from), how: one.how && own(one.how), key: own(one.key) });
	}
	/** Once everything was read: connections whose end isn't in the log. */
	end_(): void {
		for (const one of this.open.values()) this.give(one);
		this.open.clear();
		this.tries.sort((a, b) => a.time - b.time);
	}
}
