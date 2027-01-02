import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import type { Locator, Page, Route } from '@playwright/test';
import { HOST_FILES, securityHeaders } from '../security.config.js';
import { basePath, connectOrigins, packsUrl, siteUrl, sourceUrl } from '../site.config.js';
import {
	captureClipboard,
	codeWith,
	expect,
	holdBack,
	makePdf,
	makePng,
	openToolMenu,
	PDF_WRITER,
	pdfFile,
	pngFile,
	test
} from './fixtures';
import { icoImages, pngSize } from './formats';
import { baseURL, hostHeaders, server, vendorFile } from './hosting';
import { recipes } from '../../../packages/tools/src/recipes';
import { renderMessage } from '../../../packages/core/src/message';
import { PACK_CACHE } from '../src/lib/cache-names';
import { exactSizes } from '../src/lib/exact-sizes.server';
import { categoryLinks } from '../src/lib/nav';
import { starterGuide } from '../src/routes/recipes/[id]/guides.server';

// Paths are relative to baseURL, so the suite also runs under a base path. Tests tagged @base guard
// what a base path can break (links, asset and worker URLs, the manifest, the service worker): CI runs
// them under /tiffin on every push, and the whole suite there weekly.
// Tagged @smoke: the core paths, which a quick WebKit run covers (E2E_WEBKIT=smoke; CI runs everything).
const BASE = { tag: '@base' };
const SMOKE = { tag: '@smoke' };
const BASE_SMOKE = { tag: ['@base', '@smoke'] };
const PAGES = [
	'',
	'tools',
	'tools/pdf',
	'recipes',
	'recipes/email-ready-pdf',
	'recipes/new',
	'privacy',
	'settings',
	'about'
];
const CATEGORIES: string[] = categoryLinks.map(({ path }) => path.slice(1));
// Prerendered tool pages (build/tools also holds the categories' pages, and __data.json files).
const TOOLS = readdirSync('build/tools')
	.filter((f) => f.endsWith('.html'))
	.map((f) => `tools/${f.replace(/\.html$/, '')}`)
	.filter((path) => !CATEGORIES.includes(path));
// Tool pages in a few tests, which run in parallel: each page waits for the network to go quiet.
const TOOL_GROUPS = 4;

test.describe('pages', () => {
	for (const path of PAGES) {
		test(`/${path} renders`, BASE_SMOKE, async ({ page }) => {
			await page.goto(path || './');
			await expect(page.locator('h1')).toBeVisible();
			await expect(page).toHaveTitle(/Tiffin/);
		});
	}

	for (let group = 0; group < TOOL_GROUPS; group++) {
		test(`tool pages load their workspace or studio (${group + 1}/${TOOL_GROUPS})`, async ({
			page,
			browserName
		}) => {
			test.setTimeout(150_000);
			expect(TOOLS.length).toBeGreaterThan(30);
			for (const path of TOOLS.filter((_, i) => i % TOOL_GROUPS === group)) {
				await page.goto(path);
				await expect(page.locator('h1')).toBeVisible();
				await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
				await expect(page.getByRole('heading', { name: /How to use/ })).toBeVisible();
				await expect(page.getByText('Runs on your device · No upload')).toHaveCount(1);
				// Let lazy chunks finish: leaving mid-download makes WebKit report the aborted import.
				if (browserName === 'webkit') await page.waitForLoadState('networkidle');
			}
		});
	}

	test('unknown pages show a friendly 404', BASE_SMOKE, async ({ page, guard }) => {
		guard.allow(/status of 404/);
		const res = await page.goto('no-such-page');
		expect(res?.status()).toBe(404);
		await expect(page.getByRole('heading', { name: "This page isn't on the menu" })).toBeVisible();
	});
});

test(
	'public pages have static, absolute sharing cards outside the offline install',
	BASE,
	async ({ request }) => {
		const featured = new Map([
			['recipes/brand-kit', /brand kit/i],
			['tools/organize-pages', /organize PDF pages/i],
			['tools/extract-frames-from-video', /video to still images/i],
			['tools/compress-pdf', /compress a PDF/i],
			['tools/screen-recording-redactor', /redact screen recordings/i],
			['tools/percentage-calculator', /reverse a percentage/i],
			['tools/duration-calculator', /durations/i],
			['tools/watermark-page-numbers', /watermarks/i]
		]);
		const images = new Set<string>();
		const offline = await (await request.get('_app/offline.json')).text();
		expect(offline).not.toMatch(/tiffin-preview\.png|\/previews\//);
		const sitemap = await (await request.get('sitemap.xml')).text();
		const starters = new Map(recipes.map((recipe) => [`recipes/${recipe.id}`, recipe]));
		const hub = await (await request.get('recipes')).text();
		const titles = new Set<string>();
		const descriptions = new Set<string>();
		for (const path of [
			'',
			'tools',
			...CATEGORIES,
			'tools/application-file-checker',
			'tools/resume-readability-checker',
			'tools/gradient-generator',
			...[...featured.keys()].filter((path) => path.startsWith('tools/')),
			'recipes',
			...starters.keys()
		]) {
			const url = `${siteUrl}/${path}`;
			expect(sitemap).toContain(`<loc>${url}</loc>`);
			const html = await (await request.get(path || './')).text();
			expect(html).toContain(`rel="canonical" href="${url}"`);
			expect(html).toContain(`property="og:url" content="${url}"`);
			const topic = featured.get(path);
			const image = topic ? `previews/${path.split('/')[1]}.png` : 'tiffin-preview.png';
			expect(html).toContain(`property="og:image" content="${siteUrl}/${image}"`);
			expect(html).toContain(`name="twitter:image" content="${siteUrl}/${image}"`);
			expect(html).toContain('name="twitter:card" content="summary_large_image"');
			const alt = html.match(/property="og:image:alt" content="([^"]+)"/)?.[1];
			expect(alt, path).toMatch(topic ?? /private tools/i);
			expect(html).toContain(`name="twitter:image:alt" content="${alt}"`);
			if (topic || !path) {
				const png = await request.get(image);
				expect(png.headers()['content-type']).toContain('image/png');
				const bytes = await png.body();
				expect(pngSize(bytes)).toEqual({ width: 1200, height: 630 });
				images.add(createHash('sha256').update(bytes).digest('hex'));
			}
			const title = html.match(/property="og:title" content="([^"]+)"/)?.[1];
			const description = html.match(/name="description" content="([^"]+)"/)?.[1];
			expect(title).toContain('Tiffin');
			expect(description).toBeTruthy();
			expect(html).toContain(`name="twitter:title" content="${title}"`);
			expect(html).toContain(`property="og:description" content="${description}"`);
			expect(html).toContain(`name="twitter:description" content="${description}"`);
			expect(html.includes('itemtype="https://schema.org/WebSite"')).toBe(!path && !basePath);
			if (path.includes('/')) {
				expect(html).toContain('itemtype="https://schema.org/BreadcrumbList"');
				const trail = [...html.matchAll(/itemprop="item" href="([^"]+)"/g)].map((m) => m[1]!);
				expect(trail[0]).toBe(`${siteUrl}/${path.split('/')[0]}`);
				expect(trail.at(-1)).toBe(url);
				// A tool's trail goes through the category that lists it.
				const between = trail.slice(1, -1).map((step) => step.slice(siteUrl.length + 1));
				expect(between).toHaveLength(TOOLS.includes(path) ? 1 : 0);
				for (const category of between) {
					expect(CATEGORIES).toContain(category);
					expect(await (await request.get(category)).text()).toContain(
						`href="${basePath}/${path}"`
					);
				}
			}
			const starter = starters.get(path);
			if (!starter) continue;
			const guide = starterGuide(starter.id);
			expect(hub).toContain(`href="${basePath}/${path}"`);
			expect(html, path).not.toMatch(
				/noindex|schema\.org\/Recipe\b|one-click recipe|\/recipes\/(?:run|new)[?#]/
			);
			expect(title).toBe(`${guide.title} | Tiffin`);
			expect(html).toContain(`<title>${title}</title>`);
			expect(description).toBe(guide.summary);
			expect(html).toContain(`itemprop="name" content="${guide.title}"`);
			titles.add(guide.title);
			descriptions.add(guide.summary);

			const main = html.match(/<main\b[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
			expect([...main.matchAll(/<h1\b[^>]*>(.*?)<\/h1>/gs)].map((m) => m[1])).toEqual([
				guide.title
			]);
			expect(main).toContain(guide.summary);
			expect(main).toContain(guide.hint);
			const count = starter.steps.length;
			expect(main).toContain(`>${count} ${count === 1 ? 'step' : 'steps'}</h2>`);
			const steps = main.match(/aria-label="Recipe steps"[^>]*>(.*?)<\/ol>/s)?.[1] ?? '';
			expect(steps.match(/<a\b/g), path).toHaveLength(count);
			if (['form-upload-photo', 'exam-form-photo'].includes(starter.id))
				expect(main).toContain(`href="${basePath}/tools/application-file-checker"`);

			const related = main.match(/<nav aria-labelledby="related-h"[^>]*>(.*?)<\/nav>/s)?.[1] ?? '';
			const links = [...related.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
			expect(links.length, path).toBeGreaterThanOrEqual(1);
			expect(links.length, path).toBeLessThanOrEqual(2);
			expect(new Set(links.map((m) => m[1])).size).toBe(links.length);
			expect(
				links.map((m) => m.slice(1)),
				path
			).toEqual(
				guide.related.map((id) => {
					expect(starters.has(`recipes/${id}`), id).toBe(true);
					expect(id).not.toBe(starter.id);
					return [`${basePath}/recipes/${id}`, starterGuide(id).title];
				})
			);
		}
		expect(images.size).toBe(featured.size + 1);
		expect(titles.size).toBe(starters.size);
		expect(descriptions.size).toBe(starters.size);
	}
);

test(
	'crawlers can read noindex on both private recipe shells, not personal drafts',
	BASE,
	async ({ request }) => {
		const robots = await (await request.get('robots.txt')).text();
		expect(robots.trim().split(/\n+/)).toEqual([
			'User-agent: *',
			`Disallow: ${basePath}/open`,
			`Sitemap: ${siteUrl}/sitemap.xml`
		]);
		const sitemap = await (await request.get('sitemap.xml')).text();
		const paths = [
			'',
			'tools',
			'recipes',
			'privacy',
			'about',
			...CATEGORIES,
			...TOOLS,
			'hi/tools/application-file-checker',
			'es/tools/application-file-checker',
			'hi/tools/compress-pdf',
			'es/tools/compress-pdf',
			...recipes.map((r) => `recipes/${r.id}`)
		];
		expect([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]).sort()).toEqual(
			paths.map((p) => `${siteUrl}/${p}`).sort()
		);
		for (const path of ['recipes/new', 'recipes/run']) {
			const response = await request.get(path);
			expect(response.status()).toBe(200);
			const html = await response.text();
			expect(html).toContain('name="robots" content="noindex"');
			expect(html).not.toMatch(
				/rel="canonical"|property="og:(title|description|url)"|name="twitter:|schema\.org\//
			);
			const variant = await request.get(`${path}?id=private-draft#r1.local-only`);
			expect(await variant.text()).toBe(html);
		}
	}
);

test(
	'AI assistants can read what every tool does, and where it is, in llms.txt',
	BASE,
	async ({ request }) => {
		const response = await request.get('llms.txt');
		expect(response.headers()['content-type']).toMatch(/^text\/plain/);
		const lines = (await response.text()).matchAll(/^- \[\S.*?\]\((.+?)\): \S.+$/gm);
		expect([...lines].map((m) => m[1]).sort()).toEqual(TOOLS.map((p) => `${siteUrl}/${p}`).sort());
	}
);

test(
	'public guides describe real jobs and link to the next task before hydration',
	BASE,
	async ({ request }) => {
		const home = await (await request.get('./')).text();
		for (const slug of ['signature-extractor', 'invoice-generator', 'add-music-to-video'])
			expect(home).toContain(`href="${basePath}/tools/${slug}"`);
		for (const [slug, title, description] of [
			['organize-pages', /Organize PDF pages/, /thumbnail or range/],
			['watermark-page-numbers', /page numbers and watermarks to a PDF/, /Bates numbers/],
			['extract-frames-from-video', /JPG, PNG or WebP/, /Capture stills from video/],
			['duration-calculator', /add or subtract hours and minutes/, /beyond 24 hours/],
			['percentage-calculator', /original price/, /reverse percentage calculator/]
		] as const) {
			const html = await (await request.get(`tools/${slug}`)).text();
			expect(html.match(/<title>([^<]+)<\/title>/)?.[1], slug).toMatch(title);
			const copy = html.match(/name="description" content="([^"]+)"/)?.[1];
			expect(copy, slug).toMatch(description);
			expect(html.match(/aria-labelledby="how-h"[^>]*>(.*?)<\/section>/s)?.[1], slug).toContain(
				copy
			);
		}
		for (const [slug, topic, next] of [
			['compress-pdf', /200 KB/, 'tools/application-file-checker'],
			['compress-image', /100 KB/, 'recipes/form-upload-photo'],
			['signature-extractor', /10 to 20 KB JPG/, 'tools/application-file-checker'],
			['application-file-checker', /photo, signature and PDF/, 'recipes/form-upload-photo'],
			['resume-readability-checker', /reading order/, 'tools/ocr-pdf'],
			[
				'screen-recording-redactor',
				/hide details and mute audio/,
				'tools/media-information-report'
			],
			['audio-visualiser', /spectrogram/, 'tools/privacy-mini-ctf']
		] as const) {
			const html = await (await request.get(`tools/${slug}`)).text();
			expect(html.match(/<title>([^<]+)<\/title>/)?.[1], slug).toMatch(topic);
			const description = html.match(/name="description" content="([^"]+)"/)?.[1];
			const guide = html.match(/aria-labelledby="how-h"[^>]*>(.*?)<\/section>/s)?.[1];
			expect(guide, slug).toContain(description);
			expect(html, slug).toContain(`href="${basePath}/${next}"`);
		}
	}
);

test(
	'pages for one size have their own title and results, below the tool they open',
	BASE,
	async ({ request }) => {
		const above = {
			'image.compress': ['tools', 'tools/images', 'tools/compress-image'],
			'pdf.compress': ['tools', 'tools/pdf', 'tools/compress-pdf']
		};
		const read = async (path: string) => (await request.get(path)).text();
		const linked = new Set<string>();
		for (const [slug, { tool, searchTitle, name, answer, note }] of exactSizes) {
			const path = `tools/${slug}`;
			const html = await read(path);
			expect(html).toContain(`<title>${searchTitle} | Tiffin</title>`);
			expect(html).toContain(`rel="canonical" href="${siteUrl}/${path}"`);
			expect(html).toContain(`name="description" content="${renderMessage(answer)}"`);
			expect(html.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1]).toBe(renderMessage(name));
			const guide = html.match(/aria-labelledby="how-h"[^>]*>(.*?)<\/section>/s)?.[1];
			for (const text of [answer, note]) expect(guide, slug).toContain(renderMessage(text));
			const trail = [...html.matchAll(/itemprop="item" href="([^"]+)"/g)].map((m) => m[1]);
			expect(trail).toEqual([...above[tool], path].map((step) => `${siteUrl}/${step}`));
			expect(await read(above[tool].at(-1)!)).toContain(`href="${basePath}/${path}"`);
			if ((await read(above[tool][1]!)).includes(`href="${basePath}/${path}"`)) linked.add(tool);
		}
		expect([...linked].sort()).toEqual(Object.keys(above).sort());
	}
);

test(
	'the catalogue and its categories link every tool and keep their icons when filtered',
	BASE,
	async ({ page, request }) => {
		const links = async (path: string, pattern = /<a [^>]*href="([^"]+)"/g) =>
			new Set([...(await (await request.get(path)).text()).matchAll(pattern)].map((m) => m[1]));
		const directory = await links('tools');
		expect(
			[...CATEGORIES, ...TOOLS].filter((path) => !directory.has(`${basePath}/${path}`))
		).toEqual([]);
		// Each tool has its card on a category's page (not each of its sizes); every page's footer leads to the categories.
		const cards = new Set<string | undefined>();
		for (const path of CATEGORIES)
			for (const href of await links(path, /<a class="tile[^>]*href="([^"]+)"/g)) cards.add(href);
		const tools = TOOLS.filter((path) => !exactSizes.has(path.slice('tools/'.length)));
		expect(tools.filter((path) => !cards.has(`${basePath}/${path}`))).toEqual([]);
		const footer = await links('privacy');
		expect(CATEGORIES.filter((path) => !footer.has(`${basePath}/${path}`))).toEqual([]);

		await page.goto('tools');
		const icons = page.locator('a.tile .symbol svg[aria-hidden="true"]');
		const empty = () =>
			icons.evaluateAll((nodes) =>
				nodes
					.filter((node) => !(node instanceof SVGSVGElement) || !node.getBBox().width)
					.map((node) => node.closest('a')?.href)
			);
		// Eight popular tools, then six from each category.
		await expect(icons).toHaveCount(8 + 6 * CATEGORIES.length);
		expect(await empty()).toEqual([]);
		await page.getByRole('searchbox', { name: 'Filter tools' }).fill('spectrogram');
		const first = page.getByRole('region', { name: 'Search results' }).getByRole('link').first();
		await expect(first).toHaveAttribute('href', `${basePath}/tools/audio-visualiser`);
		await expect(first.locator('svg')).toBeVisible();
		// WebKit draws a symbol that wasn't on the page before a moment after its element.
		await expect.poll(empty).toEqual([]);
	}
);

test('copy tool link leaves out input, query and fragment', BASE, async ({ page }) => {
	const path = 'tools/social-card-maker';
	await page.goto(`${path}?name=private#local-settings`);
	const clipboard = await captureClipboard(page);
	await page.getByLabel('Headline', { exact: true }).fill('A private draft');
	await openToolMenu(page);
	await page.getByRole('button', { name: 'Copy tool link' }).press('Enter');
	await expect(page.getByText('Tool link copied')).toBeVisible();
	expect(await clipboard()).toBe(`${siteUrl}/${path}`);
	await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
		'content',
		`${siteUrl}/${path}`
	);
	await expect(page.locator('link[itemprop="item"]').last()).toHaveAttribute(
		'href',
		`${siteUrl}/${path}`
	);
	await expect(page.locator('meta[content*="A private draft"]')).toHaveCount(0);
});

test('pages carry the privacy-enforcing security policy', BASE_SMOKE, async ({ request }) => {
	const res = await request.get('tools/merge-pdf');
	const html = await res.text();
	const meta = html.match(/<meta http-equiv="content-security-policy" content="([^"]+)"/i);
	expect(meta?.[1]?.match(/connect-src [^;]+/)?.[0]).toBe(
		['connect-src', "'self'", ...connectOrigins].join(' ')
	);
	expect(html).toMatch(
		/<meta http-equiv="content-security-policy" content="[^"]*require-trusted-types-for 'script'/i
	);
	// Hosts without custom headers rely on the <meta> policy and the service worker (quality.e2e.ts).
	if (!hostHeaders) return;
	const h = res.headers();
	const expected = securityHeaders(connectOrigins);
	expect(h['content-security-policy']).toBe(expected['Content-Security-Policy']);
	expect(h['cross-origin-opener-policy']).toBe('same-origin');
	expect(h['cross-origin-embedder-policy']).toBe('require-corp');
	expect(h['x-frame-options']).toBe('DENY');
	expect(h['strict-transport-security']).toBe('max-age=31536000');
	expect(h['permissions-policy']).toBe(expected['Permissions-Policy']);
});

test('is cross-origin isolated from the first visit', SMOKE, async ({ page }) => {
	test.skip(!hostHeaders, 'this host sends no COOP/COEP headers');
	await page.goto('./');
	// SharedArrayBuffer for multi-threaded WebAssembly (AI, OCR, AVIF), before any service worker runs.
	expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test.describe('static hosting rules', SMOKE, () => {
	test.skip(server !== 'swa' && server !== 'cloudflare', 'only for production host configurations');

	interface SwaConfig {
		mimeTypes: Record<string, string>;
	}
	const config = (): SwaConfig =>
		JSON.parse(readFileSync('build/staticwebapp.config.json', 'utf8')) as SwaConfig;
	const mediaType = (t: string | undefined) => t?.split(';')[0]!.trim().toLowerCase();
	const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

	test('every file type in the build is served as is, with its content type', async ({
		request
	}) => {
		test.skip(server !== 'swa', 'Azure needs an explicit MIME mapping for each extension');
		test.setTimeout(240_000);
		const { mimeTypes } = config();
		const hostFiles = new Set<string>(HOST_FILES);
		// The smallest file of each type, except pages with their own URL rules.
		const pick = new Map<string, { path: string; size: number }>();
		const walk = (dir: string) => {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				const p = join(dir, e.name);
				if (e.isDirectory()) walk(p);
				else {
					const path = '/' + relative('build', p).split(sep).join('/');
					const ext = extname(path).toLowerCase();
					const size = statSync(p).size;
					if (hostFiles.has(path) || path === '/index.html' || path === '/404.html') continue;
					if (!pick.has(ext) || size < pick.get(ext)!.size) pick.set(ext, { path, size });
				}
			}
		};
		walk('build');
		expect([...pick.keys()].sort()).toEqual(Object.keys(mimeTypes).sort());
		const problems: string[] = [];
		for (const [ext, { path }] of pick) {
			const res = await request.get(path.slice(1));
			const type = mediaType(res.headers()['content-type']);
			if (res.status() !== 200) problems.push(`${path}: HTTP ${res.status()}`);
			else if (type !== mediaType(mimeTypes[ext])) problems.push(`${path}: ${type}`);
			// The bytes the app sees (after any Content-Encoding) are the file in the build.
			else if (sha256(await res.body()) !== sha256(readFileSync(`build${path}`)))
				problems.push(
					`${path}: different bytes (${res.headers()['content-encoding'] ?? 'no'} encoding)`
				);
		}
		expect(problems).toEqual([]);
	});

	test('Workers serves the engines with isolation headers but not local models or host configs', async ({
		request
	}) => {
		test.skip(server !== 'cloudflare', 'only for Workers Static Assets');
		for (const path of [...HOST_FILES, '/models/README.md'])
			expect((await request.head(path)).status(), path).toBe(404);
		for (const [path, type] of [
			['service-worker.js', 'text/javascript'],
			[vendorFile('vendor/tesseract/worker.min.js'), 'text/javascript'],
			[vendorFile('vendor/ort/ort-wasm-simd-threaded.mjs'), 'text/javascript'],
			[vendorFile('vendor/ort/ort-wasm-simd-threaded.wasm'), 'application/wasm']
		] as const) {
			const asset = await request.head(path);
			expect(asset.status(), path).toBe(200);
			expect(mediaType(asset.headers()['content-type']), path).toBe(type);
			for (const [name, value] of Object.entries(securityHeaders(connectOrigins)))
				expect(asset.headers()[name.toLowerCase()], `${path}: ${name}`).toBe(value);
		}
	});

	test('what a visitor installs is revalidated and may be compressed', async ({ request }) => {
		const { version } = JSON.parse(readFileSync('build/_app/version.json', 'utf8')) as {
			version: string;
		};
		for (const [file, type] of [
			['service-worker.js', 'text/javascript'],
			['_app/offline.json', 'application/json']
		] as const) {
			const res = await request.get(file === 'service-worker.js' ? file : `${file}?v=${version}`);
			expect(res.status(), file).toBe(200);
			expect(mediaType(res.headers()['content-type']), file).toBe(type);
			expect(res.headers()['cache-control'], file).toBe('public, no-cache');
			for (const [name, value] of Object.entries(securityHeaders(connectOrigins)))
				expect(res.headers()[name.toLowerCase()], `${file}: ${name}`).toBe(value);
			expect(sha256(await res.body()), file).toBe(sha256(readFileSync(`build/${file}`)));
		}
		for (const file of ['_app/version.json', 'manifest.webmanifest'])
			expect((await request.head(file)).headers()['cache-control'], file).toBe('public, no-cache');
	});

	test('caching, trailing slashes and the 404 page', async ({ request }) => {
		// As a browser asks for a page. With `no-transform`, Cloudflare would send it uncompressed.
		for (const [path, file] of [
			['./', 'index.html'],
			['tools/merge-pdf', 'tools/merge-pdf.html']
		] as const) {
			const doc = await request.get(path, { headers: { Accept: 'text/html' } });
			expect(doc.status()).toBe(200);
			expect(doc.headers()['cache-control']).toBe('public, no-cache');
			expect(await doc.text()).toBe(readFileSync(`build/${file}`, 'utf8'));
		}
		const script = readFileSync('build/index.html', 'utf8').match(
			/\/_app\/immutable\/[^"']+\.js/
		)?.[0];
		expect(script).toBeTruthy();
		for (const path of [script!.slice(1), vendorFile('vendor/tesseract/worker.min.js')]) {
			const asset = await request.head(path);
			expect(asset.status(), path).toBe(200);
			expect(asset.headers()['cache-control'], path).toBe('public, max-age=31536000, immutable');
		}
		for (const path of [
			'service-worker.js',
			'manifest.webmanifest',
			'_app/version.json',
			'_app/offline.json'
		])
			expect((await request.head(path)).headers()['cache-control'], path).toContain('no-cache');

		// Azure also serves the slash URL. Workers redirects both spellings to the page's URL.
		const slash = await request.get('tools/', { maxRedirects: 0 });
		if (server === 'cloudflare') {
			expect(slash.status()).toBe(307);
			expect(new URL(slash.headers()['location']!, baseURL).pathname).toBe('/tools');
		} else {
			expect(slash.status()).toBe(200);
			expect(await slash.text()).toBe(readFileSync('build/tools.html', 'utf8'));
		}
		const file = await request.get('tools.html?from=test', { maxRedirects: 0 });
		expect(file.status()).toBe(server === 'cloudflare' ? 307 : 301);
		const to = new URL(file.headers()['location']!, baseURL);
		expect(to.pathname + to.search).toBe('/tools?from=test');

		// The app's 404 page, which renders "This page isn't on the menu" in the browser.
		const missing = await request.get('_app/immutable/no-such-file.js');
		expect(missing.status()).toBe(404);
		expect(await missing.text()).toBe(readFileSync('build/404.html', 'utf8'));
	});
});

test('a page opened with a trailing slash still works', SMOKE, async ({ page }) => {
	test.skip(server !== 'swa' && server !== 'cloudflare', 'only for production host configurations');
	await page.goto('tools/merge-pdf/');
	await expect(page.locator('h1')).toHaveText('Merge PDF');
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: /How to use/ })).toBeVisible();
});

test(
	'the favicon fallback serves real icons without another offline download',
	BASE,
	async ({ request }) => {
		const icon = await request.get('favicon.ico', { maxRedirects: 0 });
		expect(icon.status()).toBe(200);
		expect(icon.headers()['content-type']).toMatch(/^image\/(x-icon|vnd\.microsoft\.icon)\b/);
		const images = icoImages(await icon.body());
		expect(images.map((i) => pngSize(i.data))).toEqual([
			{ width: 16, height: 16 },
			{ width: 32, height: 32 }
		]);
		const offline = await (await request.get('_app/offline.json')).text();
		expect(offline).toContain('/favicon.svg');
		expect(offline).not.toContain('/favicon.ico');
	}
);

test('the web app manifest stays inside the site', BASE_SMOKE, async ({ request }) => {
	const res = await request.get('manifest.webmanifest');
	expect(res.ok()).toBe(true);
	const m = (await res.json()) as {
		id: string;
		start_url: string;
		scope: string;
		icons: { src: string }[];
		shortcuts: { url: string }[];
		file_handlers: { action: string }[];
		share_target: { action: string };
	};
	const at = (u: string) => new URL(u, baseURL).href;
	expect(at(m.scope)).toBe(baseURL);
	expect(at(m.start_url)).toBe(`${baseURL}?source=pwa`);
	for (const u of [m.id, m.share_target.action, ...m.file_handlers.map((f) => f.action)])
		expect(at(u).startsWith(baseURL), u).toBe(true);
	for (const u of [...m.icons.map((i) => i.src), ...m.shortcuts.map((s) => s.url)]) {
		expect(at(u).startsWith(baseURL), u).toBe(true);
		expect((await request.get(at(u))).ok(), u).toBe(true);
	}
});

test('command palette finds and opens a tool', BASE_SMOKE, async ({ page }) => {
	await page.goto('./');
	await page.keyboard.press('ControlOrMeta+k');
	const input = page.getByRole('combobox');
	await expect(input).toBeFocused();
	await input.fill('merge');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/tools\/merge-pdf$/);
});

test.describe('when lazily loaded code arrives late or not at all', () => {
	// Without the service worker, so the routes below see every request.
	test.use({ serviceWorkers: 'block' });

	async function blockCatalogue(route: Route) {
		const response = await route.fetch();
		const body = await response.text();
		if (['Merge PDF', 'Compress image', 'Unit converter'].every((t) => body.includes(t)))
			return route.abort();
		await route.fulfill({ response });
	}

	test(
		'starter cards survive a failed personal catalogue without offering an unfiltered share',
		BASE,
		async ({ page, guard }) => {
			// Visiting the builder first would put the catalogue in WebKit's module cache.
			await page.addInitScript(() => {
				const saved = {
					id: 'local',
					schema: 'recipe/1',
					name: 'Saved PDF',
					created: 1,
					updated: 1,
					runs: 0,
					steps: [{ tool: 'pdf.merge', v: 1, params: {} }]
				};
				localStorage.setItem('tiffin:recipes', JSON.stringify([saved]));
			});
			guard.allow(/^Failed to load resource/);
			await page.route(/\/_app\/immutable\/.+\.js$/, blockCatalogue);
			await page.goto('recipes');
			const mine = page.getByRole('region', { name: /Your recipes/ });
			await expect(mine.getByRole('status')).toContainText("Couldn't load tool names or sharing");
			await expect(mine.getByRole('button', { name: 'Copy share link' })).toBeDisabled();
			await expect(mine.getByRole('button', { name: 'Delete' })).toBeEnabled();
			const starters = page.getByRole('region', { name: 'Starter recipes' }).getByRole('link');
			await expect(starters).toHaveCount(21);
			await starters.filter({ hasText: 'Email-ready PDF' }).click();
			await expect(page.getByRole('list', { name: 'Recipe steps' }).getByRole('link')).toHaveCount(
				3
			);
		}
	);

	test('the palette opens what was typed before its catalogue arrived', BASE, async ({ page }) => {
		await page.goto('./');
		// From here on, lazy chunks (the catalogue among them) take 1.5 s to arrive.
		await page.route(/\/_app\/immutable\/.+\.js$/, async (route) => {
			await new Promise((r) => setTimeout(r, 1500));
			await route.continue();
		});
		await page.keyboard.press('ControlOrMeta+k');
		const input = page.getByRole('combobox');
		await expect(input).toBeFocused();
		await expect(page.getByText('Loading tools…')).toBeVisible();
		await input.fill('merge');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/tools\/merge-pdf$/);
	});

	// WebKit reported this one ("Importing a module script failed"), so it's @smoke: in the quick WebKit run too.
	test(
		'leaving the home page while it loads recent tools reports no error',
		BASE_SMOKE,
		async ({ page }) => {
			await page.goto('tools/merge-pdf');
			await page.route(/\/_app\/immutable\/.+\.js$/, async (route) => {
				await new Promise((r) => setTimeout(r, 1500));
				await route.continue();
			});
			// The home page now shows merge-pdf as a recent tool, which needs the catalogue: leave before it arrives.
			await page.goto('./');
			await page.goto('privacy');
			await expect(page.locator('h1')).toBeVisible();
		}
	);

	/** Every build file, for code that's asked for once a page is open. */
	const LATER = /\/_app\/immutable\/.+\.js$/;
	const CROP = 'Rotate left';
	const OFFICE = 'LibreOffice for your browser';
	const MARKDOWN = 'SAFE_FOR_TEMPLATES';
	const AGE = 'Next birthday';
	const PDFJS = 'InvalidPDFException';

	// WebKit reported these too. The code never arrives, so each page is always left while it loads.
	test(
		'leaving a tool while it, its controls or libraries load reports no error',
		SMOKE,
		async ({ page }) => {
			for (const [path, text] of [
				['tools/crop-image', CROP],
				['tools/excel-to-pdf', OFFICE],
				['tools/markdown-editor', MARKDOWN],
				['tools/age-calculator', AGE]
			] as const) {
				const code = codeWith(text);
				await page.route(code, () => {});
				const loading = page.waitForRequest(code);
				// Code that never arrives can hold back WebKit's load event.
				await page.goto(path, { waitUntil: 'commit' });
				await loading;
				await page.goto('privacy');
				await expect(page.locator('h1')).toBeVisible();
			}
		}
	);

	const png = pngFile('a.png', makePng(90, 60));
	const PARTS: {
		what: string;
		path: string;
		/** Code that loads with the page. Without it, the part loads when `use` asks for it. */
		code?: string;
		use?: (page: Page) => Promise<unknown>;
		shows: (page: Page) => Locator;
	}[] = [
		{
			what: 'crop area',
			path: 'tools/crop-image',
			code: CROP,
			use: (page) => page.locator('input[type=file]').first().setInputFiles(png),
			shows: (page) => page.getByRole('region', { name: 'Crop area' })
		},
		{
			what: 'cutting plan',
			path: 'tools/split-video-into-parts',
			code: 'Where it will be cut',
			use: (page) =>
				page
					.locator('input[type=file]')
					.first()
					.setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(16) }),
			shows: (page) => page.getByRole('region', { name: 'Where it will be cut' })
		},
		{
			what: 'Office engine card',
			path: 'tools/excel-to-pdf',
			code: OFFICE,
			shows: (page) => page.getByText('Office engine', { exact: true })
		},
		{
			what: 'Markdown preview',
			path: 'tools/markdown-editor',
			code: MARKDOWN,
			// Phones show one side at a time.
			use: async (page) => {
				await expect(page.locator('#md-in')).toBeVisible();
				const preview = page.getByRole('radio', { name: 'Preview' });
				if (await preview.isVisible()) await preview.click();
			},
			shows: (page) => page.locator('article').getByRole('heading', { name: 'Lists' })
		},
		{
			what: 'invoice preview',
			path: 'tools/invoice-generator',
			code: PDFJS,
			// On a phone it's below the form, and loads when somebody gets there.
			use: (page) =>
				page
					.getByRole('img', { name: 'Preview of page 1 of the PDF' })
					.evaluate((paper) => paper.scrollIntoView()),
			shows: (page) => page.locator('canvas[width]')
		},
		{
			what: 'password check',
			path: 'tools/password-generator',
			use: (page) => page.getByLabel('Password to check').fill('correct horse'),
			shows: (page) => page.getByText(/cracked in/)
		},
		{
			what: 'metadata list',
			path: 'tools/remove-hidden-metadata',
			use: (page) => page.locator('input[type=file]').first().setInputFiles(png),
			shows: (page) => page.getByText('Nothing hidden found')
		},
		{
			what: 'note QR code',
			path: 'tools/encrypted-note',
			use: async (page) => {
				await page.getByRole('textbox', { name: 'Note' }).fill('Lunch at one');
				await page.getByRole('button', { name: 'Create encrypted link' }).click();
				await page.getByRole('button', { name: 'QR code' }).click();
			},
			// The library sizes the canvas it draws on.
			shows: (page) => page.locator('canvas[style]')
		},
		{
			what: '2FA QR code',
			path: 'tools/2fa-code-generator',
			use: async (page) => {
				await page.getByLabel(/^Secret key/).fill('JBSW Y3DP EHPK 3PXP');
				await page.getByRole('button', { name: 'Add', exact: true }).click();
				await page.getByRole('button', { name: 'Show QR' }).click();
			},
			shows: (page) => page.locator('canvas[style]')
		},
		{
			what: 'way from a table to SQL',
			path: 'tools/csv-studio',
			use: async (page) => {
				await page.getByRole('button', { name: 'Try with sample data' }).click();
				await page.getByRole('button', { name: 'Query with SQL' }).click();
			},
			shows: (page) => page.getByRole('heading', { level: 1, name: /SQL/ })
		},
		{
			what: 'sample for a tool',
			path: 'tools/image-to-svg',
			use: (page) => page.getByRole('button', { name: 'Try a sample' }).click(),
			shows: (page) => page.getByRole('region', { name: 'Input files' })
		},
		{
			what: 'sample picture for the colour picker',
			path: 'tools/colour-picker',
			use: (page) => page.getByRole('button', { name: 'Try a sample picture' }).click(),
			shows: (page) => page.getByRole('application')
		},
		{
			what: 'puzzle preview',
			path: 'tools/word-search-maker',
			use: (page) => page.getByRole('button', { name: 'Hindi sample' }).click(),
			shows: (page) => page.getByRole('img', { name: 'Puzzle with 10 hidden words' })
		}
	];
	for (const { what, path, code, use, shows } of PARTS)
		test(`the ${what} says so when its code can't load, and recovers`, async ({ page, guard }) => {
			guard.allow(/^Failed to load resource/);
			// WebKit's own phone-style video controls can't load their icons in Playwright's build and log it.
			guard.allow(/^Button failed to load, iconName = [\w-]+-placard/);
			const missing = code ? codeWith(code) : LATER;
			if (code) await page.route(missing, (route) => route.abort());
			await page.goto(path);
			if (!code) {
				await page.waitForLoadState('networkidle');
				await page.route(missing, (route) => route.abort());
			}
			await use?.(page);
			const failed = page.getByRole('alert').filter({ hasText: "This tool couldn't load." });
			await expect(failed).toBeVisible();
			await page.unroute(missing);
			await failed.getByRole('button', { name: 'Try again' }).click();
			await expect(shows(page)).toBeVisible();
			await expect(failed).toHaveCount(0);
		});

	test('a PDF tool brings its code with the first file, and says so when that fails or takes long', async ({
		page,
		guard
	}) => {
		guard.allow(/^Failed to load resource/);
		const code = codeWith('Fit the visible page');
		const pdf = pdfFile('plan.pdf', await makePdf(['1']));
		const choose = () => page.locator('input[type=file]').first().setInputFiles(pdf);
		const opening = page.getByText('Opening PDF…');
		const opened = page.getByRole('heading', { name: 'Fit the visible page' });
		await page.route(code, (route) => route.abort());
		await page.goto('tools/pdf-page-layout');
		await choose();
		await expect(page.getByRole('alert')).toContainText("This tool couldn't load.");
		await page.unroute(code);

		const arrive = await holdBack(page, code);
		await choose();
		await expect(opening).toBeVisible();
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect(page.getByText('Cancelled. No files changed.')).toBeVisible();
		await choose();
		await expect(opening).toBeVisible();
		await expect(page.getByText('Cancelled. No files changed.')).toHaveCount(0);
		arrive();
		await expect(opened).toBeVisible();
	});

	test('a fast connection gets the engine of a tool before it is used', async ({ page }) => {
		await page.addInitScript(() =>
			Object.defineProperty(navigator, 'connection', {
				value: { effectiveType: '4g', downlink: 10 }
			})
		);
		const engine = page.waitForRequest(codeWith(PDF_WRITER));
		await page.goto('tools/pdf-annotator');
		await engine;
	});

	test("Settings says so when it can't remove the Office engine, and then removes it", async ({
		page,
		guard
	}) => {
		guard.allow(/^Failed to load resource/);
		const packs = JSON.parse(readFileSync('../../packages/tools/src/ai/packs.json', 'utf8')) as {
			id: string;
			files: { path: string }[];
		}[];
		const from = new URL(packsUrl ? packsUrl.replace(/\/?$/, '/') : 'models/', baseURL).href;
		const urls = packs
			.find((pack) => pack.id === 'office')!
			.files.map(({ path }) => from + path.slice('/models/'.length));
		// Settings goes by the addresses that are saved, so empty files stand in for the real ones.
		await page.goto('about');
		await page.evaluate(
			async ([name, urls]) => {
				const cache = await caches.open(name);
				for (const url of urls) await cache.put(url, new Response(''));
			},
			[PACK_CACHE, urls] as const
		);
		await page.getByRole('link', { name: 'Settings', exact: true }).click();
		const engine = page.getByRole('listitem').filter({ hasText: 'LibreOffice' });
		const remove = engine.getByRole('button', { name: 'Remove Office engine' });
		await expect(remove).toBeVisible();
		await page.waitForLoadState('networkidle');
		await page.route(LATER, (route) => route.abort());
		await remove.click();
		await expect(engine).toContainText("This tool couldn't load.");
		await page.unroute(LATER);
		await remove.click();
		await expect(remove).toHaveCount(0);
		await expect(engine).not.toContainText("This tool couldn't load.");
		const left = await page.evaluate(
			async (name) => (await (await caches.open(name)).keys()).map((request) => request.url),
			PACK_CACHE
		);
		expect(left.filter((url) => urls.includes(url))).toEqual([]);
	});

	test("a 2FA image scan says so when its scanner can't load, and recovers", async ({
		page,
		guard
	}) => {
		guard.allow(/^Failed to load resource/);
		await page.goto('tools/2fa-code-generator');
		const image = page.locator('input[type=file]').first();
		await expect(image).toBeAttached();
		await page.route(LATER, (route) => route.abort());
		await image.setInputFiles(png);
		await expect(page.getByText("This tool couldn't load.")).toBeVisible();
		await expect(page.getByText('Reading the code…')).toHaveCount(0);
		await page.unroute(LATER);
		await image.setInputFiles(png);
		await expect(page.getByText('No QR code found in “a.png”.')).toBeVisible();
	});

	test("camera scans stop and say so when their scanner can't load", async ({
		page,
		guard,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'Not every WebKit build can play a canvas as a camera.');
		guard.allow(/^Failed to load resource/);
		await page.addInitScript(() => {
			const camera = () => {
				const canvas = document.createElement('canvas');
				const g = canvas.getContext('2d')!;
				setInterval(() => g.fillRect(0, 0, 300, 150), 50);
				return Promise.resolve(canvas.captureStream(20));
			};
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: camera });
		});
		await page.route(codeWith('micro_qr_code'), (route) => route.abort());
		for (const [path, name] of [
			['tools/qr-codes', 'Use camera'],
			['tools/2fa-code-generator', 'Scan with camera']
		] as const) {
			await page.goto(path);
			if (path === 'tools/qr-codes') await page.getByRole('radio', { name: 'Scan' }).click();
			const start = page.getByRole('button', { name });
			await start.click();
			await expect(page.getByText("This tool couldn't load.")).toBeVisible();
			await expect(start).toBeVisible();
			await expect(page.locator('video')).toHaveCount(0);
		}
	});

	test('the Hash tab needs nothing more once its page is open', async ({ page }) => {
		await page.goto('tools/encode-decode-hash');
		const tab = page.getByRole('radio', { name: 'Hash', exact: true });
		await expect(tab).toBeVisible();
		await page.route(LATER, (route) => route.abort());
		await tab.click();
		for (const hash of [
			'9e107d9d372bb6826bd81d3542a419d6',
			'2fd4e1c67a2d28fced849ee1bb76e7391b93eb12'
		])
			await expect(page.getByText(hash)).toBeVisible();
	});

	test("Download all says so when it can't load the ZIP tool", async ({ page, guard }) => {
		await page.goto('tools/compress-image');
		// The full catalogue (the ZIP tool's way in) never arrives; nothing else is held back.
		await page.route(/\/_app\/immutable\/.+\.js$/, blockCatalogue);
		guard.allow(/^Failed to load resource/);
		// The first page preloaded from a link (by the pointer resting on it, perhaps before it's moved there).
		const preloading = page.waitForRequest(/\/_app\/immutable\/nodes\//);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('a.png', makePng(90, 60)), pngFile('b.png', makePng(60, 90))]);
		await page.getByRole('button', { name: 'Compress image · 2 files' }).click();
		await page.getByRole('button', { name: 'Download all (.zip)' }).click();
		await expect(page.getByText("Couldn't put the files in a ZIP")).toBeVisible();

		// The recipe builder doesn't arrive either. A failed preload isn't reported until the link is followed.
		const pages = /\/_app\/immutable\/nodes\//;
		await page.route(pages, (route) => route.abort());
		const failed = /^Tiffin: unexpected error at \S*\/recipes\/new/;
		const reported: string[] = [];
		page.on('console', (m) => failed.test(m.text()) && reported.push(m.text()));
		guard.allow(failed);
		const recipe = page.getByRole('link', { name: /Build your own/ });
		await recipe.hover();
		await preloading;
		await page.waitForTimeout(1000);
		expect(reported).toEqual([]);
		await recipe.click();
		await expect(page.getByText('Something went wrong on this page.')).toBeVisible();
		expect(reported.length).toBeGreaterThan(0);

		// Starter recipes bring just their own steps, so the missing catalogue doesn't break them.
		await page.unroute(pages);
		await page.goto('recipes/privacy-clean-photos');
		await expect(page.getByRole('list', { name: 'Recipe steps' }).getByRole('link')).toHaveCount(5);
	});
});

test('Magic Drop suggests tools and recipes for a dropped PDF', BASE_SMOKE, async ({ page }) => {
	await page.goto('./');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([pdfFile('report.pdf', await makePdf(['1', '2']))]);
	await expect(
		page.getByRole('heading', { name: /What should we do with “report.pdf”/ })
	).toBeVisible();
	let loads = 0;
	page.on('load', () => loads++);
	await page.getByRole('button', { name: /Compress PDF/ }).click();
	await expect(page).toHaveURL(/\/tools\/compress-pdf$/);
	// Handoff is in-memory: it survives client-side navigation and the service worker taking over.
	await expect(page.getByText('report.pdf').first()).toBeVisible();
	expect(loads, 'the page reloaded and lost the hand-off').toBe(0);
});

test(
	'claims open source, links the source and ships security.txt only while the source is published',
	SMOKE,
	async ({ page, request }) => {
		// SOURCE_URL is the public repository (README → Deploy); empty, the site makes none of these claims.
		const claims = sourceUrl ? 1 : 0;
		const linksToSource = async (name: string, scope = page.locator('body')) => {
			const links = scope.getByRole('link', { name, exact: true });
			await expect(links).toHaveCount(claims);
			if (claims) await expect(links).toHaveAttribute('href', sourceUrl);
		};
		await page.goto('./');
		await expect(
			page.getByRole('list', { name: 'Guarantees' }).getByText('Open source')
		).toHaveCount(claims);
		await expect(page.locator('footer').getByText(/open source/i)).toHaveCount(claims);
		await linksToSource('Source code', page.locator('footer'));
		await page.goto('about');
		await expect(page.getByText('Open source.', { exact: true })).toHaveCount(claims);
		await linksToSource('Read the code');
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			claims ? /free, open-source toolbox/ : /free toolbox/
		);
		await page.goto('privacy');
		await linksToSource('public');
		// Its contacts live in the repository: the security advisories and SECURITY.md.
		const txt = await request.get('.well-known/security.txt');
		expect(txt.status()).toBe(claims ? 200 : 404);
		if (!claims) return;
		expect(txt.headers()['content-type']).toMatch(/^text\/plain/);
		expect((await txt.text()).split('\n')).toEqual(
			expect.arrayContaining([
				`Contact: ${sourceUrl}/security/advisories/new`,
				`Canonical: ${siteUrl}/.well-known/security.txt`,
				`Policy: ${sourceUrl}/blob/main/SECURITY.md`
			])
		);
	}
);

test(
	'the About page links the pinned source of every copyleft component',
	SMOKE,
	async ({ page, request }) => {
		const declared = JSON.parse(readFileSync('src/lib/copyleft.json', 'utf8')) as {
			source: string;
			build?: string;
			patches?: string[];
		}[];
		expect(declared.length).toBeGreaterThan(0);
		await page.goto('about');
		const sources = page.getByRole('region', { name: 'Source code of copyleft components' });
		// Repository files (our patches, build scripts) are published with the build, as deployed.
		const published = async (kind: string, file: string) => {
			const link = sources.locator(`a[href$="/licenses/${kind}/${file.split('/').pop()}"]`);
			const res = await request.get((await link.first().getAttribute('href'))!);
			expect(await res.text(), file).toBe(readFileSync(`../../${file}`, 'utf8'));
		};
		for (const c of declared) {
			for (const [kind, ref] of [
				['source', c.source],
				['build', c.build]
			] as const) {
				if (ref && /^https:/.test(ref))
					await expect(sources.locator(`a[href="${ref}"]`).first()).toBeVisible();
				else if (ref) await published(kind, ref);
			}
			for (const patch of c.patches ?? []) await published('patches', patch);
		}
	}
);

test(
	'every licence links to its text, and the notices cover each package',
	SMOKE,
	async ({ page, request }) => {
		await page.goto('about');
		const texts = await page
			.locator('a[href*="/licenses/texts/"]')
			.evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute('href') ?? ''))]);
		expect(texts.length).toBeGreaterThan(8);
		for (const href of texts) {
			const res = await request.get(href);
			expect(res.status(), href).toBe(200);
			expect(res.headers()['content-type'], href).toMatch(/^text\/plain/);
		}
		const href = await page.getByRole('link', { name: 'third-party notices' }).getAttribute('href');
		const notices = await (await request.get(href!)).text();
		// Each package's licence files and copyright notices, including ones added for code compiled into it.
		for (const name of ['@cantoo/pdf-lib', 'pdfjs-dist', 'onnxruntime-web', 'tesseract.js-core'])
			expect(notices, name).toContain(`\n${name} `);
		expect(notices).toContain('Copyright (c) Microsoft Corporation');
		expect(notices).toContain('Independent JPEG Group');
	}
);

test('privacy center shows nothing has been sent', SMOKE, async ({ page }) => {
	await page.goto('privacy');
	await expect(page.getByRole('heading', { name: 'Nothing has left this device' })).toBeVisible();
});
