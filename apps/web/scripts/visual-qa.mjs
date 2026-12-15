#!/usr/bin/env node
// Visual QA: every page in a site's sitemap (plus /settings), on a phone (390 × 844, touch) and a desktop
// (1440 × 900), in Chromium and WebKit. It saves a screenshot of each and reports what the end-to-end tests
// don't look at: horizontal overflow, clipped text, small tap targets (on the phone, anything under 44 px;
// on the desktop, under 24 px without room around it, as in WCAG 2.5.8; inline text links are exempt),
// fixed bars that overlap each other or the last control on the page, broken states (no h1, broken
// images, "undefined" on the page, errors shown on load) and console errors and warnings. The report
// groups the same finding across pages.
//
// Usage: node scripts/visual-qa.mjs [--base http://localhost:4173/] [--out qa-report] [--only text]
//   --only keeps the pages whose path contains the text, e.g. --only tools/crop
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, webkit } from '@playwright/test';
import { qaTarget } from './qa-target.mjs';

const arg = (name, fallback) => {
	const i = process.argv.indexOf(`--${name}`);
	return i > 0 ? process.argv[i + 1] : fallback;
};
const base = qaTarget(arg('base', 'http://localhost:4173/'));
const out = resolve(arg('out', 'qa-report'));
const only = arg('only', '');
const PARALLEL = 3;

const VIEWPORTS = [
	{
		name: 'phone',
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
		minTarget: 44
	},
	{
		name: 'desktop',
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false,
		minTarget: 24
	}
];

async function pages() {
	const xml = await (await fetch(new URL('sitemap.xml', base))).text();
	const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
	return [...new Set([...paths, new URL('settings', base).pathname])].filter((p) =>
		p.includes(only)
	);
}

/** Runs in the page: everything it finds, as short strings. */
function inspect({ minTarget, width }) {
	// The configured width, not innerWidth: Chromium's mobile emulation widens its
	// layout viewport to fit content that overflows, which would hide the overflow.
	const vw = width;
	const shown = (el) => {
		const s = getComputedStyle(el);
		if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
		const r = el.getBoundingClientRect();
		return r.width > 1 && r.height > 1;
	};
	const where = (el) => {
		const parts = [];
		for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) {
			let p = e.tagName.toLowerCase();
			if (e.id) {
				parts.unshift(`${p}#${e.id}`);
				break;
			}
			const cls = [...e.classList].filter((c) => !c.startsWith('svelte-')).slice(0, 2);
			if (cls.length) p += `.${cls.join('.')}`;
			parts.unshift(p);
		}
		return parts.join(' > ');
	};
	const label = (el) =>
		(el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '')
			.trim()
			.replace(/\s+/g, ' ')
			.slice(0, 40);
	const scrolls = (el) => {
		for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement)
			if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX)) return true;
		return false;
	};
	const found = { overflow: [], clipped: [], targets: [], bars: [], broken: [] };
	const all = [...document.body.querySelectorAll('*')].filter(shown);

	// Horizontal overflow: the outermost elements that stick out of the viewport.
	if (document.documentElement.scrollWidth > vw + 1) {
		found.overflow.push(`page is ${document.documentElement.scrollWidth}px wide`);
		for (const el of all) {
			if (getComputedStyle(el).position === 'fixed' || scrolls(el)) continue;
			const r = el.getBoundingClientRect();
			const p = el.parentElement.getBoundingClientRect();
			if ((r.right > vw + 1 || r.left < -1) && p.right <= vw + 1 && p.left >= -1)
				found.overflow.push(`${where(el)} spans ${Math.round(r.left)}–${Math.round(r.right)}px`);
		}
	}

	// Text cut off by its box (unless it's an intentional ellipsis or line clamp), or spilling out of it.
	for (const el of all) {
		if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
		const s = getComputedStyle(el);
		const r = el.getBoundingClientRect();
		if (r.width <= 1 || r.height <= 1 || ['TEXTAREA', 'PRE', 'CODE', 'OPTION'].includes(el.tagName))
			continue;
		const wide = el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
		const tall = el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0;
		const hides = (o) => /(hidden|clip)/.test(o);
		if (wide && hides(s.overflowX) && s.textOverflow !== 'ellipsis')
			found.clipped.push(
				`${where(el)} cuts “${label(el)}” (${el.scrollWidth} > ${el.clientWidth}px)`
			);
		else if (
			tall &&
			hides(s.overflowY) &&
			s.webkitLineClamp === 'none' &&
			s.textOverflow !== 'ellipsis'
		)
			found.clipped.push(
				`${where(el)} cuts “${label(el)}” (${el.scrollHeight} > ${el.clientHeight}px tall)`
			);
		else if (
			wide &&
			s.overflowX === 'visible' &&
			el.scrollWidth > el.clientWidth + 4 &&
			s.whiteSpace !== 'nowrap'
		)
			found.clipped.push(
				`${where(el)}: “${label(el)}” spills out (${el.scrollWidth} > ${el.clientWidth}px)`
			);
	}

	// Tap targets: their own box, or a visible label's for a control that a click on
	// its label activates (a checkbox, radio button, colour or file input), if bigger.
	const interactive =
		'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=option], [tabindex]:not([tabindex="-1"])';
	const targets = [];
	for (const el of document.querySelectorAll(interactive)) {
		if (!shown(el) || el.disabled || el.closest('[inert], [aria-hidden=true]')) continue;
		const s = getComputedStyle(el);
		if (s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)') continue;
		let r = el.getBoundingClientRect();
		// Off-screen until focused, like a skip link.
		if (r.bottom <= 0 || r.right <= 0) continue;
		// WCAG's inline exception: a link in a sentence.
		if (
			el.tagName === 'A' &&
			s.display === 'inline' &&
			[...el.parentElement.childNodes].some(
				(n) => n !== el && n.nodeType === 3 && n.textContent.trim()
			)
		)
			continue;
		const lab = el.labels?.[0];
		if (lab && shown(lab) && /^(checkbox|radio|color|file)$/.test(el.type)) {
			const l = lab.getBoundingClientRect();
			if (Math.min(l.width, l.height) > Math.min(r.width, r.height)) r = l;
		}
		targets.push({ el, r });
	}
	// WCAG 2.5.8's spacing exception (desktop): a 24 px circle on an undersized target reaches no other.
	const crowded = (t) => {
		const cx = (t.r.left + t.r.right) / 2;
		const cy = (t.r.top + t.r.bottom) / 2;
		return targets.some((o) => {
			if (o === t || o.el.contains(t.el) || t.el.contains(o.el)) return false;
			const dx = Math.max(o.r.left - cx, 0, cx - o.r.right);
			const dy = Math.max(o.r.top - cy, 0, cy - o.r.bottom);
			return Math.hypot(dx, dy) < 12;
		});
	};
	for (const t of targets)
		if (Math.min(t.r.width, t.r.height) < minTarget - 0.5 && (minTarget > 24 || crowded(t)))
			found.targets.push(
				`${where(t.el)} ${Math.round(t.r.width)}×${Math.round(t.r.height)} “${label(t.el)}”`
			);

	// Fixed and sticky bars that overlap each other.
	const bars = all.filter((el) => /^(fixed|sticky)$/.test(getComputedStyle(el).position));
	for (const [i, a] of bars.entries())
		for (const b of bars.slice(i + 1)) {
			if (a.contains(b) || b.contains(a)) continue;
			const x = a.getBoundingClientRect();
			const y = b.getBoundingClientRect();
			const w = Math.min(x.right, y.right) - Math.max(x.left, y.left);
			const h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
			if (w > 1 && h > 1)
				found.bars.push(`${where(a)} overlaps ${where(b)} (${Math.round(w)}×${Math.round(h)}px)`);
		}

	// Broken states.
	if (![...document.querySelectorAll('h1')].some(shown)) found.broken.push('no visible h1');
	for (const img of document.images)
		if (img.complete && img.naturalWidth === 0 && shown(img))
			found.broken.push(`broken image ${img.currentSrc || img.src}`);
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const el = n.parentElement;
		if (!el || el.closest('script, style, code, pre, textarea, noscript') || !shown(el)) continue;
		const m = /\b(undefined|NaN)\b|\[object Object\]/.exec(n.textContent);
		if (m) found.broken.push(`“${m[0]}” in ${where(el)}: “${n.textContent.trim().slice(0, 60)}”`);
	}
	for (const el of document.querySelectorAll('[role=alert]'))
		if (shown(el) && el.textContent.trim()) found.broken.push(`alert on load: “${label(el)}”`);
	return found;
}

/** Scrolled to the end: whether a fixed bar covers the page's last control. */
function coveredAtEnd() {
	scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
	const fixed = [...document.body.querySelectorAll('*')].filter((el) => {
		const s = getComputedStyle(el);
		const r = el.getBoundingClientRect();
		return (
			s.position === 'fixed' &&
			s.display !== 'none' &&
			s.visibility !== 'hidden' &&
			r.width > 0 &&
			r.height > 0
		);
	});
	const controls = [
		...document.querySelectorAll('main a[href], main button, footer a[href], footer button')
	].filter((el) => el.getBoundingClientRect().height > 0 && !fixed.some((f) => f.contains(el)));
	const last = controls.at(-1);
	if (!last) return [];
	const r = last.getBoundingClientRect();
	return fixed
		.filter((f) => {
			const b = f.getBoundingClientRect();
			return (
				Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1 &&
				Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1
			);
		})
		.map(
			(f) =>
				`at the end of the page, a fixed ${f.tagName.toLowerCase()}.${[...f.classList].filter((c) => !c.startsWith('svelte-'))[0] ?? ''} covers “${(last.textContent || '').trim().slice(0, 30)}”`
		);
}

async function check(context, path, vp, dir) {
	const page = await context.newPage();
	const consoleLines = [];
	const origin = new URL(base).origin;
	page.on('console', (m) => {
		if (m.type() === 'error' || m.type() === 'warning')
			consoleLines.push(`${m.type()}: ${m.text().slice(0, 200)}`);
	});
	page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message.slice(0, 200)}`));
	page.on('response', (r) => {
		if (r.status() >= 400 && r.url().startsWith(origin))
			consoleLines.push(`HTTP ${r.status()}: ${r.url()}`);
	});
	const slug = path.replace(/^\/|\/$/g, '').replace(/\//g, '__') || 'home';
	let found;
	try {
		await page.goto(new URL(path.replace(/^\//, ''), base).href, {
			waitUntil: 'load',
			timeout: 45_000
		});
		await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
		await page
			.locator('html[data-ready]')
			.waitFor({ state: 'attached', timeout: 10_000 })
			.catch(() => {});
		await page.evaluate(() => document.fonts.ready);
		found = await page.evaluate(inspect, { minTarget: vp.minTarget, width: vp.viewport.width });
		const height = await page.evaluate(() => document.documentElement.scrollHeight);
		await page.screenshot({
			path: join(dir, `${slug}.jpg`),
			type: 'jpeg',
			quality: 50,
			fullPage: true,
			clip: { x: 0, y: 0, width: vp.viewport.width, height: Math.min(height, 6000) }
		});
		found.bars.push(...(await page.evaluate(coveredAtEnd)));
	} catch (e) {
		found = {
			overflow: [],
			clipped: [],
			targets: [],
			bars: [],
			broken: [`didn't load: ${e.message.split('\n')[0]}`]
		};
	}
	found.console = consoleLines;
	await page.close();
	return { path, screenshot: join(dir, `${slug}.jpg`), ...found };
}

const results = [];
const list = await pages();
console.log(`${list.length} pages × ${VIEWPORTS.length} sizes × 2 browsers, from ${base}`);
await Promise.all(
	[chromium, webkit].flatMap((type) =>
		VIEWPORTS.map(async (vp) => {
			const browser = await type.launch();
			const context = await browser.newContext({
				viewport: vp.viewport,
				isMobile: vp.isMobile,
				hasTouch: vp.hasTouch,
				deviceScaleFactor: 1,
				reducedMotion: 'reduce'
			});
			const dir = join(out, `${type.name()}-${vp.name}`);
			mkdirSync(dir, { recursive: true });
			const queue = [...list];
			await Promise.all(
				Array.from({ length: PARALLEL }, async () => {
					for (let path = queue.shift(); path; path = queue.shift()) {
						const r = await check(context, path, vp, dir);
						results.push({ browser: type.name(), size: vp.name, ...r });
						process.stdout.write('.');
					}
				})
			);
			await browser.close();
		})
	)
);

const KINDS = {
	overflow: 'Horizontal overflow',
	clipped: 'Clipped or spilling text',
	targets: 'Small tap targets',
	bars: 'Fixed bars',
	broken: 'Broken states',
	console: 'Console errors and warnings'
};
results.sort(
	(a, b) =>
		a.path.localeCompare(b.path) ||
		a.browser.localeCompare(b.browser) ||
		a.size.localeCompare(b.size)
);
writeFileSync(join(out, 'report.json'), JSON.stringify(results, null, '\t'));
const md = [
	`# Visual QA of ${base}`,
	'',
	`${list.length} pages; screenshots in ${out}/<browser>-<size>/.`,
	''
];
for (const [kind, title] of Object.entries(KINDS)) {
	// The same finding on many pages (a header, a footer) is one line, with where it shows.
	const groups = new Map();
	for (const r of results)
		for (const x of r[kind]) {
			const key = kind === 'targets' ? x.replace(/ “.*”$/, '') : x;
			if (!groups.has(key)) groups.set(key, { text: x, views: [] });
			groups.get(key).views.push(r);
		}
	md.push(`## ${title} (${groups.size})`, '');
	for (const { text, views } of [...groups.values()].sort(
		(a, b) => b.views.length - a.views.length
	)) {
		const where = [...new Set(views.map((v) => `${v.browser} ${v.size}`))].join(', ');
		const pagesSeen = [...new Set(views.map((v) => v.path))];
		md.push(
			`- ${text}`,
			`  - ${pagesSeen.length} page${pagesSeen.length === 1 ? '' : 's'} (${where}): ${pagesSeen.slice(0, 4).join(', ')}${pagesSeen.length > 4 ? ', …' : ''}`,
			`  - ${views[0].screenshot}`
		);
	}
	md.push('');
}
writeFileSync(join(out, 'report.md'), md.join('\n'));
console.log(`\n${results.length} page views checked. Report: ${join(out, 'report.md')}`);
