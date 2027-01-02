import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
	captureClipboard,
	expect,
	holdFrames,
	makePdf,
	makePng,
	openMore,
	openToolMenu,
	overflow,
	pdfFile,
	pngFile,
	test
} from './fixtures';
import { phrase, renderMessage, type MessageValues } from '../../../packages/core/src/message';
import { tools } from '../../../packages/tools/src/index';
import { CODE_CACHE } from '../src/lib/cache-names';
import { languages, locales, shield, type Locale } from '../src/lib/i18n/languages';
import { starterGuide } from '../src/routes/recipes/[id]/guides.server';
import { basePath, buyMeACoffeeUrl, siteUrl } from '../site.config.js';

const base = { tag: ['@base', '@smoke'] };
const pack = /\/_app\/immutable\/assets\/(keys|[a-z]{2}(?:-[A-Z]{2})?)\.[^.]+\.json$/;
/** A language's texts. As in the build, a tool's name stands in for a title that only search engines need. */
function messages(locale: Locale) {
	const texts = JSON.parse(readFileSync(`src/lib/i18n/locales/${locale}.json`, 'utf8')) as Record<
		string,
		string
	>;
	for (const { title, seo } of tools) if (seo.title) texts[seo.title] ??= texts[title]!;
	return texts;
}
/** A text with its values as it is in a language that is read from right to left. */
const filled = (text: string, values: MessageValues) =>
	renderMessage(phrase(text, values), undefined, shield);
const picker = (page: Page) => page.getByRole('banner').locator('button[aria-haspopup="dialog"]');

async function choose(page: Page, locale: Locale) {
	await picker(page).press('Enter');
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: languages[locale], exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

test(
	'translated tasks have reciprocal, crawlable public pages before hydration',
	base,
	async ({ request }) => {
		const socialLocales = { en: 'en_US', hi: 'hi_IN', es: 'es_ES' };
		for (const [slug, heading] of [
			['application-file-checker', 'Application file checker'],
			['compress-pdf', 'Compress PDF']
		] as const) {
			const paths = { en: `/tools/${slug}`, hi: `/hi/tools/${slug}`, es: `/es/tools/${slug}` };
			for (const locale of ['en', 'hi', 'es'] as const) {
				const path = paths[locale];
				const response = await request.get(path.slice(1));
				expect(response.status()).toBe(200);
				const html = await response.text();
				const url = `${siteUrl}${path}`;
				expect(html).toContain(`<html lang="${locale}" dir="ltr"`);
				expect(html).toContain('http-equiv="content-security-policy"');
				expect(html).not.toContain('noindex');
				expect(html.match(/rel="canonical"/g)).toHaveLength(1);
				expect(html).toContain(`rel="canonical" href="${url}"`);
				expect(html).toContain(`property="og:url" content="${url}"`);
				expect(html).toContain(`property="og:locale" content="${socialLocales[locale]}"`);
				expect(html).toContain(`itemprop="item" href="${url}"`);
				expect(html.match(/rel="alternate"/g)).toHaveLength(4);
				for (const [lang, target] of Object.entries({ ...paths, 'x-default': paths.en })) {
					expect(html).toContain(`rel="alternate" hreflang="${lang}" href="${siteUrl}${target}"`);
					if (lang !== 'x-default' && lang !== locale)
						expect(html).toContain(`href="${basePath}${target}" lang="${lang}" hreflang="${lang}"`);
				}
				if (locale === 'en') continue;
				const title = html.match(/<title>(.*?)<\/title>/)?.[1];
				const description = html.match(/name="description" content="([^"]+)"/)?.[1];
				const main = html.match(/<main\b[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
				expect(title).toMatch(locale === 'es' ? /Comprobar|Comprimir/ : /जाँचें|कम करें/);
				expect(main).toContain(`>${messages(locale)[heading]}</h1>`);
				expect(main).not.toMatch(/How to use|Related tools|Choose files|Check your files/);
				expect(main).toContain('200 KB');
				expect(main).toMatch(
					locale === 'es' ? /firma digital|firmados digitalmente/ : /डिजिटल हस्ताक्षर/
				);
				expect(description).toMatch(locale === 'es' ? /tamaño/ : /आकार/);
				expect(main).toContain(description);
				const alt = html.match(/property="og:image:alt" content="([^"]+)"/)?.[1];
				expect(alt).toMatch(locale === 'hi' ? /ऑफ़लाइन/ : /Sin conexión/);
				for (const social of ['property="og:', 'name="twitter:']) {
					expect(html).toContain(`${social}title" content="${title}"`);
					expect(html).toContain(`${social}description" content="${description}"`);
					expect(html).toContain(
						`${social}image" content="${siteUrl}/previews/${locale}-${slug}.png"`
					);
					expect(html).toContain(`${social}image:alt" content="${alt}"`);
				}
				expect(
					(await request.get(`previews/${locale}-${slug}.png`)).headers()['content-type']
				).toContain('image/png');
				const other = slug === 'compress-pdf' ? 'application-file-checker' : 'compress-pdf';
				expect(main).toContain(`href="${basePath}/${locale}/tools/${other}"`);
			}
		}
		for (const path of [
			'en/tools/compress-pdf',
			'hi/tools/merge-pdf',
			'es/recipes/run',
			'fr/tools/compress-pdf'
		])
			expect((await request.get(path)).status(), path).toBe(404);
	}
);

test.describe('display preferences', () => {
	test.use({ serviceWorkers: 'block' });

	test(
		'a translated URL hydrates in place and language links and the picker preserve input',
		base,
		async ({ page, baseURL }) => {
			const es = messages('es');
			const hi = messages('hi');
			const app = 'tools/application-file-checker';
			await page.setViewportSize({ width: 320, height: 740 });
			await page.addInitScript(() => {
				if (!localStorage.getItem('tiffin:prefs'))
					localStorage.setItem('tiffin:prefs', JSON.stringify({ language: 'ar', theme: 'light' }));
			});
			const requests: string[] = [];
			const warnings: string[] = [];
			page.on('request', (r) => {
				const lang = pack.exec(r.url())?.[1];
				if (lang) requests.push(lang);
			});
			page.on('console', (m) => {
				if (/hydrat/i.test(m.text())) warnings.push(m.text());
			});
			let release!: () => void;
			const wait = new Promise<void>((done) => (release = done));
			await page.route('**/assets/es.*.json', async (route) => {
				await wait;
				await route.continue();
			});
			const loading = page.waitForRequest('**/assets/es.*.json');
			const opening = page.goto(`es/${app}?private=omit#main`);
			await loading;
			const root = page.locator('html');
			const heading = page.locator('h1');
			try {
				await expect(heading).toHaveText(es['Application file checker']!);
				await expect(root).toHaveAttribute('lang', 'es');
				await expect(root).not.toHaveAttribute('data-ready', 'true');
			} finally {
				release();
			}
			await opening;
			await expect(heading).toHaveText(es['Application file checker']!);
			await expect(root).toHaveAttribute('data-theme', 'light');
			await expect(root).toHaveAttribute('dir', 'ltr');
			await expect(picker(page)).toContainText('Español');
			expect(requests.sort()).toEqual(['es', 'keys']);
			const clipboard = await captureClipboard(page);
			await openToolMenu(page);
			await page.getByRole('button', { name: es['Copy tool link']! }).click();
			expect(await clipboard()).toBe(`${siteUrl}/es/${app}`);
			const photo = page.getByRole('region', { name: es.Photo!, exact: true });
			await photo
				.locator('input[type=file]')
				.setInputFiles(pngFile('private.png', makePng(420, 480)));
			const table = page.getByRole('table');
			await expect(table).toContainText('private.png');
			await page.locator('main a[hreflang=hi]').click();
			await expect(page).toHaveURL(`${baseURL}hi/${app}`);
			await expect(root).toHaveAttribute('lang', 'hi');
			await expect(heading).toHaveText(hi['Application file checker']!);
			await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
				'href',
				`${siteUrl}/hi/${app}`
			);
			await expect(table).toContainText('private.png');
			await expect(table).toContainText(hi.Filename!);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			await page.goBack();
			await expect(heading).toHaveText(es['Application file checker']!);
			await expect(table).toContainText('private.png');
			expect(await page.evaluate(() => localStorage.getItem('tiffin:prefs'))).toContain(
				'"language":"ar"'
			);
			await page.locator('main a[hreflang=en]').click();
			await expect(page).toHaveURL(`${baseURL}${app}`);
			await expect(heading).toHaveText('Application file checker');
			await expect(table).toContainText('private.png');
			await page.locator('main a[hreflang=hi]').click();
			await expect(root).toHaveAttribute('lang', 'hi');
			await choose(page, 'ur');
			await expect(root).toHaveAttribute('dir', 'rtl');
			await expect(table).toContainText('private.png');
			await expect(page).toHaveURL(`${baseURL}hi/${app}`);
			await page.reload();
			// The prerendered lang is already correct before the client router is ready.
			await expect(root).toHaveAttribute('data-ready', 'true');
			await expect(root).toHaveAttribute('lang', 'hi');
			await page.locator('header.top .brand').click();
			await expect(root).toHaveAttribute('lang', 'ur');
			await expect(page).toHaveURL(baseURL!);
			expect(warnings).toEqual([]);
		}
	);

	test('a missing translation never traps the picker or changes the public URL', async ({
		page
	}) => {
		await page.route('**/assets/es.*.json', (route) => route.fulfill({ json: {} }));
		await page.goto('es/tools/compress-pdf');
		await expect(page.getByRole('alert')).toContainText('Could not load this language');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.locator('h1')).toHaveText('Compress PDF');
		await page.unroute('**/assets/es.*.json');
		await choose(page, 'es');
		await expect(page.locator('h1')).toHaveText(messages('es')['Compress PDF']!);
		await expect(page).toHaveURL(/\/es\/tools\/compress-pdf$/);
	});

	test(
		'Hindi PDF compression shows localized errors and hands a result to the Hindi checker',
		base,
		async ({ page, baseURL }) => {
			const hi = messages('hi');
			await page.goto('hi/tools/compress-pdf');
			const main = page.getByRole('main');
			const run = main.getByRole('button', { name: hi['Compress PDF']!, exact: true });
			const pick = main.locator('input[type=file]').first();
			await pick.setInputFiles(pdfFile('bad.pdf', Buffer.from('%PDF-1.7 broken')));
			await run.click();
			await expect(main.getByRole('alert')).toContainText(
				hi["Couldn't read “{name}” as a PDF."]!.replace('{name}', 'bad.pdf')
			);
			await main.getByRole('button', { name: hi.Clear!, exact: true }).click();
			await pick.setInputFiles(pdfFile('form.pdf', await makePdf(['Local'])));
			await page
				.getByRole('combobox', { name: hi.Compression! })
				.selectOption({ label: hi['Fit a target size (KB)']! });
			await expect(main.getByRole('spinbutton')).toHaveValue('200');
			await run.click();
			const result = main.getByRole('region', { name: hi.Results!, exact: true });
			await expect(result).toContainText(hi['Meets size limit']!);
			await result.getByRole('button', { name: hi['Application file checker']! }).click();
			await expect(page).toHaveURL(`${baseURL}hi/tools/application-file-checker`);
			const pdf = page.getByRole('region', { name: hi['Supporting PDF']!, exact: true });
			await pdf.getByRole('button', { name: /form-compressed.pdf/ }).click();
			await expect(pdf.getByRole('table')).toContainText('form-compressed.pdf');
			await expect(pdf).toContainText(hi['Meets checked limits']!);
		}
	);

	test('wrapped text in Urdu has room for letters that hang below their line', async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await page.goto('./');
		await choose(page, 'ur');
		for (const path of ['./', 'tools/images', 'tools/compress-image-to-50kb', 'recipes']) {
			await page.goto(path);
			await expect(page.locator('html')).toHaveAttribute('lang', 'ur');
			const tight = await page.locator('main, footer').evaluateAll((areas) => {
				const found: string[] = [];
				const text = document.createRange();
				for (const area of areas) {
					const nodes = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
					while (nodes.nextNode()) {
						const { parentElement, textContent } = nodes.currentNode;
						text.selectNodeContents(nodes.currentNode);
						const lines = new Set([...text.getClientRects()].map((box) => Math.round(box.top / 4)));
						if (lines.size < 2 || !parentElement?.checkVisibility()) continue;
						const { lineHeight, fontSize } = getComputedStyle(parentElement);
						if (parseFloat(lineHeight) < 1.75 * parseFloat(fontSize)) found.push(textContent!);
					}
				}
				return found;
			});
			expect(tight, path).toEqual([]);
		}
	});

	test('no word breaks in the middle on a small phone, unless with a hyphen', async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await page.goto('./');
		for (const [locale, slugs] of Object.entries({
			en: ['cron-expression-explainer'],
			de: [
				'cron-expression-explainer',
				'chmod-calculator',
				'version-compatibility-calculator',
				'gradient-generator',
				'change-description-helper'
			],
			ta: ['chmod-calculator', 'version-compatibility-calculator', 'gradient-generator'],
			nl: ['word-search-maker', 'css-component-designer']
		}))
			for (const slug of slugs) {
				await page.evaluate(
					(language) => localStorage.setItem('tiffin:prefs', JSON.stringify({ language })),
					locale
				);
				await page.goto(`tools/${slug}`);
				await expect(page.locator('html')).toHaveAttribute('lang', locale);
				const broken = await page.locator('main').evaluate((main) => {
					const found: string[] = [];
					const word = document.createRange();
					const nodes = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
					while (nodes.nextNode()) {
						const { parentElement, textContent } = nodes.currentNode;
						if (!parentElement?.checkVisibility() || parentElement.closest('code, pre')) continue;
						if (getComputedStyle(parentElement).hyphens === 'auto') continue;
						for (const { 0: text, index } of textContent!.matchAll(/[\p{L}\p{M}\u200c\u200d]+/gu)) {
							word.setStart(nodes.currentNode, index);
							word.setEnd(nodes.currentNode, index + text.length);
							const lines = [...word.getClientRects()].filter((box) => box.width > 1);
							if (lines.some((box) => box.top > lines[0]!.top + box.height / 2)) found.push(text);
						}
					}
					return found;
				});
				expect.soft(broken, `${slug} in ${locale}`).toEqual([]);
			}
	});

	test('people’s own text keeps its direction in a right-to-left language', async ({ page }) => {
		const example = page.getByRole('button', {
			name: messages('ar')['Try a sample']!,
			exact: true
		});
		await page.goto('tools/contacts-converter');
		await choose(page, 'ar');
		await example.click();
		// A phone number starts on the left, as everywhere.
		const phone = page.locator('td bdi', { hasText: '+91 98765 43210' }).first();
		const [first, last] = await phone.evaluate((cell) => {
			const text = cell.firstChild!;
			return [0, text.textContent!.length - 1].map((at) => {
				const range = document.createRange();
				range.setStart(text, at);
				range.setEnd(text, at + 1);
				return range.getBoundingClientRect().left;
			});
		});
		expect(first).toBeLessThan(last!);

		await page.goto('tools/email-file-viewer');
		await example.click();
		const mail = page.locator('.mail', { hasText: 'Hello everyone,' });
		await expect(mail).toHaveCSS('direction', 'ltr');
	});

	test('how-to steps name the main button as it reads in the chosen language', async ({ page }) => {
		const ar = messages('ar');
		await page.goto('tools/merge-pdf');
		const step = page.locator('.about ol li').last();
		await expect(step).toHaveText('Press “Merge PDF” and save the result.');
		await choose(page, 'ar');
		await expect(step).toHaveText(
			filled(ar['Press “{tool}” and save the result.']!, { tool: ar['Merge PDF']! })
		);
	});

	test('names and amounts keep their order where people read from right to left, and no marks get out', async ({
		page
	}) => {
		const ar = messages('ar');
		await page.addInitScript(() => localStorage.setItem('tiffin:prefs', '{"language":"ar"}'));
		await page.goto('tools/split-pdf');
		const file = pdfFile('2027-report.pdf', await makePdf(['one', 'two']));
		await page.locator('input[type=file]').first().setInputFiles(file);
		await page.getByRole('combobox', { name: ar['Split by']!, exact: true }).selectOption('size');
		await page.getByRole('button', { name: ar['Split PDF']!, exact: true }).click();
		const text = ar['“{name}” is {size}, already within your limit, so it stays in one file.']!;
		const note = page.getByText(text.slice(0, text.indexOf('{')));
		const size = /[\d.]+ KB/.exec((await note.textContent())!)![0];
		/** Whether its letters stand from left to right. */
		const inOrder = (part: string) =>
			note.evaluate((el: HTMLElement, part) => {
				el.style.whiteSpace = 'nowrap';
				const text = el.firstChild as Text;
				const at = text.data.indexOf(part);
				const range = document.createRange();
				const places = [...part].map((_, i) => {
					range.setStart(text, at + i);
					range.setEnd(text, at + i + 1);
					return range.getBoundingClientRect().left;
				});
				return places.every((left, i) => !i || left > places[i - 1]!);
			}, part);
		expect([await inOrder('2027-report.pdf'), await inOrder(size)]).toEqual([true, true]);

		// What somebody pastes elsewhere has none of the marks that do this, and neither has the tab.
		const marks = /[\u200e\u200f\u2066-\u2069]/;
		await page.goto('tools/paint-and-tile-estimator');
		const copied = await captureClipboard(page);
		await page.getByRole('button', { name: ar['Try a sample']!, exact: true }).click();
		await page.getByRole('button', { name: ar['Copy the list']! }).click();
		await expect.poll(copied).toMatch(/\d/);
		expect(await copied()).not.toMatch(marks);
		expect(await page.getByRole('main').textContent()).toMatch(marks);
		await page.goto('tools');
		await expect(page).toHaveTitle(/^[^\u2066-\u2069]*\d{3}[^\u2066-\u2069]*$/);
	});

	test('every picker choice updates the page without wrapping the header', async ({
		page,
		isMobile
	}) => {
		await page.setViewportSize({ width: isMobile ? 320 : 1440, height: 830 });
		await page.goto('./');
		for (const locale of [...locales.slice(1), 'en'] as const) {
			await choose(page, locale);
			const headline = 'Quick fixes for your files.';
			await expect(page.locator('h1')).toHaveText(
				locale === 'en' ? headline : messages(locale)[headline]!
			);
			await expect(page.locator('html')).toHaveAttribute(
				'dir',
				['ar', 'fa', 'ur'].includes(locale) ? 'rtl' : 'ltr'
			);
			const layout = await page.getByRole('banner').evaluate(async (bar) => {
				await document.fonts.ready;
				const wrapped = [...bar.querySelectorAll('.word, nav a')].filter((el) => {
					const text = document.createRange();
					text.selectNodeContents(el);
					const line = text.getClientRects()[0];
					return line && text.getBoundingClientRect().height > line.height * 1.5;
				});
				return {
					wrapped: wrapped.map((el) => el.textContent),
					overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
				};
			});
			expect(layout, locale).toEqual({ wrapped: [], overflow: false });
		}
	});

	test(
		'keyboard and touch language controls preserve editor state, data and focus',
		base,
		async ({ page }) => {
			const ar = messages('ar');
			const downloads: string[] = [];
			page.on('request', (request) => {
				const locale = pack.exec(request.url())?.[1];
				if (locale) downloads.push(locale);
			});
			await page.goto('tools/json-studio');
			await expect(page.locator('html')).toHaveAttribute('lang', 'en');
			await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
			const editor = page.locator('#json-in');
			const input = '{"Settings":"Tools","name":"{title} <b>kept</b>"}';
			await editor.fill(input);
			await page.getByRole('radio', { name: 'Formatted JSON', exact: true }).click();
			const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
			const url = page.url();
			await expect(picker(page)).toHaveAccessibleName(/Interface language.*English/);
			await picker(page).press('Enter');
			const dialog = page.getByRole('dialog', { name: 'Interface language' });
			await expect(dialog.getByRole('button', { pressed: true })).toBeFocused();
			await expect(dialog.locator('button[lang]')).toHaveText(
				locales.map((code) => languages[code])
			);
			await page.keyboard.press('ArrowRight');
			await expect(dialog.getByRole('button', { name: languages['zh-CN'] })).toBeFocused();
			await page.keyboard.press('End');
			await expect(dialog.getByRole('button', { name: 'فارسی' })).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(picker(page)).toBeFocused();
			expect(downloads).toEqual([]);

			await page.setViewportSize({ width: 320, height: 740 });
			await choose(page, 'ar');
			await expect(picker(page)).toBeFocused();
			await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
			await picker(page).press('Enter');
			await page.keyboard.press('ArrowLeft');
			await expect(
				page.getByRole('dialog').getByRole('button', { name: languages.fa })
			).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(page.locator('h1')).toHaveText(ar['JSON Studio']!);
			await expect(page.locator('#how-h')).toHaveText(
				filled(ar['How to use {title}']!, { title: ar['JSON Studio']! })
			);
			await expect(editor).toHaveValue(input);
			await expect(editor).toHaveCSS('direction', 'ltr');
			await expect(
				page.getByRole('radio', { name: ar['Formatted JSON']!, exact: true })
			).toBeChecked();
			await expect(page.locator('pre.out')).toContainText('"Settings": "Tools"');
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', canonical!);
			expect(page.url()).toBe(url);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				320
			);
			// Phones have the choice in Settings instead.
			await page.setViewportSize({ width: 640, height: 740 });
			await page.getByRole('button', { name: ar['Switch to light theme']! }).click();
			await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
			await choose(page, 'en');
			await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
			await expect(editor).toHaveValue(input);
			expect(downloads.sort()).toEqual(['ar', 'keys']);
		}
	);

	test('the menu opens before its other names are there, and they move nothing', async ({
		page
	}) => {
		const { release } = await holdFrames(page);
		await page.setViewportSize({ width: 640, height: 740 });
		await page.goto('about');
		await picker(page).press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Interface language' });
		await expect(dialog.getByRole('button', { name: languages.en })).toBeFocused();
		const choices = dialog.locator('button[lang]');
		const named = choices.filter({ hasText: /\S/ });
		const places = () =>
			choices.evaluateAll((all: HTMLElement[]) =>
				all.map((b) => [b.offsetLeft, b.offsetTop, b.offsetWidth, b.offsetHeight])
			);
		await expect(named).toHaveCount(1);
		const before = await places();
		await release();
		await expect(named).toHaveCount(locales.length);
		expect(await places()).toEqual(before);
	});

	test('Settings and header follow Auto, remember explicit choices and reset in Privacy', async ({
		page
	}) => {
		const de = messages('de');
		await page.setViewportSize({ width: 1024, height: 768 });
		await page.goto('./');
		await page.evaluate(() =>
			localStorage.setItem('tiffin:prefs', JSON.stringify({ theme: 'system', calm: true }))
		);
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto('settings');
		const root = page.locator('html');
		await expect(page.getByRole('radio', { name: 'Auto' })).toBeChecked();
		await expect(root).toHaveAttribute('data-theme', 'light');
		// Check the visible symbol has real geometry, not just a label or an empty SVG.
		const toggle = page.getByRole('button', { name: 'Switch to dark theme' });
		await expect(toggle.locator('svg:visible')).toHaveCount(1);
		const moon = toggle.locator('.lucide-moon use');
		await expect(moon).toHaveAttribute('href', /#moon$/);
		await expect
			.poll(() => moon.evaluate((el: SVGUseElement) => el.getBBox().width))
			.toBeGreaterThan(12);
		await page.emulateMedia({ colorScheme: 'dark' });
		await expect(root).toHaveAttribute('data-theme', 'dark');
		await page.getByRole('button', { name: 'Switch to light theme' }).click();
		await expect(page.getByRole('radio', { name: 'Day' })).toBeChecked();
		await page.getByRole('combobox', { name: 'Interface language' }).selectOption('de');
		await expect(root).toHaveAttribute('lang', 'de');
		await expect(page.getByRole('radio', { name: de.Light!, exact: true })).toBeChecked();
		await page.getByRole('radio', { name: de.Dark!, exact: true }).click();
		await expect(page.getByRole('button', { name: de['Switch to light theme']! })).toBeVisible();
		// Don't interrupt Settings' Cache API reads by destroying the WebKit context mid-load.
		await expect(page.locator('.packs li').first()).toBeVisible();
		await page.reload();
		await expect(root).toHaveAttribute('lang', 'de');
		await expect(root).toHaveAttribute('data-theme', 'dark');
		await expect(root).toHaveAttribute('data-calm', 'true');
		await expect(page.locator('#locale')).toHaveValue('de');
		await expect(page.locator('.packs li').first()).toBeVisible();
		await page.goto('privacy');
		await page.getByRole('button', { name: de['Erase everything']! }).click();
		await expect(root).toHaveAttribute('lang', 'en');
		await expect(page.getByText('Everything erased from this browser')).toBeVisible();
		await expect(root).not.toHaveAttribute('data-calm');
		expect(await page.evaluate(() => localStorage.getItem('tiffin:prefs'))).toBeNull();
		expect(
			await page.evaluate(async (name) => {
				const cache = await caches.open(name);
				return (await cache.keys()).filter((key) => key.url.endsWith('.json')).length;
			}, CODE_CACHE)
		).toBe(0);
	});

	test(
		"the first paint follows the device's theme, unless the visitor has chosen one",
		base,
		async ({ page }) => {
			// Every theme the page has had, and whether there was anything to paint yet.
			await page.addInitScript(() => {
				const seen: [string | undefined, boolean][] = [];
				Object.assign(window, { themes: seen });
				new MutationObserver(() =>
					seen.push([document.documentElement.dataset.theme, !!document.body])
				).observe(document, { attributeFilter: ['data-theme'], subtree: true });
			});
			const themes = () =>
				page.evaluate(() => (window as unknown as { themes: [string, boolean][] }).themes);
			const root = page.locator('html');
			for (const colorScheme of ['light', 'dark'] as const) {
				await page.emulateMedia({ colorScheme });
				await page.goto('tools/merge-pdf');
				await expect(root).toHaveAttribute('data-theme', colorScheme);
				const [first, ...later] = await themes();
				expect(first).toEqual([colorScheme, false]);
				for (const [theme] of later) expect(theme).toBe(colorScheme);
				await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
					'content',
					colorScheme === 'light' ? /#f7f8fa/i : /#0e0f12/i
				);
			}
			// What an earlier version of the site saved, along with a language, stays.
			await page.evaluate(() =>
				localStorage.setItem('tiffin:prefs', JSON.stringify({ language: 'en', theme: 'dark' }))
			);
			await page.emulateMedia({ colorScheme: 'light' });
			await page.goto('settings');
			await expect(root).toHaveAttribute('data-theme', 'dark');
			await expect(page.getByRole('radio', { name: 'Night' })).toBeChecked();
			expect((await themes()).every(([theme]) => theme === 'dark')).toBe(true);
			await page.getByRole('radio', { name: 'Auto' }).click();
			await expect(root).toHaveAttribute('data-theme', 'light');
		}
	);

	test('shortcut hints name the keys of the device, and touch screens get none', async ({
		page,
		browser,
		baseURL,
		isMobile
	}) => {
		test.skip(isMobile, 'starts from a desktop and makes its own phone');
		const pretend = (platform: string) => {
			Object.defineProperties(Navigator.prototype, {
				platform: { get: () => platform, configurable: true },
				userAgentData: { get: () => undefined, configurable: true }
			});
		};
		for (const [platform, find, paste] of [
			['Win32', 'Ctrl+K', 'Ctrl+V'],
			['MacIntel', '⌘K', '⌘V']
		] as const) {
			await page.addInitScript(pretend, platform);
			await page.goto('tools/merge-pdf');
			await expect(page.getByRole('banner').locator('kbd')).toHaveText(find);
			await expect(page.getByRole('region', { name: 'Add the files' })).toContainText(paste);
			await page.keyboard.press('ControlOrMeta+k');
			await expect(page.getByRole('dialog')).toContainText(find);
			await page.keyboard.press('Escape');
		}
		const phone = await browser.newContext({
			viewport: { width: 390, height: 844 },
			hasTouch: true,
			...(browser.browserType().name() === 'firefox' ? {} : { isMobile: true }),
			serviceWorkers: 'block'
		});
		const touch = await phone.newPage();
		await touch.goto(`${baseURL}tools/merge-pdf`);
		await touch.locator('html[data-ready]').waitFor({ state: 'attached' });
		await expect(touch.getByRole('main')).not.toContainText(/⌘|Ctrl/);
		await expect(touch.getByRole('banner').getByRole('button', { name: /theme/ })).toHaveCount(0);
		await touch.getByRole('button', { name: 'Search' }).tap();
		await expect(touch.getByRole('dialog').getByRole('combobox')).toBeFocused();
		await expect(touch.getByRole('dialog')).not.toContainText(/⌘|Ctrl/);
		await phone.close();
	});

	test('the open language picker has no detectable accessibility violations', async ({ page }) => {
		await page.goto('./');
		await choose(page, 'ar');
		await picker(page).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		const scan = await new AxeBuilder({ page })
			.include('dialog[open]')
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(scan.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
	});

	test('preference changes in another tab preserve active edits, selection and open instructions', async ({
		page,
		context,
		baseURL
	}) => {
		await page.goto('tools/json-studio');
		const editor = page.locator('#json-in');
		const faq = page.locator('.faq details').first();
		await faq.locator('summary').click();
		await editor.fill('{"input":"not saved"}');
		await editor.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(10, 19));
		const other = await context.newPage();
		await other.goto(baseURL!);
		await other.evaluate(() => {
			localStorage.setItem('tiffin:prefs', '{"language":"ar","theme":"light"}');
		});
		await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		await other.close();
		await page.bringToFront();
		await expect(editor).toBeFocused();
		await expect(faq).toHaveAttribute('open', '');
		await expect(editor).toHaveValue('{"input":"not saved"}');
		expect(
			await editor.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])
		).toEqual([10, 19]);
	});

	test('a failed or superseded restore cannot undo an explicit language selection', async ({
		page
	}) => {
		await page.goto('./');
		await page.evaluate(() =>
			localStorage.setItem('tiffin:prefs', '{"language":"de","theme":"light"}')
		);
		await page.route('**/assets/de.*.json', (route) => route.fulfill({ json: {} }));
		await page.goto('settings');
		await expect(page.getByRole('alert')).toContainText('Could not load this language');
		await expect(page.locator('#locale')).toHaveValue('en');
		await choose(page, 'en');
		await page.unroute('**/assets/de.*.json');
		await expect(page.locator('.packs li').first()).toBeVisible();
		await page.reload();
		const saved = () =>
			page.evaluate(
				() =>
					JSON.parse(localStorage.getItem('tiffin:prefs') ?? '{}') as {
						language: string;
						theme: string;
					}
			);
		expect(await saved()).toMatchObject({ language: 'en', theme: 'light' });

		let release: () => void;
		const slow = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/assets/de.*.json', async (route) => {
			await slow;
			await route.continue();
		});
		const loading = page.waitForRequest('**/assets/de.*.json');
		await page.locator('#locale').selectOption('de');
		await loading;
		await choose(page, 'ar');
		release!();
		await page.unrouteAll({ behavior: 'wait' });
		await expect(page.locator('#locale')).toHaveValue('ar');
		expect(await saved()).toMatchObject({ language: 'ar', theme: 'light' });
	});

	test('a mismatched cached index cannot silently swap translations', async ({ page, baseURL }) => {
		await page.goto('tools/merge-pdf');
		// Private WebKit may discard Cache Storage across reloads. Seed it before the first choice.
		const { languages: assets } = JSON.parse(readFileSync('build/_app/offline.json', 'utf8')) as {
			languages: string[];
		};
		const path = assets.find((p) => pack.exec(p)?.[1] === 'keys')!;
		await page.evaluate(
			async ({ name, url }) => {
				const cache = await caches.open(name);
				const index = (await (await fetch(url)).json()) as { names: string[] };
				index.names.reverse();
				await cache.put(url, Response.json(index));
			},
			{ name: CODE_CACHE, url: new URL(path.slice(1), baseURL).href }
		);
		await picker(page).click();
		await page.getByRole('dialog').getByRole('button', { name: languages.de }).click();
		await expect(page.getByRole('alert')).toContainText('Could not load this language');
		await expect(page.locator('h1')).toHaveText('Merge PDF');
		await choose(page, 'de');
		await expect(page.locator('h1')).toHaveText(messages('de')['Merge PDF']!);
	});

	test('blocked preference storage leaves theme and language usable for this tab', async ({
		page
	}) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {
				get() {
					throw new DOMException('Unavailable', 'SecurityError');
				}
			});
		});
		await page.setViewportSize({ width: 1024, height: 768 });
		await page.goto('tools/merge-pdf');
		await page.getByRole('button', { name: 'Switch to light theme' }).click();
		await choose(page, 'de');
		await expect(page.locator('h1')).toHaveText(messages('de')['Merge PDF']!);
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	});

	test('worker errors, hints and choices retranslate without altering selected names or files', async ({
		page
	}) => {
		const de = messages('de');
		const name = 'Settings {line} $&.json';
		await page.goto('tools/format-json');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles({
				name,
				mimeType: 'application/json',
				buffer: Buffer.from('{"a":1,}')
			});
		await page.getByRole('radio', { name: 'Minify' }).click();
		await page.getByRole('button', { name: 'Format JSON', exact: true }).click();
		const error = page.getByRole('main').getByRole('alert');
		await expect(error).toContainText("isn't valid JSON");
		await choose(page, 'de');
		const detail = de["“{name}” isn't valid JSON (line {line}, column {column})."]!.replace(
			'{line}',
			'1'
		)
			.replace('{column}', '8')
			.replace('{name}', () => name);
		await expect(error).toContainText(detail);
		await expect(error).toContainText(de['another key — JSON does not allow trailing commas']!);
		await expect(page.getByRole('radio', { name: de.Minify!, exact: true })).toBeChecked();
		await expect(page.getByRole('list', { name: de['Selected files']! })).toContainText(name);
		await choose(page, 'en');
		await expect(error).toContainText(name);
	});

	test('a rejected selection keeps its limit and mobile panel order across languages', async ({
		page
	}) => {
		const ar = messages('ar');
		await page.setViewportSize({ width: 320, height: 740 });
		await page.goto('tools/images-to-gif');
		const input = page.locator('input[type=file]');
		await input.setInputFiles(pngFile('frame.png', makePng(8, 8)));
		await expect(page.getByRole('heading', { name: 'Frames (1)' })).toBeVisible();
		const file = { name: 'frame.png', mimeType: 'image/png', buffer: Buffer.from('unused') };
		await input.setInputFiles(Array.from({ length: 32 }, () => file));
		const error = page.getByRole('main').getByRole('alert');
		await expect(error).toHaveText('Use up to 32 frames. No frames added.');
		await choose(page, 'ar');
		const issue = filled(ar['Use up to {maxGifFrames} frames.']!, { maxGifFrames: 32 });
		await expect(error).toHaveText(filled(ar['{issue} No frames added.']!, { issue }));
		const output = page.getByRole('region', { name: ar['GIF output']!, exact: true });
		const sequence = page.getByRole('region', { name: ar['Frame sequence']!, exact: true });
		expect((await output.boundingBox())!.y).toBeLessThan((await sequence.boundingBox())!.y);
	});

	test('Brand Kit keeps public actions and sample controls usable in RTL', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 740 });
		const ar = messages('ar');
		await page.goto('recipes/brand-kit');
		await choose(page, 'ar');
		await page.getByRole('button', { name: ar['Try a sample logo']! }).click();
		const results = page.getByRole('region', { name: ar.Results!, exact: true });
		await openMore(results);
		await expect(
			results.getByRole('button', { name: ar['Copy public recipe link']! })
		).toBeVisible();
		await expect(results.getByText(ar['No files or settings included.']!)).toBeVisible();
		if (buyMeACoffeeUrl)
			await expect(results).toContainText(
				ar['An optional tip helps me fix bugs and keep Tiffin free.']!
			);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		await page.getByRole('button', { name: ar['Clear sample']! }).click();
		await expect(results).toHaveCount(0);
		await expect(page.getByRole('button', { name: ar['Try a sample logo']! })).toBeEnabled();
	});

	test(
		'public starter guides and related links retranslate without changing canonical paths',
		base,
		async ({ page, baseURL }) => {
			await page.setViewportSize({ width: 320, height: 740 });
			const ar = messages('ar');
			const start = 'meeting-transcript';
			const next = 'auto-caption-video';
			await page.goto(`recipes/${start}`);
			await choose(page, 'ar');
			for (const id of [start, next]) {
				const guide = starterGuide(id);
				const title = ar[guide.title]!;
				const summary = ar[guide.summary]!;
				await expect(page.locator('h1')).toHaveText(title);
				await expect(page).toHaveTitle(`${title} | Tiffin`);
				await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
					'content',
					summary
				);
				await expect(page.getByText(summary, { exact: true })).toBeVisible();
				await expect(page.getByText(ar[guide.hint]!, { exact: true })).toBeVisible();
				await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
					'href',
					`${siteUrl}/recipes/${id}`
				);
				await expect(page).toHaveURL(`${baseURL}recipes/${id}`);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
				if (id === start) {
					await page
						.getByRole('navigation', { name: ar['Related recipes']! })
						.getByRole('link', { name: ar[starterGuide(next).title]! })
						.click();
				}
			}
			await choose(page, 'en');
			await expect(page.locator('h1')).toHaveText(starterGuide(next).title);
		}
	);

	test('the table for an exact size fits a small phone, also with very long words', async ({
		page
	}) => {
		await page.setViewportSize({ width: 320, height: 740 });
		await page.addInitScript(() => localStorage.setItem('tiffin:prefs', '{"language":"ru"}'));
		await page.goto('tools/compress-pdf-to-100kb');
		await expect(page.getByRole('table').first()).toContainText(messages('ru')['Hard to read']!);
		expect(await overflow(page)).toBe(0);
	});

	test('the tab names a tool in the chosen language, without words that are only for searching', async ({
		page
	}) => {
		const de = messages('de');
		await page.goto('tools/bill-splitter');
		await expect(page).toHaveTitle(/^Split a restaurant bill/);
		await choose(page, 'de');
		await expect(page).toHaveTitle(`${de['Bill splitter']!} | Tiffin`);
		await page.goto('tools/compress-image-to-50kb');
		const name = de['Compress image to {size}']!.replace('{size}', '50 KB');
		await expect(page.locator('h1')).toHaveText(name);
		await expect(page).toHaveTitle(`${name} | Tiffin`);
	});

	test(
		'recipe step search follows the active language, accepts English and keeps the draft in RTL',
		base,
		async ({ page, baseURL }) => {
			const ar = messages('ar');
			await page.setViewportSize({ width: 320, height: 740 });
			await page.goto('recipes/new');
			const search = page.getByRole('searchbox');
			const choices = page.locator('#step-options').getByRole('button');
			await choose(page, 'ar');
			await expect(
				page.getByRole('heading', { name: ar['What should happen first?']! })
			).toBeVisible();
			await expect(search).toHaveAccessibleName(ar['Search steps']!);
			await search.fill(ar['Merge PDF']!);
			await expect(choices.first()).toContainText(ar['Merge PDF']!);
			await choose(page, 'en');
			await expect(search).toHaveValue(ar['Merge PDF']!);
			await expect(choices).toHaveCount(0);
			await choose(page, 'ar');
			await search.press('Enter');
			const name = page.getByRole('textbox', { name: ar.Name!, exact: true });
			await expect(name).toHaveValue(ar['Merge PDF']!);
			await name.fill('My draft');
			await page.getByRole('button', { name: ar['Add a step']! }).click();
			await expect(search).toHaveValue('');
			await search.fill('Compress image');
			await expect(page.getByText(ar['No matching steps. Try another search.']!)).toBeVisible();
			await page.getByRole('button', { name: ar['Clear search']! }).click();
			await expect(search).toBeFocused();
			await search.fill('Compress PDF');
			await expect(choices.first()).toContainText(ar['Compress PDF']!);
			await search.fill(ar['Watermark & page numbers']!);
			await expect(choices.first()).toContainText(ar['Watermark & page numbers']!);
			await choices.first().click();
			await expect(page.getByText(ar['Possible output']!)).toBeVisible();
			await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			await choose(page, 'en');
			await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
				'My draft'
			);
			await expect(
				page.getByRole('button', { name: 'Watermark & page numbers', exact: true })
			).toBeVisible();
			await expect(page).toHaveURL(`${baseURL}recipes/new`);
		}
	);

	test(
		'catalogue and command search match both languages and keep canonical destinations',
		base,
		async ({ page }) => {
			const de = messages('de');
			await page.goto('tools');
			const titles = page.locator('a.tile .title');
			const english = await titles.allTextContents();
			expect(english.filter((title) => !Object.hasOwn(de, title))).toEqual([]);
			await choose(page, 'de');
			await expect(titles).toHaveText(english.map((title) => de[title]!));
			const filter = page.getByRole('searchbox');
			// Its two names have no word in common, so only the right language finds it.
			const link = page.getByRole('main').locator('a[href$="/tools/unit-converter"]');
			await filter.fill(de['Unit converter']!);
			await expect(link).toContainText(de['Unit converter']!);
			await choose(page, 'en');
			await expect(link).toHaveCount(0);
			await choose(page, 'de');
			await expect(link).toContainText(de['Unit converter']!);
			await filter.fill('unit converter');
			await expect(link).toBeVisible();
			await page.keyboard.press('ControlOrMeta+k');
			const input = page.getByRole('dialog').getByRole('combobox');
			await input.fill(de['Merge PDF']!);
			await expect(page.getByRole('option').first()).toContainText(de['Merge PDF']!);
			await input.press('Enter');
			await expect(page).toHaveURL(/\/tools\/merge-pdf$/);
			await expect(page.locator('h1')).toHaveText(de['Merge PDF']!);
			await expect(page.getByRole('main')).toContainText(de['Drop two or more PDFs.']!);
		}
	);
});

test.describe('for a reader whose browser has other digits', () => {
	test.use({ locale: 'fa-IR' });
	test('numbers and dates have the digits 0 to 9, like the rest of the page', async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem('tiffin:prefs', '{"language":"fa"}'));
		const main = page.getByRole('main');
		await page.goto('tools/timestamp-date-converter');
		await main.getByRole('textbox').first().fill('1700000000');
		// 2023, in the calendar of Iran.
		await expect(main).toContainText('1402');
		await expect(main).not.toContainText(/[^\P{Nd}0-9]/u);

		await page.goto('tools/csv-studio');
		const rows = Array.from({ length: 1500 }, (_, i) => `${i},x`).join('\n');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(`n,t\n${rows}`) });
		await expect(main).toContainText('1,500');
		await expect(main).not.toContainText(/[^\P{Nd}0-9]/u);
	});
});

test(
	'only selected translations are cached and they survive an offline restart',
	base,
	async ({ page, browserName, context }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		const de = messages('de');
		const manifest = JSON.parse(readFileSync('build/_app/offline.json', 'utf8')) as {
			install: string[];
			tools: [string, number, number][];
			languages: string[];
		};
		expect(manifest.languages.map((path) => pack.exec(path)?.[1]).sort()).toEqual(
			['keys', ...locales.filter((code) => code !== 'en')].sort()
		);
		expect(
			[...manifest.install, ...manifest.tools.map(([path]) => path)].filter((p) => pack.test(p))
		).toEqual([]);
		const asset = (code: string) =>
			readFileSync(`build${manifest.languages.find((path) => pack.exec(path)?.[1] === code)}`);
		const index = JSON.parse(asset('keys').toString()) as {
			names: string[];
			hashes: Record<string, string>;
			schema: string;
		};
		const named = new Set(index.names);
		const order = [
			...index.names,
			...Object.keys(de)
				.filter((k) => !named.has(k))
				.sort()
		];
		expect(createHash('sha256').update(JSON.stringify(order)).digest('hex')).toBe(index.schema);
		for (const locale of locales) {
			if (locale === 'en') continue;
			const bytes = asset(locale);
			expect(createHash('sha256').update(bytes).digest('base64')).toBe(index.hashes[locale]);
			const data = JSON.parse(bytes.toString()) as { values: string[] };
			const source = messages(locale);
			expect(data.values, locale).toEqual(order.map((key) => source[key]));
		}
		const requests = new Set<string>();
		context.on('request', (request) => {
			const locale = pack.exec(request.url())?.[1];
			if (locale) requests.add(locale);
		});
		await page.goto('tools/merge-pdf');
		await choose(page, 'de');
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await context.setOffline(true);
		await page.reload();
		await expect(page.locator('h1')).toHaveText(de['Merge PDF']!);
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		await choose(page, 'en');
		await choose(page, 'de');
		expect([...requests].sort()).toEqual(['de', 'keys']);
		await context.setOffline(false);
	}
);
