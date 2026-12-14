// Copyleft components that ship (README → Licences): their declarations in src/lib/copyleft.json, what
// each build actually ships (recorded by shippedPackages() below and scripts/copy-vendor.mjs), and the rules
// that scripts/check-licenses.mjs applies to them (copyleftProblems()).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentTypes } from './security.config.js';
import declarations from './src/lib/copyleft.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../..').replaceAll('\\', '/') + '/';

/** What the last build bundled into the client and its workers (shippedPackages()). */
export const SHIPPED_FILE = join(here, '.svelte-kit/tiffin/shipped.json');
/** The packages scripts/copy-vendor.mjs copied files from into /vendor. */
export const VENDORED_FILE = join(here, '.svelte-kit/tiffin/vendored.json');

/**
 * A copyleft component that ships, with its source (src/lib/copyleft.json).
 * @typedef {object} Declaration
 * @property {string} name the component, e.g. "eSpeak NG"
 * @property {string} [in] the npm package and exact version that ships it (itself, or a package that bundles
 *   it), e.g. "phonemizer@1.2.1"
 * @property {string} [pack] instead of `in`: the id of a model or engine pack in packages/tools/src/ai/packs.json
 * @property {string} license its SPDX licence
 * @property {string} source its source code at the shipped version: an https URL pinned to a version tag or a
 *   commit, or a file in this repository
 * @property {string} [build] like `source`: how that source became the shipped files, when that isn't part of
 *   the source itself (build scripts, a fork)
 * @property {string[]} [patches] our changes to it, as repository files (e.g. pnpm's patches/*.patch)
 * @property {string} [note]
 */

/**
 * @typedef {{ name: string, version: string, license: string }} Package
 * @typedef {{ file: string, worker: boolean, app: boolean, packages: string[] }} Chunk a chunk with copyleft
 *   or declared packages (`name@version`): whether it belongs to a worker, and whether Tiffin's own code is in it
 * @typedef {{ packages: Package[], chunks: Chunk[] }} Shipped
 */

const choices = (/** @type {string} */ license) => license.split(/\s+OR\s+/);
/** Licences that come with the right to the source (GPL, LGPL, AGPL, MPL, EPL, EUPL, CDDL). */
export const isCopyleft = (license = '') =>
	choices(license).every((c) => /\b(?:AGPL|GPL|LGPL|MPL|EPL|EUPL|CDDL)\b/i.test(c));
/** GPL and AGPL, which extend to the whole program they're part of. */
export const isStrongCopyleft = (license = '') =>
	choices(license).every((c) => /\b(?:AGPL|GPL)\b/i.test(c));
const isLgpl = (license = '') => choices(license).every((c) => /\bLGPL\b/i.test(c));

/** An https URL pinned to a version (tag, release, tarball) or a commit, rather than a moving branch. */
export function pinned(url = '') {
	if (!URL.canParse(url)) return false;
	const u = new URL(url);
	const path = decodeURIComponent(u.pathname + u.search);
	if (u.protocol !== 'https:') return false;
	if (
		/\/(?:tree|blob|raw|src|commits)\/(?:main|master|trunk|develop|HEAD)(?:\/|$)|\/latest(?:\/|$)/i.test(
			path
		)
	)
		return false;
	return /\b[0-9a-f]{40}\b/i.test(path) || /\d+\.\d+/.test(path);
}

/** A `source` or `build` that's a file in this repository rather than a URL. */
export const isRepoFile = (/** @type {string} */ ref) => !/^[a-z][a-z\d+.-]*:/i.test(ref);

/**
 * The repository files declarations point to (patches, and a `source` or `build` that isn't a URL). This
 * repository is private, so the build publishes each at `path` (scripts/copy-vendor.mjs) for the About page.
 * @param {Declaration[]} list
 */
export function publishedFiles(list) {
	/** @type {{ name: string, file: string, path: string }[]} */
	const files = [];
	const add = (
		/** @type {Declaration} */ d,
		/** @type {string} */ kind,
		/** @type {string} */ file
	) => files.push({ name: d.name, file, path: `/licenses/${kind}/${file.split('/').pop()}` });
	for (const d of list) {
		for (const file of d.patches ?? []) add(d, 'patches', file);
		if (d.source && isRepoFile(d.source)) add(d, 'source', d.source);
		if (d.build && isRepoFile(d.build)) add(d, 'build', d.build);
	}
	return files;
}

/** @typedef {{ name?: string, version?: string, license?: unknown, licenses?: unknown }} PackageJson */

/** The licence a package.json declares, including the old object and array forms. */
export function licenseOf(/** @type {PackageJson} */ pkg) {
	/** @returns {string} */
	const id = (/** @type {unknown} */ l) =>
		typeof l === 'string'
			? l
			: l && typeof l === 'object' && 'type' in l && typeof l.type === 'string'
				? l.type
				: 'UNKNOWN';
	const l = pkg.license ?? pkg.licenses;
	return Array.isArray(l) ? l.map(id).join(' OR ') : id(l);
}

/** @returns {Declaration[]} */
export const readDeclarations = () => declarations;

/** @type {Map<string, Package | null>} */
const packageCache = new Map();
const plainId = (/** @type {string} */ id) =>
	id.replace(/^\0+/, '').replace(/\?.*$/s, '').replaceAll('\\', '/');

/** The npm package a module or asset comes from, or null for Tiffin's own and virtual modules. */
function packageOf(/** @type {string} */ id) {
	const file = plainId(id);
	const at = file.lastIndexOf('/node_modules/');
	if (at < 0) return null;
	const [first = '', second = ''] = file.slice(at + 14).split('/');
	const name = first.startsWith('@') ? `${first}/${second}` : first;
	const dir = file.slice(0, at + 14) + name;
	if (!packageCache.has(dir)) {
		const json = join(dir, 'package.json');
		const pkg = existsSync(json)
			? /** @type {PackageJson} */ (JSON.parse(readFileSync(json, 'utf8')))
			: null;
		packageCache.set(
			dir,
			pkg && { name: pkg.name ?? name, version: pkg.version ?? '0.0.0', license: licenseOf(pkg) }
		);
	}
	return packageCache.get(dir) ?? null;
}

const isAppModule = (/** @type {string} */ id) => {
	const file = plainId(id);
	return file.startsWith(repoRoot) && !file.includes('/node_modules/');
};

/** @type {Map<string, Package>} */
const bundled = new Map();
/** @type {Chunk[]} */
const chunks = [];

/**
 * Records which npm packages the client and worker bundles ship, and the chunks that copyleft (or declared)
 * packages land in, in SHIPPED_FILE for scripts/check-licenses.mjs. Add it to `plugins` and, with
 * `{ worker: true }`, to `worker.plugins`.
 * @param {{ worker?: boolean }} [options]
 * @returns {import('vite').Plugin}
 */
export function shippedPackages({ worker = false } = {}) {
	let server = false;
	const declared = new Set(readDeclarations().map((d) => d.in));
	return {
		name: 'tiffin-shipped-packages',
		apply: 'build',
		configResolved(config) {
			server = !!config.build.ssr;
		},
		generateBundle(_options, bundle) {
			// Prerendering code never reaches browsers.
			if (server || this.environment?.config.consumer === 'server') return;
			for (const out of Object.values(bundle)) {
				// Modules tree-shaking left code of, and the source files of assets.
				const ids =
					out.type === 'chunk'
						? Object.entries(out.modules)
								.filter(([, m]) => m.renderedLength > 0)
								.map(([id]) => id)
						: (out.originalFileNames ?? []);
				/** @type {Set<string>} */
				const keys = new Set();
				let app = false;
				for (const id of ids) {
					const pkg = packageOf(id);
					if (!pkg) app ||= isAppModule(id);
					else {
						const key = `${pkg.name}@${pkg.version}`;
						bundled.set(key, pkg);
						keys.add(key);
					}
				}
				const packages = [...keys].filter(
					(k) => declared.has(k) || isCopyleft(bundled.get(k)?.license)
				);
				if (out.type === 'chunk' && packages.length)
					chunks.push({ file: out.fileName, worker, app, packages });
			}
		},
		closeBundle() {
			mkdirSync(dirname(SHIPPED_FILE), { recursive: true });
			writeFileSync(
				SHIPPED_FILE,
				JSON.stringify({ packages: [...bundled.values()], chunks }, null, '\t')
			);
		}
	};
}

/**
 * Everything that keeps the build from offering the source of every copyleft component it ships; empty when
 * it's compliant.
 * @param {object} o
 * @param {Declaration[]} o.declarations src/lib/copyleft.json
 * @param {Shipped} o.shipped what the build bundles (SHIPPED_FILE)
 * @param {Package[]} o.vendored what it copies into /vendor (VENDORED_FILE)
 * @param {{ id: string, license: string }[]} o.packs packages/tools/src/ai/packs.json
 * @param {Record<string, string>} o.patched pnpm's patchedDependencies: "name@version" or "name" → patch file
 * @param {(path: string) => boolean} o.exists whether a repository file exists
 * @returns {string[]}
 */
export function copyleftProblems({ declarations, shipped, vendored, packs, patched, exists }) {
	/** @type {string[]} */
	const problems = [];
	const ships = new Map(
		[...shipped.packages, ...vendored].map((p) => [`${p.name}@${p.version}`, p])
	);
	const where = 'apps/web/src/lib/copyleft.json';

	for (const d of declarations) {
		const what = `${d.name || '(unnamed)'} (${d.in ?? `pack ${d.pack}`})`;
		if (!d.name || !d.license || !d.source)
			problems.push(`${what}: needs a name, a licence and a source`);
		if (!d.in === !d.pack)
			problems.push(`${what}: needs either "in" (package@version) or "pack" (a packs.json id)`);
		if (d.license && !isCopyleft(d.license))
			problems.push(
				`${what}: ${d.license} isn't a copyleft licence, so it doesn't belong in ${where}`
			);
		for (const key of /** @type {const} */ (['source', 'build'])) {
			const ref = d[key];
			if (ref !== undefined && !isRepoFile(ref) && !pinned(ref))
				problems.push(
					`${what}: "${key}" must be an https URL pinned to a version tag or a commit, or a repository file (got ${ref})`
				);
		}
		if (d.in) {
			const [, name, version] = /^(@?[^@]+)@(\d[^@\s]*)$/.exec(d.in) ?? [];
			const others = [...ships.values()]
				.filter((p) => p.name === name)
				.map((p) => `${p.name}@${p.version}`);
			if (!name || !version) problems.push(`${what}: "in" must be package@exact-version`);
			else if (!ships.has(d.in))
				problems.push(
					others.length
						? `${what}: the build ships ${others.join(', ')} instead: pin the source of that version`
						: `${what}: the build doesn't ship ${name}: remove the declaration`
				);
		}
		if (d.pack && !packs.some((p) => p.id === d.pack))
			problems.push(`${what}: packs.json has no pack ${d.pack}`);
	}

	// Repository files are published with the build: they must exist, be servable and have distinct names.
	/** @type {Map<string, string>} */
	const published = new Map();
	for (const { name, file, path } of publishedFiles(declarations)) {
		const ext = extname(file).toLowerCase();
		if (/^\/|\\|(?:^|\/)\.\.(?:\/|$)/.test(file))
			problems.push(`${name}: ${file} must be a path from the repository root`);
		else if (!exists(file)) problems.push(`${name}: ${file} doesn't exist`);
		if (!(ext in contentTypes))
			problems.push(
				`${name}: the site can't serve ${file} ("${ext}" isn't in contentTypes, security.config.js): rename it or add the type`
			);
		const other = published.get(path);
		if (other && other !== file)
			problems.push(`${name}: ${file} and ${other} would both be published at ${path}: rename one`);
		published.set(path, file);
	}

	const declaredIn = new Set(declarations.map((d) => d.in));
	for (const [key, p] of ships)
		if (isCopyleft(p.license) && !declaredIn.has(key))
			problems.push(`${key} (${p.license}) ships without its source: declare it in ${where}`);
	for (const p of packs)
		if (isCopyleft(p.license) && !declarations.some((d) => d.pack === p.id))
			problems.push(`pack ${p.id} (${p.license}) ships without its source: declare it in ${where}`);

	// Our changes to a copyleft component are part of its source.
	for (const [dep, file] of Object.entries(patched)) {
		const exact = /^@?[^@]+@/.test(dep);
		for (const [key, p] of ships) {
			if (exact ? key !== dep : p.name !== dep) continue;
			const decls = declarations.filter((d) => d.in === key);
			if ((isCopyleft(p.license) || decls.length) && !decls.some((d) => d.patches?.includes(file)))
				problems.push(`${key} is patched (${file}): list the patch in its declaration's "patches"`);
		}
	}

	// GPL code runs as a separate program: in a worker, in chunks without Tiffin's own code, talking to the
	// app through postMessage. LGPL code keeps chunks of its own too, so it can be swapped for a modified build.
	const license = (/** @type {string} */ key) => [
		ships.get(key)?.license ?? '',
		...declarations.filter((d) => d.in === key).map((d) => d.license)
	];
	for (const c of shipped.chunks)
		for (const key of c.packages) {
			const gpl = license(key).some((l) => isStrongCopyleft(l));
			if (gpl && !c.worker)
				problems.push(
					`${key} (GPL) is bundled into ${c.file}, which pages load: run it in a worker of its own`
				);
			if ((gpl || license(key).some((l) => isLgpl(l))) && c.app)
				problems.push(
					`${key} shares ${c.file} with Tiffin's own code: load it with import() so it gets a chunk of its own`
				);
		}
	return problems;
}
