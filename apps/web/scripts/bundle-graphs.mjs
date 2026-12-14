// What each bundle carries, for the duplicate check in scripts/budget.mjs. Vite builds the pages and every
// worker separately, and they share no chunks: a package bundled into two of them ships twice, the service
// worker precaches it twice, and a session that uses both downloads it twice.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Written by bundleGraphs() during `pnpm build`. */
export const GRAPHS_FILE = join(
	dirname(fileURLToPath(import.meta.url)),
	'../.svelte-kit/tiffin/graphs.json'
);

/**
 * @typedef {{ build: string, file: string, packages: Record<string, number> }} ChunkInfo a chunk, the bundle
 *   it belongs to ('page', or 'worker:' and the worker's name) and about how many of its (minified) bytes
 *   each npm package takes
 * @typedef {{ name: string, builds: [string, number][] }} Duplicate a package and its bytes in each bundle,
 *   largest first
 */

/** @type {ChunkInfo[]} */
const chunks = [];

/** The npm package a module comes from, or null for Tiffin's own code and virtual modules. */
export function packageName(/** @type {string} */ id) {
	const file = id.replace(/^\0+/, '').replace(/\?.*$/s, '').replaceAll('\\', '/');
	const at = file.lastIndexOf('/node_modules/');
	if (at < 0) return null;
	const [first = '', second = ''] = file.slice(at + 14).split('/');
	return first.startsWith('@') ? `${first}/${second}` : first;
}

/**
 * Records the npm packages in every chunk of the build it's added to: to `plugins`, and with
 * `{ worker: true }` to `worker.plugins` (one instance per worker build).
 * @param {{ worker?: boolean }} [options]
 * @returns {import('vite').Plugin}
 */
export function bundleGraphs({ worker = false } = {}) {
	let server = false;
	return {
		name: 'tiffin-bundle-graphs',
		apply: 'build',
		configResolved(config) {
			server = !!config.build.ssr;
		},
		generateBundle(_options, bundle) {
			// Prerendering code never reaches browsers.
			if (server || this.environment?.config.consumer === 'server') return;
			const outputs = Object.values(bundle);
			const entry = outputs.find((o) => o.type === 'chunk' && o.isEntry);
			const build = worker ? `worker:${entry?.name ?? 'unknown'}` : 'page';
			for (const out of outputs) {
				if (out.type !== 'chunk') continue;
				/** @type {Record<string, number>} */
				const packages = {};
				let rendered = 0;
				for (const [id, m] of Object.entries(out.modules)) {
					rendered += m.renderedLength;
					const name = packageName(id);
					if (name && m.renderedLength > 0)
						packages[name] = (packages[name] ?? 0) + m.renderedLength;
				}
				// Module sizes are from before minification: share the chunk's final size out in proportion.
				const scale = rendered ? Buffer.byteLength(out.code) / rendered : 1;
				for (const name of Object.keys(packages))
					packages[name] = Math.round((packages[name] ?? 0) * scale);
				chunks.push({ build, file: out.fileName, packages });
			}
		},
		closeBundle() {
			if (server) return;
			mkdirSync(dirname(GRAPHS_FILE), { recursive: true });
			writeFileSync(GRAPHS_FILE, JSON.stringify(chunks, null, '\t'));
		}
	};
}

/**
 * npm packages bundled into more than one bundle with at least `min` bytes in a second one.
 * @param {ChunkInfo[]} list
 * @param {number} min
 * @returns {Duplicate[]}
 */
export function duplicatedPackages(list, min) {
	/** @type {Map<string, Map<string, number>>} */
	const byPackage = new Map();
	for (const c of list)
		for (const [name, bytes] of Object.entries(c.packages)) {
			const builds = byPackage.get(name) ?? new Map();
			builds.set(c.build, (builds.get(c.build) ?? 0) + bytes);
			byPackage.set(name, builds);
		}
	return [...byPackage]
		.map(([name, builds]) => ({
			name,
			builds: /** @type {[string, number][]} */ ([...builds].sort((a, b) => b[1] - a[1]))
		}))
		.filter((d) => (d.builds[1]?.[1] ?? 0) >= min)
		.sort((a, b) => (b.builds[1]?.[1] ?? 0) - (a.builds[1]?.[1] ?? 0));
}
