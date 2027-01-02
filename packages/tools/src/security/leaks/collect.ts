/** Puts what was found together: one entry for each secret, with all the places where it is. */
import type { UiMessage } from '@tiffin/core';
import type { Commit } from './git';
import type { Leak, Weight } from './scan';

export interface Place {
	path: string;
	line: number;
	/** The line around the secret. Other secrets in it are masked already. */
	before: string;
	after: string;
	/** What it's called there. */
	name?: string;
	/** The first commit that has it here. */
	commit?: Commit;
	/** It's only in old versions. */
	old?: boolean;
}
export interface Secret {
	rule: string;
	title: UiMessage;
	weight: Weight;
	value: string;
	note?: UiMessage;
	places: Place[];
	/** Not all places are kept when there are very many. */
	count: number;
}

const MOST_SECRETS = 5000;
const MOST_PLACES = 100;
const UTF8 = new TextDecoder();

/** Found by what's around it, so it can be a password that somebody made up of words. */
const MADE_UP = /^(?:generic-(?:password|credential-uri)|curl-auth-user|kubernetes-secret-yaml)$/;
/**
 * Enough of a secret to recognise it, and not enough to use it: the signs that a service puts in front of all its keys, or
 * the first four of a long one. Of a password, nothing.
 */
export function masked({ rule, value }: Pick<Secret, 'rule' | 'value'>, hidden = '•••••'): string {
	if (MADE_UP.test(rule)) return hidden;
	if (value.startsWith('-----')) return `${value.slice(0, value.indexOf('-----', 5) + 5)} ${hidden}`;
	const start = rule === 'generic-api-key' ? '' : (/^(?:[A-Za-z]{2,8}\d{0,2}[_-]){1,3}/.exec(value.slice(0, 16))?.[0] ?? '');
	return `${start.length && value.length > start.length + 12 ? start : value.length >= 20 ? value.slice(0, 4) : ''}${hidden}`;
}

export class Collector {
	private readonly secrets = new Map<string, Secret>();
	private readonly places = new Map<string, Place>();
	/** There are more than anybody can look through. */
	full = false;

	get found(): number {
		return this.secrets.size;
	}

	/** Adds what's in one file, or in an old version of it. Of a part of a large file, only what starts between `from` and `to`. */
	add(leaks: Leak[], bytes: Uint8Array, path: string, { commit, line = 1, from = 0, to = Infinity }: { commit?: Commit; line?: number; from?: number; to?: number } = {}): void {
		let at = 0;
		for (const leak of leaks) {
			if (leak.start < from || leak.start >= to) continue;
			for (; at < leak.start; at++) if (bytes[at] === 10) line++;
			const value = UTF8.decode(bytes.subarray(leak.start, leak.end));
			const key = `${leak.rule}\n${value}`;
			let secret = this.secrets.get(key);
			if (!secret) {
				if (this.secrets.size >= MOST_SECRETS) {
					this.full = true;
					continue;
				}
				secret = { rule: leak.rule, title: leak.title, weight: leak.weight, value, ...(leak.note && { note: leak.note }), places: [], count: 0 };
				this.secrets.set(key, secret);
			}
			// The same key in a test and in the program is as serious as in the program.
			if (leak.weight > secret.weight) Object.assign(secret, { weight: leak.weight, title: leak.title, note: leak.note });
			const spot = `${key}\n${path}`;
			const known = this.places.get(spot);
			if (commit && known) {
				if (!known.commit || commit.time < known.commit.time) known.commit = commit;
				continue;
			}
			secret.count++;
			if (secret.places.length >= MOST_PLACES) continue;
			const place: Place = { path, line, ...around(leak, leaks, bytes), ...(leak.name && { name: leak.name }), ...(commit && { commit, old: true }) };
			secret.places.push(place);
			if (!known) this.places.set(spot, place);
		}
	}

	/** The most serious first, and what's in the files of today before what's only in old versions. */
	list(): Secret[] {
		const old = (s: Secret) => Number(s.places.every((p) => p.old));
		return [...this.secrets.values()].sort((a, b) => b.weight - a.weight || old(a) - old(b) || a.places[0]!.path.localeCompare(b.places[0]!.path) || a.places[0]!.line - b.places[0]!.line);
	}
}

/** The rest of the line, or as much of it as helps. */
function around(leak: Leak, leaks: Leak[], bytes: Uint8Array): { before: string; after: string } {
	const part = (from: number, to: number) => {
		let text = '';
		let at = from;
		for (const other of leaks) {
			if (other === leak || other.end <= from || other.start >= to) continue;
			text += `${UTF8.decode(bytes.subarray(at, Math.max(at, other.start)))}•••••`;
			at = Math.max(at, other.end);
		}
		return (text + UTF8.decode(bytes.subarray(at, Math.max(at, to)))).replace(/\uFFFD/g, '').replace(/[\0-\x1f\x7f]+/g, ' ');
	};
	const from = Math.max(bytes.lastIndexOf(10, leak.start - 1) + 1, leak.start - 80);
	const end = bytes.indexOf(10, leak.end);
	const to = Math.min(end < 0 ? bytes.length : end, leak.end + 60);
	return { before: part(from, leak.start).trimStart(), after: part(leak.end, to).trimEnd() };
}
