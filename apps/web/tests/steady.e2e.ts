import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { basePath } from '../site.config.js';
import { expect, test } from './fixtures';

// A tool's own code loads after its page. Until then the page keeps its room free (StudioHost.svelte, with the heights
// in src/lib/studios/heights.json), so what somebody is already reading stays where it is.

const TOOLS = readdirSync('build/tools').filter(
	(name) =>
		name.endsWith('.html') &&
		readFileSync(`build/tools/${name}`, 'utf8').includes('<div class="info no-print')
);
const SCREENS = {
	phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
	laptop: { viewport: { width: 1366, height: 768 } }
};
const GROUPS = 3;
/** Google calls 0.1 good. The measure is the part of the screen that moves, times how far. */
const LIMIT = 0.05;

/** With its page, a tool may take this much before it's used, in KB. Its engines come when they're needed. */
const WEIGHT = 350;
const sizes = new Map<string, number>();
/** Compressed, in KB. */
function weigh(url: string): number {
	const file = `build${decodeURI(new URL(url).pathname).slice(basePath.length)}`;
	if (!sizes.has(file)) sizes.set(file, gzipSync(readFileSync(file)).length / 1024);
	return sizes.get(file)!;
}

interface Moves {
	/** Where the text below the tool starts, in the page as delivered and once the tool is there. */
	from: number;
	to: number;
	/** What the browser saw moving by itself. */
	seen: number;
}

for (const [name, screen] of Object.entries(SCREENS))
	test.describe(`on a ${name}`, () => {
		test.use(screen);

		for (let group = 0; group < GROUPS; group++)
			test(`tool pages stay still and light while they load (${group + 1}/${GROUPS})`, async ({
				page
			}) => {
				test.skip(test.info().project.name !== 'chromium', 'Only Chromium measures what moves.');
				test.setTimeout(240_000);
				await page.addInitScript(() => {
					const moves = { from: 0, to: 0, seen: 0 };
					const start = () => document.querySelector('.info')!.getBoundingClientRect().top;
					Object.assign(window, { moves, start });
					document.addEventListener('DOMContentLoaded', () => (moves.from = start()));
					new PerformanceObserver((list) => {
						for (const shift of list.getEntries() as (PerformanceEntry & { value: number })[])
							moves.seen += shift.value;
					}).observe({ type: 'layout-shift', buffered: true });
					// Nothing is loaded ahead of its use with Data Saver.
					Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
				});
				const { width, height } = screen.viewport;
				const jumps: string[] = [];
				const heavy: string[] = [];
				for (const file of TOOLS.filter((_, i) => i % GROUPS === group)) {
					const path = `tools/${file.replace(/\.html$/, '')}`;
					await page.goto(path);
					await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
					const { from, to, seen, loaded } = await page.evaluate(async () => {
						const { moves, start } = window as unknown as { moves: Moves; start: () => number };
						// Until nothing has moved for a while.
						for (let still = 0; still < 6; still++) {
							const before = start();
							await new Promise((done) => setTimeout(done, 50));
							if (start() !== before) still = 0;
						}
						const loaded = performance.getEntriesByType('resource').map((file) => file.name);
						return { ...moves, to: start(), loaded };
					});
					const part = Math.max(0, height - Math.min(from, to)) / height;
					const jump = part * Math.min(1, Math.abs(to - from) / Math.max(width, height));
					if (Math.max(jump, seen) > LIMIT)
						jumps.push(
							`${path}: ${Math.max(jump, seen).toFixed(2)}, the text below starts at ${Math.round(from)} px, then ${Math.round(to)} px`
						);
					const weight = loaded.reduce((sum, url) => sum + weigh(url), 0);
					if (name === 'phone' && weight > WEIGHT) heavy.push(`${path}: ${Math.round(weight)} KB`);
				}
				expect(
					jumps,
					'pages that move while they load. If a studio got taller or shorter: build, run `pnpm --filter web heights` and commit heights.json'
				).toEqual([]);
				expect(
					heavy,
					`pages of more than ${WEIGHT} KB before their tool is used. Load engines with import() when they're needed, and see loadAhead() in src/lib/ahead.ts`
				).toEqual([]);
			});
	});

test('without scripts, the text follows right below the header', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
	const page = await context.newPage();
	await page.goto('tools/regex-tester');
	const head = (await page.locator('header.head').boundingBox())!;
	const text = (await page
		.getByRole('heading', { name: 'How to use Regex tester' })
		.boundingBox())!;
	expect(text.y - head.y - head.height).toBeLessThan(150);
	await context.close();
});

test.describe('on a first visit in another language', () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('tiffin:prefs', JSON.stringify({ language: 'de' }));
			const seen = Object.assign(window, { inEnglish: false });
			new MutationObserver(() => {
				if (document.querySelector('#json-in') && document.documentElement.lang !== 'de')
					seen.inEnglish = true;
			}).observe(document, { subtree: true, childList: true });
		});
	});
	const editor = '#json-in';
	const inEnglish = () => (window as unknown as { inEnglish: boolean }).inEnglish;

	test('a tool appears once, with its texts', async ({ page }) => {
		await page.route('**/assets/de.*.json', async (route) => {
			await new Promise((done) => setTimeout(done, 400));
			await route.continue();
		});
		await page.goto('tools/json-studio');
		await expect(page.locator(editor)).toBeVisible();
		expect(await page.evaluate(inEnglish)).toBe(false);
	});

	test('a tool does not wait long for its texts', async ({ page }) => {
		let release!: () => void;
		const held = new Promise<void>((done) => (release = done));
		await page.route('**/assets/de.*.json', async (route) => {
			await held;
			await route.continue();
		});
		await page.goto('tools/json-studio');
		await page.locator(editor).fill('{"kept":true}');
		expect(await page.evaluate(inEnglish)).toBe(true);
		release();
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		await expect(page.locator(editor)).toHaveValue('{"kept":true}');
	});
});
