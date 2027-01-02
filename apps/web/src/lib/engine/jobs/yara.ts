/** YARA rules, and the files they run on. The rules stay in the worker, ready for the next file. */
import type { TFile } from '@tiffin/core';
import {
	compile,
	loadYara,
	type Matched,
	type Problem,
	type RuleSet
} from '@tiffin/tools/lib/yara';
import { openZip, zipLimits, type ListedZipFile, type OpenZip } from '@tiffin/tools/lib/zip';
import type { WorkContext } from '../work.js';

let rules: RuleSet | null = null;

const engine = (ctx: WorkContext) => loadYara((path) => ctx.assetUrl(path));

/** Gets the engine. It's apart from the other jobs, because a slow connection is no reason to stop them. */
export async function load(_: object, ctx: WorkContext): Promise<void> {
	await engine(ctx);
}

/** What's wrong with these rules. Without an error, they're the ones that run from now on. */
export async function check({ source }: { source: string }, ctx: WorkContext): Promise<Problem[]> {
	const yara = await engine(ctx);
	rules?.free();
	rules = null;
	const found = compile(yara, source);
	rules = found.rules;
	return found.problems;
}

interface Zip {
	/** Tells it apart from others of the same name. */
	id: number;
	file: TFile;
	password?: string;
}
let zip: (Omit<Zip, 'file'> & { open: OpenZip }) | undefined;

async function opened({ id, file, password }: Zip): Promise<OpenZip> {
	if (zip?.id === id && zip.password === password) return zip.open;
	await zip?.open.close();
	zip = undefined;
	const open = await openZip(file, zipLimits, password);
	zip = { id, password, open };
	return open;
}

/** The files in a ZIP. */
export const list = async (from: Zip): Promise<ListedZipFile[]> => (await opened(from)).files;

/** Fails if this password doesn't open the ZIP: its smallest file is read with it. */
export async function unlock(from: Zip): Promise<void> {
	const open = await opened(from);
	const [smallest] = open.files
		.filter(({ encrypted, size }) => encrypted && size)
		.sort((a, b) => a.size - b.size);
	if (smallest) await open.read(smallest.path);
}

/** Runs the rules on a file, or on one in a ZIP. `path` is the name they get to see. */
export async function scan({
	path,
	from
}: {
	path: string;
	from: TFile | (Zip & { inside: string });
}): Promise<Matched[]> {
	if (!rules) throw new Error('There are no rules to run.');
	const bytes =
		'inside' in from
			? await (await opened(from)).read(from.inside)
			: new Uint8Array(await from.blob.arrayBuffer());
	try {
		return rules.scan(path, bytes);
	} catch (error) {
		// The engine can't be used after a crash. This ends the worker, and the next file gets a new one.
		reportError(error);
		return new Promise(() => {});
	}
}
