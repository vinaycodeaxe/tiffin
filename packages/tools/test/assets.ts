/**
 * Vendored assets for tests in Node, where there is no web server and static/vendor may not be built yet:
 * HarfBuzz is imported from its package, and fetches of /vendor/fonts/ are answered from the font packages
 * that scripts/copy-vendor.mjs copies them from.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const fromWeb = createRequire(join(root, 'apps/web/package.json'));
const fromTools = createRequire(join(root, 'packages/tools/package.json'));

/** Origin of the asset URLs tests hand to tools. */
export const ASSET_ORIGIN = 'http://assets.test';

const FONT_PACKAGES: Record<string, string> = {
	NotoSansDevanagari: 'noto-sans-devanagari',
	NotoSansBengali: 'noto-sans-bengali',
	NotoSansGurmukhi: 'noto-sans-gurmukhi',
	NotoSansGujarati: 'noto-sans-gujarati',
	NotoSansOriya: 'noto-sans-oriya',
	NotoSansTamil: 'noto-sans-tamil',
	NotoSansTelugu: 'noto-sans-telugu',
	NotoSansKannada: 'noto-sans-kannada',
	NotoSansMalayalam: 'noto-sans-malayalam',
	Arimo: 'arimo',
	Tinos: 'tinos',
	Cousine: 'cousine',
	Carlito: 'carlito',
	Caladea: 'caladea'
};
const FOLDERS: Record<string, string> = { Regular: '400Regular', Bold: '700Bold', Italic: '400Regular_Italic', BoldItalic: '700Bold_Italic' };

function packageDir(name: string): string {
	let dir = dirname(fromWeb.resolve(name));
	while (!existsSync(join(dir, 'package.json')) && dirname(dir) !== dir) dir = dirname(dir);
	return dir;
}

/** The file behind a bundled font's site path, e.g. /vendor/fonts/NotoSansTamil-Bold.ttf. */
export function fontFile(path: string): string {
	const m = /^\/vendor\/fonts\/(\w+)-(\w+)\.ttf$/.exec(path);
	const pkg = m && FONT_PACKAGES[m[1]!];
	const folder = m && FOLDERS[m[2]!];
	if (!pkg || !folder) throw new Error(`No font package for ${path}`);
	const dir = join(packageDir(`@expo-google-fonts/${pkg}`), folder);
	const file = readdirSync(dir).find((f) => f.endsWith(`_${folder}.ttf`));
	if (!file) throw new Error(`No ${folder} font in ${dir}`);
	return join(dir, file);
}

/** RunContext.assetUrl for tests: HarfBuzz straight from its package, everything else under ASSET_ORIGIN. */
export function assetUrl(path: string): string {
	if (path === '/vendor/harfbuzz/index.mjs') return pathToFileURL(fromTools.resolve('harfbuzzjs')).href;
	return `${ASSET_ORIGIN}${path}`;
}

let served = false;

/** Answers fetches of ASSET_ORIGIN/vendor/fonts/… from the font packages (once per test process). */
export function serveFonts(): void {
	if (served) return;
	served = true;
	const real = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		if (url.startsWith(`${ASSET_ORIGIN}/vendor/fonts/`))
			return new Response(readFileSync(fontFile(new URL(url).pathname)), { headers: { 'content-type': 'font/ttf' } });
		return real(input, init);
	}) as typeof fetch;
}
