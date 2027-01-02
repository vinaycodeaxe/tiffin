/** Password hashes take long on purpose, and some need a lot of memory. So they're made and checked in a worker. */
import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { readHash } from '@tiffin/tools/security/hashes/check';
import { makeHash, SETTINGS, type Kind, type Order } from '@tiffin/tools/security/hashes/make';
import type { WorkContext } from '../work.js';

export interface Answer {
	/** What kind of hash it is, with its settings. */
	name: string;
	good: boolean;
	notes: UiMessage[];
	/** Null when it can't be told. */
	fits: boolean | null;
}

const LITTLE_MEMORY = uiLabel('This device doesn’t have enough memory for this.');

async function timed(password: string, order: Order) {
	const start = performance.now();
	try {
		const hash = await makeHash(password, order);
		return { hash, ms: performance.now() - start };
	} catch (error) {
		if (error instanceof ToolError) throw error;
		throw new ToolError(
			'This device doesn’t have enough memory for this setting. Take one with less.'
		);
	}
}
export const make = ({ password, order }: { password: string; order: Order }) =>
	timed(password, order);

/** How long each setting of a method takes here. */
export async function measure({ kind }: { kind: Kind }, ctx: WorkContext) {
	const times: { id: string; ms: number | null }[] = [];
	// The first time includes loading, so it doesn't count.
	await timed('x', { kind, setting: SETTINGS[kind].at(-1)!.id }).catch(() => undefined);
	for (const { id } of SETTINGS[kind]) {
		const ms = await timed('password', { kind, setting: id }).then(
			(r) => r.ms,
			() => null
		);
		times.push({ id, ms });
		ctx.progress(times.length / SETTINGS[kind].length);
	}
	return times;
}

export async function check({
	password,
	hash
}: {
	password: string;
	hash: string;
}): Promise<Answer> {
	const { name, good, note, hint, fits } = readHash(hash);
	if (!password) throw new ToolError('Enter a password first.');
	const notes = [note, hint?.(password)].filter((n) => n !== undefined);
	try {
		return { name, good, notes, fits: fits ? await fits(password) : null };
	} catch (error) {
		const { detail } = error instanceof ToolError ? error : new ToolError(LITTLE_MEMORY);
		return { name, good, notes: [...notes, detail], fits: null };
	}
}
