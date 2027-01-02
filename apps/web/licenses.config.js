// Copyleft components that ship (README → Licences): their declarations in src/lib/copyleft.json, what
// each build actually ships (recorded by shippedPackages() below and scripts/copy-vendor.mjs), and the rules
// that scripts/check-licenses.mjs applies to them (copyleftProblems()).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentTypes } from './security.config.js';
import declarations from './src/lib/copyleft.json' with { type: 'json' };
import { licenceIds } from './src/lib/licence-ids.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../..').replaceAll('\\', '/') + '/';

/** What the last build bundled into the client and its workers (shippedPackages()). */
export const SHIPPED_FILE = join(here, '.svelte-kit/tiffin/shipped.json');
/** The packages scripts/copy-vendor.mjs copied files from into /vendor. */
export const VENDORED_FILE = join(here, '.svelte-kit/tiffin/vendored.json');
/** Canonical licence texts (SPDX license-list-data), published at /licenses/texts/<id>.txt. */
export const TEXTS_DIR = join(here, 'licenses/texts');
/**
 * Licences and copyright notices of components compiled into a package's files that the package itself doesn't
 * ship, added to its entry in /licenses/notices.txt: licenses/notices/<package name>/*.txt, or packs/<id>/.
 */
export const NOTICES_DIR = join(here, 'licenses/notices');

/**
 * A copyleft component that ships, with its source (src/lib/copyleft.json).
 * @typedef {object} Declaration
 * @property {string} name the component, e.g. "eSpeak NG"
 * @property {string} [in] the npm package and exact version that ships it (itself, or a package that bundles
 *   it), e.g. "libheif-js@1.23.7"; for a component built from source in this repository, the name@version that
 *   scripts/copy-vendor.mjs records for it, e.g. "espeak-ng@1.52.0"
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
 * @typedef {{ name: string, version: string, license: string, dir?: string }} Package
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
 * The repository files declarations point to (patches, and a `source` or `build` that isn't a URL). The build
 * publishes each at `path` (scripts/copy-vendor.mjs), so the About page links the version that was deployed.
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
/** A module id or asset source as a file path; asset sources are relative to this folder (the Vite root). */
const plainId = (/** @type {string} */ id) => {
	const file = id.replace(/\?.*$/s, '').replaceAll('\\', '/');
	// Virtual modules (\0…) are never files here, though they may name one in a package.
	if (file.startsWith('\0')) return file.replace(/^\0+/, '');
	return isAbsolute(file) ? file : resolve(here, file).replaceAll('\\', '/');
};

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
			pkg && {
				name: pkg.name ?? name,
				version: pkg.version ?? '0.0.0',
				license: licenseOf(pkg),
				dir
			}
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

/** The licences with a published text. */
export const publishedTexts = () =>
	readdirSync(TEXTS_DIR)
		.filter((f) => f.endsWith('.txt'))
		.map((f) => f.slice(0, -4))
		.sort();

/** The NOTICES_DIR folders: package name (or packs/<id>) → their files. */
export function readNotices() {
	/** @type {Map<string, string[]>} */
	const notices = new Map();
	const files = (/** @type {string} */ dir) =>
		readdirSync(dir, { withFileTypes: true })
			.filter((e) => e.isFile())
			.map((e) => join(dir, e.name))
			.sort();
	if (!existsSync(NOTICES_DIR)) return notices;
	for (const top of readdirSync(NOTICES_DIR, { withFileTypes: true })) {
		if (!top.isDirectory() || top.name === 'adapted') continue;
		const nested = top.name.startsWith('@') || top.name === 'packs';
		const keys = nested
			? readdirSync(join(NOTICES_DIR, top.name)).map((n) => `${top.name}/${n}`)
			: [top.name];
		for (const key of keys) notices.set(key, files(join(NOTICES_DIR, key)));
	}
	return notices;
}

/** Notices for code and data taken over into Tiffin's own files: licenses/notices/adapted/<name>.txt. */
export function readAdapted() {
	const dir = join(NOTICES_DIR, 'adapted');
	const names = existsSync(dir) ? readdirSync(dir).sort() : [];
	return names.map((name) => readFileSync(join(dir, name), 'utf8').trim());
}

/** The licence files a package comes with (LICENSE, COPYING, NOTICE…), anywhere in it but node_modules. */
export function licenceFiles(/** @type {string} */ dir) {
	/** @type {string[]} */
	const found = [];
	const walk = (/** @type {string} */ d, /** @type {number} */ depth) => {
		if (!existsSync(d)) return;
		for (const e of readdirSync(d, { withFileTypes: true })) {
			if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
			const p = join(d, e.name);
			if (e.isDirectory()) {
				if (depth < 4) walk(p, depth + 1);
			} else if (
				/^((licen[cs]e|copying|notice|copyright)([._-]|$)|third[-_]?party[-_]?notices)/i.test(
					e.name
				)
			)
				found.push(p);
		}
	};
	walk(dir, 0);
	return found.sort();
}

/**
 * @typedef {{ name: string, versions: string[], paths: string[], license: string, homepage: string, author: string }} ProductionPackage
 */

/** @returns {unknown} */
const parseJson = (/** @type {string} */ text) => JSON.parse(text);

/** Production dependencies of Tiffin's packages (pnpm licenses list): name, versions, licence and folders. */
export function productionPackages() {
	/** @type {Map<string, ProductionPackage>} */
	const all = new Map();
	for (const ws of ['packages/core', 'packages/tools', 'apps/web']) {
		const out = execFileSync('pnpm', ['licenses', 'list', '--json', '--prod'], {
			cwd: join(repoRoot, ws),
			encoding: 'utf8'
		});
		const byLicence =
			/** @type {Record<string, { name: string, versions: string[], paths?: string[], homepage?: string, author?: string }[]>} */ (
				parseJson(out || '{}')
			);
		for (const [license, list] of Object.entries(byLicence))
			for (const p of list) {
				const prev = all.get(p.name);
				all.set(p.name, {
					name: p.name,
					license,
					homepage: p.homepage ?? '',
					author: p.author ?? '',
					versions: [...new Set([...(prev?.versions ?? []), ...p.versions])],
					paths: [...new Set([...(prev?.paths ?? []), ...(p.paths ?? [])])]
				});
			}
	}
	return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Text files' contents, once each (a package's versions often ship the same licence). */
function contents(/** @type {string[]} */ files) {
	const seen = new Set();
	/** @type {{ name: string, text: string }[]} */
	const out = [];
	for (const file of files) {
		const buffer = readFileSync(file);
		if (buffer.includes(0)) continue;
		const text = buffer.toString('utf8').replace(/\r\n?/g, '\n').trim();
		if (!text || seen.has(text)) continue;
		seen.add(text);
		out.push({ name: file.split(/[\\/]/).slice(-2).join('/'), text });
	}
	return out;
}

/**
 * /licenses/notices.txt: every production package with its licence, and the licence files and copyright notices
 * that come with it (and any in NOTICES_DIR); then the copyleft components' sources and the model packs.
 * @param {object} o
 * @param {ProductionPackage[]} o.packages productionPackages()
 * @param {Declaration[]} o.declarations
 * @param {{ id: string, title: string, license: string, source?: string }[]} o.packs
 * @param {string[]} o.texts publishedTexts()
 * @param {Map<string, string[]>} o.notices readNotices()
 * @param {string[]} [o.adapted] readAdapted()
 */
export function noticesText({ packages, declarations, packs, texts, notices, adapted = [] }) {
	const have = new Set(texts);
	const rule = '-'.repeat(78);
	/** @type {Map<string, string>} */
	const printed = new Map();
	const heading = (/** @type {string} */ title) => ['', '='.repeat(78), title, '='.repeat(78), ''];
	const licence = (/** @type {string} */ text) => {
		const files = licenceIds(text).filter((id) => have.has(id));
		return `${text}${files.length ? `  (${files.map((id) => `texts/${id}.txt`).join(', ')})` : ''}`;
	};
	const extra = (/** @type {string} */ key) =>
		contents(notices.get(key) ?? []).flatMap((c) => [
			'',
			`[${c.name.split('/').pop()}, for code compiled into it]`,
			'',
			c.text
		]);
	const lines = [
		'Third-party software in Tiffin',
		'',
		'Tiffin includes the software, fonts and data below. Each entry names its licence (the full texts are in',
		'texts/, next to this file) and reproduces the licence files and copyright notices that come with it.',
		'The sources of the copyleft components and the AI models follow at the end.'
	];
	for (const p of packages) {
		const files = contents(p.paths.flatMap((dir) => licenceFiles(dir)));
		lines.push('', rule, `${p.name} ${p.versions.join(', ')}`, `Licence: ${licence(p.license)}`);
		if (p.homepage) lines.push(p.homepage);
		if (!files.length && !notices.has(p.name))
			lines.push(
				'',
				`No licence file comes with this package; its author: ${p.author || 'not given'}.`
			);
		for (const f of files) {
			// Identical licence files (the Apache or LGPL text, say) are printed once.
			const first = printed.get(f.text);
			lines.push('', `[${f.name}]`, '', first ? `(The same text as ${first} above.)` : f.text);
			if (!first) printed.set(f.text, `${p.name}'s ${f.name.split('/').pop()}`);
		}
		lines.push(...extra(p.name));
	}
	if (adapted.length) lines.push(...heading('Code and data taken over into Tiffin’s own files'));
	for (const text of adapted) lines.push(rule, text, '');
	lines.push(...heading('Copyleft components and their source (also on the About page)'));
	for (const d of declarations) {
		lines.push(`${d.name}, in ${d.in ?? `the ${d.pack} pack`}: ${licence(d.license)}`);
		lines.push(`  Source: ${d.source}`);
		if (d.build) lines.push(`  Build: ${d.build}`);
		for (const patch of d.patches ?? [])
			lines.push(`  Our changes: patches/${patch.split('/').pop()}`);
		lines.push('');
	}
	lines.push(...heading('AI models and engine packs (downloaded when a tool needs them)'));
	for (const p of packs) {
		lines.push(`${p.title}: ${licence(p.license)}${p.source ? `\n  ${p.source}` : ''}`);
		lines.push(...extra(`packs/${p.id}`), '');
	}
	return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

/**
 * Licence texts and notices missing for what the build ships; empty when every licence in use has a published
 * text and every package comes with its licence file (or one in NOTICES_DIR).
 * @param {object} o
 * @param {Shipped} o.shipped
 * @param {Package[]} o.vendored
 * @param {Declaration[]} o.declarations
 * @param {{ id: string, license: string }[]} o.packs
 * @param {string[]} o.texts publishedTexts()
 * @param {Map<string, string[]>} o.notices readNotices()
 * @param {(dir: string) => string[]} [o.files] licenceFiles()
 * @returns {string[]}
 */
export function licenceProblems({
	shipped,
	vendored,
	declarations,
	packs,
	texts,
	notices,
	files = licenceFiles
}) {
	/** @type {string[]} */
	const problems = [];
	const have = new Set(texts);
	/** @type {Map<string, string[]>} */
	const need = new Map();
	const use = (/** @type {string} */ license, /** @type {string} */ who) => {
		for (const id of licenceIds(license)) need.set(id, [...(need.get(id) ?? []), who]);
	};
	const ships = [...shipped.packages, ...vendored];
	use('AGPL-3.0-only', 'Tiffin');
	for (const p of ships) use(p.license, `${p.name}@${p.version}`);
	for (const d of declarations) use(d.license, d.name);
	for (const p of packs) use(p.license, `pack ${p.id}`);
	for (const [id, users] of need)
		if (!have.has(id))
			problems.push(
				`${id} (${users.slice(0, 3).join(', ')}${users.length > 3 ? ', …' : ''}) has no published text: add the SPDX text as apps/web/licenses/texts/${id}.txt`
			);
	const seen = new Set();
	for (const p of ships)
		if (p.dir && !seen.has(p.name) && !files(p.dir).length && !notices.has(p.name)) {
			seen.add(p.name);
			problems.push(
				`${p.name}@${p.version} comes without a licence file: add its upstream licence, with the copyright notice, to apps/web/licenses/notices/${p.name}/`
			);
		}
	// Built in this repository (copy-vendor.mjs records it without a package folder): no licence file comes with it.
	for (const v of vendored)
		if (!v.dir && !notices.has(v.name))
			problems.push(
				`${v.name}@${v.version} is built in this repository: add its licence and copyright notice to apps/web/licenses/notices/${v.name}/`
			);
	const names = new Set(ships.map((p) => p.name));
	for (const key of notices.keys())
		if (key.startsWith('packs/') ? !packs.some((p) => `packs/${p.id}` === key) : !names.has(key))
			problems.push(
				`apps/web/licenses/notices/${key}/ is for something the build doesn't ship: remove it`
			);
	return problems;
}
