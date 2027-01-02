import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultClientConditions, normalizePath } from 'vite';
import { defineConfig, type Plugin } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { checksOf } from './checks.config.js';
import { shippedPackages } from './licenses.config.js';
import { pageCsp, securityHeaders } from './security.config.js';
import {
	basePath,
	buyMeACoffeeUrl,
	connectOrigins,
	packsUrl,
	siteUrl,
	sourceUrl
} from './site.config.js';
import { vendorLayout } from './vendor.config.js';
import { placeholderTools } from './scripts/budget-placeholders.mjs';
import { bundleGraphs } from './scripts/bundle-graphs.mjs';

/** scripts/budget-growth.mjs only: build with this many placeholder tools added to the catalogue. */
const extraTools = Number(process.env.BUDGET_EXTRA_TOOLS) || 0;

/** Shared by Cloudflare's _headers, Azure's staticwebapp.config.json and the service worker. */
const productionHeaders = securityHeaders(connectOrigins);

function gitVersion(): string {
	// In CI (where git may not trust a checkout made for another user inside a container).
	if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
	try {
		return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
			.toString()
			.trim();
	} catch {
		return 'dev';
	}
}

/** Bind literal tr() calls to the slots found by the same AST pass that checks the dictionaries. */
function languageSlots(): Plugin {
	const root = normalizePath(fileURLToPath(new URL('./src/', import.meta.url)));
	let files: Record<string, { hash: string; inserts: [number, number, boolean][] }> | undefined;
	return {
		name: 'tiffin-language-slots',
		apply: 'build',
		enforce: 'pre',
		transform(source, id) {
			if (!id.startsWith(root) || !id.endsWith('.svelte')) return;
			files ??= JSON.parse(
				readFileSync(new URL('./.svelte-kit/tiffin/language-slots.json', import.meta.url), 'utf8')
			) as NonNullable<typeof files>;
			const entry = files[id.slice(root.length)];
			if (!entry) return;
			if (createHash('sha256').update(source).digest('hex') !== entry.hash)
				throw new Error(`Stale translation slots for ${id}. Rebuild with pnpm build.`);
			// Insert right to left so source offsets remain valid for nested calls.
			for (const [at, slot, noValues] of entry.inserts) {
				if (!Number.isSafeInteger(slot)) throw new Error(`Invalid translation slot in ${id}`);
				source = source.slice(0, at) + (noValues ? ',undefined,' : ',') + slot + source.slice(at);
			}
			return { code: source, map: null };
		}
	};
}

// The initial type and unit checks on a fresh checkout run before the assets exist.
const languageIndex = new URL('./.svelte-kit/tiffin/languages/keys.json', import.meta.url);
const indexHash = existsSync(languageIndex)
	? createHash('sha256').update(readFileSync(languageIndex)).digest('base64')
	: '';

/** Adds headers in front of SvelteKit's own dev/preview handlers (Vite's `headers` options don't reach them). */
function headersPlugin(dev: Record<string, string>, preview: Record<string, string>): Plugin {
	const use =
		(headers: Record<string, string>) =>
		(_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
			for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
			next();
		};
	return {
		name: 'tiffin-security-headers',
		enforce: 'pre',
		configureServer: (server) => void server.middlewares.use(use(dev)),
		configurePreviewServer: (server) => void server.middlewares.use(use(preview))
	};
}

/**
 * Workers emit their assets (codec WASM, pdf.js's worker, SQLite…) under the same names as pages do, so a file
 * both use ships, caches and downloads once instead of twice (SvelteKit gives workers an assets folder of their
 * own; the content hash is the same either way).
 */
function sharedWorkerAssets(): Plugin {
	return {
		name: 'tiffin-shared-worker-assets',
		enforce: 'post',
		config: () => ({
			worker: {
				rolldownOptions: {
					output: { assetFileNames: '_app/immutable/assets/[name].[hash][extname]' }
				}
			}
		})
	};
}

/**
 * SQLite's "worker1 promiser" (an API Tiffin doesn't use: it runs SQLite in its own sql.worker.ts) starts
 * `new Worker(new URL('sqlite3-worker1.mjs', …))`, so bundling @sqlite.org/sqlite-wasm would ship that whole
 * worker too. The package's index imports the promiser, so it gets a stub instead.
 */
function noSqliteWorker1(): Plugin {
	const STUB = '\0tiffin:sqlite3-worker1-promiser';
	return {
		name: 'tiffin-no-sqlite-worker1',
		enforce: 'pre',
		resolveId(source, importer) {
			if (
				source === './sqlite3-worker1-promiser.mjs' &&
				importer?.includes('@sqlite.org/sqlite-wasm')
			)
				return STUB;
		},
		load(id) {
			if (id === STUB)
				return "export default function sqlite3Worker1Promiser() { throw new Error('Not included: Tiffin runs SQLite in its own worker.'); }";
		}
	};
}

/**
 * A lazy import preloads the scripts it needs, so they don't come one after the other. Vite lists all of them, but most
 * are there already: those of the script that asks, and those every page starts with (hooks.server.ts).
 */
function shortPreloadLists(): Plugin {
	let imports = (_file: string): string[] => [];
	let start: string[] = [];
	return {
		name: 'tiffin-short-preload-lists',
		apply: 'build',
		config: () => ({
			build: {
				modulePreload: {
					resolveDependencies(_file, scripts, { hostId }) {
						const there = new Set([...start, hostId]);
						for (const file of there) for (const next of imports(file)) there.add(next);
						return scripts.filter((file) => !there.has(file));
					}
				}
			}
		}),
		generateBundle: {
			order: 'pre',
			handler(_options, bundle) {
				imports = (file) => {
					const output = bundle[file];
					return output?.type === 'chunk' ? output.imports : [];
				};
				start = Object.keys(bundle).filter((file) =>
					/\/(entry\/(start|app)|nodes\/[01])\./.test(file)
				);
			}
		}
	};
}

const isolation = {
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp'
};

export default defineConfig(({ command }) => ({
	plugins: [
		headersPlugin(isolation, productionHeaders),
		// Records what ships, for the copyleft source check (pnpm licenses:check, README → Licences).
		shippedPackages(),
		// Records what each bundle carries, for the duplicate check (pnpm --filter web budget).
		bundleGraphs(),
		sharedWorkerAssets(),
		noSqliteWorker1(),
		languageSlots(),
		shortPreloadLists(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
				// Studios, tool assists and a run at work (lib/run) render only in the browser, from the lazy imports in
				// studios/loaders.ts and TransformWorkspace. SvelteKit links the CSS of every dynamic import on each page
				// that might load it, so they carry their styles in their own chunks instead of adding them to every tool
				// page's first load. So does the error page, which SvelteKit loads before it starts any page (hooks.server.ts).
				css: ({ filename }) =>
					/[/\\](lib[/\\](studios[/\\](?!StudioHost\.svelte$)(?:[^/\\]+[/\\])*[^/\\]+|tool-ui[/\\]\w+Assist|run[/\\]\w+|ui[/\\](ToolSettings|TiffinBot|BatchQueue|ProgressRibbon))|routes[/\\]\+error)\.svelte$/.test(
						filename
					)
						? 'injected'
						: 'external'
			},
			adapter: adapter({ precompress: false, strict: true, fallback: '404.html' }),
			// BASE_PATH: '' in production, e.g. '/tiffin' in tests. Absolute asset URLs keep a page working
			// wherever it's served from, e.g. by the service worker for a URL with a trailing slash.
			paths: { base: basePath, relative: false },
			// Every page carries its styles: the first paint waits for the page, not for a dozen more files.
			// SvelteKit keeps their links, switched off, so moving on to another page doesn't load them again.
			// Pages saved for offline use share the files (scripts/page-styles.mjs).
			inlineStyleThreshold: Infinity,
			version: { name: gitVersion(), pollInterval: 0 },
			// Registered by the root layout once the page has settled (see registerServiceWorker).
			serviceWorker: { register: false },
			prerender: { entries: ['*'], handleHttpError: 'fail' },
			// Hash-based CSP meta tags on every prerendered page (dev skips it for HMR).
			...(command === 'build'
				? { csp: { mode: 'hash' as const, directives: pageCsp(connectOrigins) as never } }
				: {})
		})
	],
	// Build settings for app code, read through SITE in src/lib/site.ts (types in src/app.d.ts).
	define: {
		__SITE_URL__: JSON.stringify(siteUrl),
		__SOURCE_URL__: JSON.stringify(sourceUrl),
		__BUY_ME_A_COFFEE_URL__: JSON.stringify(buyMeACoffeeUrl),
		__CHECKED__: JSON.stringify(checksOf(siteUrl).length > 0),
		// Where model and Office packs download from (#lib/paths.js packsUrl(); the service worker caches them).
		__PACKS_URL__: JSON.stringify(packsUrl),
		__LANGUAGE_INDEX_HASH__: JSON.stringify(indexHash),
		// For the service worker's fallback on hosts that send no headers.
		__SECURITY_HEADERS__: JSON.stringify(productionHeaders),
		// Where scripts/copy-vendor.mjs put each vendored package (vendorPath() in @tiffin/tools/lib/vendor).
		__VENDOR__: JSON.stringify(vendorLayout()),
		...(extraTools ? { __BUDGET_EXTRA_TOOLS__: JSON.stringify(placeholderTools(extraTools)) } : {})
	},
	resolve: {
		// ONNX Runtime loads its glue + WASM from /vendor/ort/ (one self-hosted copy) instead of Vite
		// emitting duplicates.
		conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
		alias: [
			...(command === 'build'
				? ['catalogue', 'steps'].map((name) => ({
						find: new RegExp(`^@tiffin/tools/${name}$`),
						replacement: fileURLToPath(
							new URL(`./.svelte-kit/tiffin/${name}.json`, import.meta.url)
						)
					}))
				: []),
			...(extraTools
				? [
						{
							find: /^@tiffin\/tools$/,
							replacement: fileURLToPath(
								new URL('./scripts/budget-extra-tools.mjs', import.meta.url)
							)
						}
					]
				: [])
		]
	},
	worker: {
		format: 'es' as const,
		plugins: () => [
			shippedPackages({ worker: true }),
			bundleGraphs({ worker: true }),
			noSqliteWorker1()
		]
	},
	optimizeDeps: {
		exclude: [
			'@jsquash/jpeg',
			'@jsquash/png',
			'@jsquash/webp',
			'@jsquash/avif',
			'@jsquash/oxipng',
			'libheif-js',
			'onnxruntime-web',
			'tesseract.js',
			'pdfjs-dist',
			'@sqlite.org/sqlite-wasm',
			'archive-wasm'
		]
	},

	build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
}));
