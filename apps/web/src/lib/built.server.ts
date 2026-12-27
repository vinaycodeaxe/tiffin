import { readFileSync } from 'node:fs';

/** Vite's list of what it built for the browser. It's there once pages are prerendered. */
const LIST = '.svelte-kit/output/client/.vite/manifest.json';

interface Chunk {
	file: string;
	css?: string[];
	imports?: string[];
	dynamicImports?: string[];
}

let chunks: Record<string, Chunk> | undefined;

/** What the build made of a module (the end of its path, or a test for it), with all that it imports. */
function chunksOf(module: string | ((chunk: Chunk) => boolean | undefined)): Chunk[] {
	const all = (chunks ??= JSON.parse(readFileSync(LIST, 'utf8')) as Record<string, Chunk>);
	const id = Object.keys(all).find((path) =>
		typeof module === 'string' ? path.endsWith(module) : module(all[path]!)
	);
	if (!id) throw new Error(`${LIST} has no ${String(module)}`);
	const found = new Set([id]);
	for (const path of found) for (const next of all[path]!.imports ?? []) found.add(next);
	return [...found].map((path) => all[path]!);
}

/** The build's scripts for a module (the end of its path), with all that they import. */
export const scriptsOf = (module: string): string[] => chunksOf(module).map(({ file }) => file);

/**
 * The scripts and styles of a module that a page loads on demand (its whole path), and of those that it loads in turn.
 * What the page itself brings along isn't among them.
 */
export function filesFor(module: string, ...next: string[]): string[] {
	const files = (list: Chunk[]) => list.flatMap(({ file, css = [] }) => [file, ...css]);
	const there = new Set(files(chunksOf((chunk) => chunk.dynamicImports?.includes(module))));
	const wanted = new Set([module, ...next].flatMap((name) => files(chunksOf(name))));
	return [...wanted].filter((file) => !there.has(file));
}
