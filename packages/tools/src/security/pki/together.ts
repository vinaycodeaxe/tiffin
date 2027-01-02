/** Which keys, requests and certificates belong together: those with the same public key. */
import { ToolError, type UiMessage } from '@tiffin/core';
import { certificateError, readCertificates, titleOf, type Certificate } from '../certificate';
import { hex, inside, readNode, SEQUENCE } from '../der';
import { Locked, named, PRIVATE_BLOCK, readKey, type KeyPair } from './keys';

export interface Piece {
	kind: 'key' | 'request' | 'certificate';
	/** Whom a certificate or request names. Keys don't say. */
	title: string;
	/** The name of the file, where there's one. */
	file: string;
	/** The same for all that belong together. Empty for a key that couldn't be read. */
	id: string;
	/** An authority's own certificate. It's there to prove another one, so it has no key here. */
	authority: boolean;
	problem?: UiMessage;
	/** It needs a passphrase, or another one. */
	locked?: boolean;
	/** What it is itself: a key that could be opened, or the bytes of a certificate or request. */
	key?: KeyPair;
	der?: Uint8Array;
}

const KEYS = new RegExp(PRIVATE_BLOCK, 'g');
const MOST = 50;

export async function readPieces(inputs: { file: string; data: string | Uint8Array }[], passphrase: string): Promise<Piece[]> {
	const pieces: Piece[] = [];
	const secret = async (file: string, data: string | Uint8Array) => {
		const base = { kind: 'key' as const, title: '', file, authority: false };
		try {
			const key = await readKey(data, passphrase);
			pieces.push({ ...base, id: hex(key.public, ''), key });
		} catch (error) {
			pieces.push({ ...base, id: '', problem: certificateError(error), locked: error instanceof Locked || (!!passphrase && error instanceof ToolError) });
		}
	};
	for (const { file, data } of inputs) {
		const text = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data);
		const keys = [...text.matchAll(KEYS)].slice(0, MOST);
		for (const [block] of keys) await secret(file, block);
		if (!keys.length && typeof data !== 'string' && isKey(data)) {
			await secret(file, data);
			continue;
		}
		const rest = text.replace(KEYS, '');
		if (keys.length && !rest.includes('-----BEGIN')) continue;
		for (const item of readCertificates(typeof data === 'string' || keys.length ? rest : data).items.slice(0, MOST)) pieces.push(piece(item, file));
	}
	return pieces;
}
const piece = (item: Certificate, file: string): Piece => ({ kind: item.kind, title: titleOf(item), file, id: hex(named(item.key.der), ''), authority: item.ca === true, der: item.der });
/** A key as bytes starts with a small number, or with how it's locked. A certificate has a longer part there. */
function isKey(data: Uint8Array): boolean {
	try {
		const [first, second, third] = inside(readNode(data), SEQUENCE);
		return (first?.tag === 2 && (second?.tag === SEQUENCE ? third?.tag === 4 : second?.tag === 2 || second?.tag === 4)) || (first?.tag === SEQUENCE && second?.tag === 4 && !third);
	} catch {
		return false;
	}
}

export type Verdict = 'all' | 'some' | 'none' | 'alone';
/** An authority's certificate only counts when its key is here, or when there's no other. */
export function judge(pieces: Piece[]): Verdict {
	const known = pieces.filter((p) => p.id);
	const keys = known.filter((p) => p.kind === 'key');
	const papers = known.filter((p) => p.kind !== 'key' && (!p.authority || keys.some((k) => k.id === p.id)));
	const list = [...keys, ...(papers.length ? papers : known.filter((p) => p.authority))];
	if (list.length < 2) return 'alone';
	const groups = new Map<string, number>();
	for (const { id } of list) groups.set(id, (groups.get(id) ?? 0) + 1);
	if (groups.size === 1) return 'all';
	return [...groups.values()].some((n) => n > 1) ? 'some' : 'none';
}

/** A key with its certificate, and those of authorities after it, for one file with all of them. */
export function keyAndCertificate(pieces: Piece[]): { key: KeyPair; certificates: Uint8Array[]; title: string } | null {
	for (const { key, id } of pieces) {
		const own = key && pieces.find((p) => p.kind === 'certificate' && p.id === id);
		if (own) return { key, certificates: [own, ...pieces.filter((p) => p.authority && p.id !== id)].map((p) => p.der!), title: own.title };
	}
	return null;
}
