import { readFileSync } from 'node:fs';

/** Vite's list of what it built for the browser. It's there once pages are prerendered. */
const LIST = '.svelte-kit/output/client/.vite/manifest.json';

let chunks: Record<string, { file: string; imports?: string[] }> | undefined;

/** The build's scripts for a module (the end of its path), with all that they import. */
export function scriptsOf(module: string): string[] {
	chunks ??= JSON.parse(readFileSync(LIST, 'utf8')) as NonNullable<typeof chunks>;
	const id = Object.keys(chunks).find((path) => path.endsWith(module));
	if (!id) throw new Error(`${LIST} has no ${module}`);
	const found = new Set([id]);
	for (const path of found) for (const next of chunks[path]!.imports ?? []) found.add(next);
	return [...found].map((path) => chunks![path]!.file);
}
