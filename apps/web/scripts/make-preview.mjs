// Render once with `node scripts/make-preview.mjs`. Only the PNGs ship, not the artwork or a new font.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { benefits, previewFor, previewText } from '../src/lib/previews.server.ts';

const font = readFileSync(
	new URL(import.meta.resolve('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'))
).toString('base64');
const devanagari = ['500Medium', '700Bold']
	.map((weight) => {
		const file = `@expo-google-fonts/noto-sans-devanagari/${weight}/NotoSansDevanagari_${weight}.ttf`;
		const ttf = readFileSync(new URL(import.meta.resolve(file))).toString('base64');
		return `@font-face { font-family: Noto; font-weight: ${weight.slice(0, 3)}; src: url(data:font/ttf;base64,${ttf}) }`;
	})
	.join('\n');
const icon = readFileSync(new URL('../static/icons/icon.svg', import.meta.url), 'base64');
const logo = readFileSync(new URL('../src/lib/recipes/sample-logo.svg', import.meta.url), 'base64');
const bars = [20, 52, 38, 90, 124, 58, 24, 74, 110, 44, 66, 24, 36];
const paper = `<path d="M25 0H157L222 65V255Q222 280 197 280H25Q0 280 0 255V25Q0 0 25 0" fill="#f5f6fa"/>
	<path d="M157 0V44Q157 65 178 65H222" fill="#c2cbda"/>`;
const pdf = `${paper}
	<path d="M31 67H118M31 209H182M31 237H137" stroke="#a1adbd" stroke-width="11" stroke-linecap="round"/>
	<rect x="-18" y="99" width="192" height="79" rx="15" fill="#ff795e"/>
	<text x="23" y="156" font-size="50" font-weight="800" fill="#321611">PDF</text>`;
const fallback = `<g transform="translate(916 89) rotate(13)" filter="url(#lift)">
				<rect width="218" height="184" rx="26" fill="#67e8f9"/>
				<circle cx="154" cy="51" r="22" fill="#f4fcff"/>
				<path d="M20 137 73 61 130 146H29Q20 146 20 137" fill="#0d667a"/>
				<path d="M88 146 146 87 199 136Q199 146 189 146" fill="#1297a7"/>
			</g>
			<g transform="translate(704 188) rotate(-10)" filter="url(#lift)">
				${pdf}
			</g>
			<g transform="translate(864 312) rotate(8)" filter="url(#lift)">
				<rect width="234" height="178" rx="30" fill="#beadff"/>
				${bars.map((h, i) => `<rect x="${28 + i * 14}" y="${89 - h / 2}" width="9" height="${h}" rx="5" fill="#342863"/>`).join('')}
			</g>
			<g transform="translate(1051 438) rotate(-8)" filter="url(#lift)">
				<circle r="74" fill="#c6f432"/>
				<g fill="none" stroke="#172000" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">
					<path d="M0 -40Q16 -29 33 -28V-2Q33 24 0 41Q-33 24 -33 -2V-28Q-16 -29 0 -40Z"/>
					<path d="M-13 0-3 10 15 -9"/>
				</g>
			</g>`;

const sheet = (number, transform, colour) => `
	<g transform="${transform}" filter="url(#lift)">
		${paper}
		<rect x="21" y="24" width="108" height="99" rx="18" fill="${colour}"/>
		<text x="75" y="100" text-anchor="middle" font-size="74" font-weight="760" fill="#152237">${number}</text>
		<path d="M30 162H190M30 196H190M30 230H132" stroke="#a1adbd" stroke-width="13" stroke-linecap="round"/>
	</g>`;
const landscape = (x, sky) => `
	<rect width="286" height="170" rx="12" fill="${sky}"/>
	<circle cx="${x}" cy="51" r="30" fill="#fff2cd"/>
	<path d="M0 133L90 46L219 170H12Q0 170 0 158Z" fill="#127f87"/>
	<path d="M76 170L208 72L286 130V158Q286 170 274 170Z" fill="#19273f"/>`;
const dots = `<circle cx="27" cy="24" r="7" fill="#ff795e"/><circle cx="50" cy="24" r="7" fill="#ffd382"/><circle cx="73" cy="24" r="7" fill="#66d5ac"/>`;
const art = {
	'/recipes/brand-kit': `
		<g transform="translate(919 98) rotate(10)" filter="url(#lift)">
			<rect width="208" height="188" rx="22" fill="#f5f6fa"/>
			${dots}
			<path d="M1 46H207" stroke="#ccd4dd" stroke-width="3"/>
			<image x="22" y="68" width="64" height="64" href="data:image/svg+xml;base64,${logo}"/>
			<path d="M108 89H183M108 111H157M24 155H183" stroke="#a1adbd" stroke-width="10" stroke-linecap="round"/>
		</g>
		<g transform="translate(709 173) rotate(-10)" filter="url(#lift)">
			<rect x="-8" y="-8" width="261" height="261" rx="63" fill="#f5f6fa"/>
			<image width="245" height="245" href="data:image/svg+xml;base64,${logo}"/>
		</g>
		<g transform="translate(807 367) rotate(8)" filter="url(#lift)">
			<rect width="315" height="106" rx="23" fill="#f5f6fa"/>
			${['#19273f', '#67e8f9', '#beadff', '#ff795e', '#c6f432', '#fff2cd'].map((colour, i) => `<rect x="${15 + i * 48}" y="15" width="44" height="76" rx="9" fill="${colour}"/>`).join('')}
		</g>`,
	'/tools/organize-pages': `
		${sheet(1, 'translate(700 196) rotate(-12) scale(.78)', '#beadff')}
		${sheet(3, 'translate(960 159) rotate(12) scale(.78)', '#ff927c')}
		${sheet(2, 'translate(826 259) scale(.85)', '#67e8f9')}
		<path d="M814 147Q900 66 980 138M981 100L982 142L941 145"
			fill="none" stroke="#c6f432" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>`,
	'/tools/extract-frames-from-video': `
		<g transform="translate(692 166) rotate(-8)" filter="url(#lift)">
			<rect width="404" height="202" rx="18" fill="#beadff"/>
			<path d="M16 19H390M16 183H390" stroke="#342863" stroke-width="13" stroke-dasharray="16 14"/>
			<g transform="translate(12 45) scale(.66)">${landscape(145, '#ff9c82')}</g>
			<g transform="translate(206 45) scale(.66)">${landscape(229, '#fbd280')}</g>
		</g>
		<g transform="translate(806 257) rotate(8)" filter="url(#lift)">
			<rect x="-12" y="-12" width="310" height="194" rx="22" fill="#f5f6fa"/>
			${landscape(184, '#67e8f9')}
			<rect x="135" y="135" width="136" height="58" rx="15" fill="#c6f432"/>
			<text x="203" y="175" font-size="30" font-weight="700" text-anchor="middle" fill="#172000">0:12.5</text>
		</g>`,
	'/tools/compress-pdf': `
		<g transform="translate(783 175) rotate(-7) scale(1.12)" filter="url(#lift)">${pdf}</g>
		<g transform="translate(1040 415)" filter="url(#lift)">
			<circle r="85" fill="#c6f432"/>
			<path d="M-45 -45L-10 -10H-46M-10 -10V-46M45 45L10 10H46M10 10V46"
				fill="none" stroke="#172000" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
		</g>`,
	'/tools/application-file-checker': `
		<g transform="translate(903 116) rotate(9)" filter="url(#lift)">${pdf}</g>
		<g transform="translate(709 178) rotate(-8)" filter="url(#lift)">
			<rect width="188" height="218" rx="20" fill="#67e8f9"/>
			<circle cx="94" cy="76" r="45" fill="#19273f"/>
			<path d="M22 198Q22 132 94 132T166 198Z" fill="#19273f"/>
		</g>
		<g transform="translate(802 364) rotate(6)" filter="url(#lift)">
			<rect width="242" height="106" rx="16" fill="#f5f6fa"/>
			<path d="M20 68Q105 -26 66 58T106 54Q122 37 115 57T135 51Q151 70 212 35M33 86L202 67" stroke="#174ba0" stroke-width="5" stroke-linecap="round" fill="none"/>
		</g>
		<g transform="translate(1065 430)" filter="url(#lift)">
			<circle r="65" fill="#c6f432"/>
			<path d="M-30 0L-9 22L31 -22" stroke="#172000" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
		</g>`,
	'/tools/screen-recording-redactor': `
		<g transform="translate(711 169) rotate(-5)" filter="url(#lift)">
			<rect width="386" height="286" rx="22" fill="#f5f6fa"/>
			${dots}
			<circle cx="74" cy="108" r="39" fill="#beadff"/>
			<path d="M137 85H317M137 129H278M40 170H340" stroke="#9caabc" stroke-width="14" stroke-linecap="round"/>
			<path d="M122 64H334V107H122ZM205 150H312V190H205Z" fill="#08090b"/>
			<rect x="22" y="204" width="342" height="61" rx="11" fill="#18263e"/>
			${bars.map((h, i) => `<rect x="${36 + i * 18}" y="${235 - h / 5}" width="10" height="${h / 2.5}" rx="5" fill="#67e8f9"/>`).join('')}
			<path d="M142 194V274" stroke="#ff795e" stroke-width="6"/>
		</g>
		<g transform="translate(1056 432)" filter="url(#lift)">
			<circle r="76" fill="#c6f432"/>
			<path d="M-48 -15H-30L-7 -37V37L-30 15H-48Z" fill="#172000"/>
			<path d="M15 -15L45 15M15 15L45 -15" stroke="#172000" stroke-width="10" stroke-linecap="round"/>
		</g>`,
	'/tools/duration-calculator': `
		<g transform="translate(901 283) rotate(-12)" filter="url(#lift)">
			<rect x="-20" y="-165" width="40" height="56" rx="8" fill="#67e8f9"/>
			<rect x="-42" y="-179" width="84" height="34" rx="11" fill="#c6f432"/>
			<circle r="140" fill="#f5f6fa" stroke="#67e8f9" stroke-width="16"/>
			${Array.from({ length: 12 }, (_, i) => `<path transform="rotate(${i * 30})" d="M0 -115V-103" stroke="#586884" stroke-width="9" stroke-linecap="round"/>`).join('')}
			<path d="M-62 -35L0 0L54 -69" stroke="#19273f" stroke-width="18" stroke-linecap="round" fill="none"/>
			<circle r="17" fill="#ff795e"/>
		</g>
		<g transform="translate(807 373) rotate(5)" filter="url(#lift)">
			<rect width="302" height="99" rx="22" fill="#c6f432"/>
			<text x="151" y="69" text-anchor="middle" font-size="55" font-weight="750" fill="#172000">27:15:30</text>
		</g>`,
	'/tools/percentage-calculator': `
		<g transform="translate(767 168) rotate(-10)" filter="url(#lift)">
			<path d="M0 24Q0 0 24 0H252Q276 0 276 24V310L253 291L230 310L207 291L184 310L161 291L138 310L115 291L92 310L69 291L46 310L23 291L0 310Z" fill="#f5f6fa"/>
			<text x="30" y="94" font-size="80" font-weight="750" fill="#19273f">$100</text>
			<path d="M26 126H250" stroke="#75879e" stroke-width="5" stroke-dasharray="9 7"/>
			<text x="30" y="218" font-size="86" font-weight="750" fill="#0d667a">$80</text>
		</g>
		<g transform="translate(990 348) rotate(12)" filter="url(#lift)">
			<circle r="90" cx="86" cy="76" fill="#c6f432"/>
			<text x="86" y="84" text-anchor="middle" font-size="61" font-weight="800" fill="#172000">20%</text>
			<text x="86" y="124" text-anchor="middle" font-size="34" font-weight="760" fill="#172000">OFF</text>
		</g>`,
	'/tools/watermark-page-numbers': `
		<g transform="translate(850 134) rotate(12) scale(1.1)" filter="url(#lift)">${paper}</g>
		<g transform="translate(743 178) rotate(-8) scale(1.2)" filter="url(#lift)">
			${paper}
			<path d="M30 47H122M30 80H190M30 114H170M30 148H190M30 182H152M30 216H190" stroke="#c2cbda" stroke-width="10" stroke-linecap="round"/>
			<text x="111" y="260" text-anchor="middle" fill="#19273f" font-size="25" font-weight="680">Page 1 of 3</text>
			<g transform="translate(111 135) rotate(-21)">
				<rect x="-97" y="-34" width="194" height="68" rx="9" stroke="#be392b" stroke-width="6" fill="#ffe0d9" fill-opacity=".91"/>
				<text y="17" text-anchor="middle" font-size="49" font-weight="800" fill="#9b3026">DRAFT</text>
			</g>
		</g>`
};

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
	async function render(path, [first, second, caption], illustration, locale = 'en') {
		if (!illustration) throw new Error(`No illustration for ${path}`);
		const [uploads, signup, offline] = benefits[locale];
		await page.setContent(`<!doctype html>
		<style>
			@font-face { font-family: Geist; font-weight: 100 900; src: url(data:font/woff2;base64,${font}) }
			body { margin: 0; background: #0e0f12; font: 500 26px Geist; color: #f2f3f5 }
			svg { display: block }
			.headline { font-size: 86px; font-weight: 720; letter-spacing: -4.5px }
			${locale === 'hi' ? `${devanagari} body { font-family: Geist, Noto } .headline { font-size: 80px; letter-spacing: normal }` : ''}
		</style>
		<svg viewBox="0 0 1200 630" fill="currentColor">
			<defs>
				<radialGradient id="halo">
					<stop stop-color="#214555"/><stop offset="1" stop-color="#0e0f12"/>
				</radialGradient>
				<pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
					<path d="M40 0H0V40" fill="none" stroke="#fff" stroke-opacity=".08"/>
				</pattern>
				<filter id="lift" x="-50%" y="-50%" width="200%" height="200%">
					<feDropShadow dx="0" dy="14" stdDeviation="13" flood-opacity=".38"/>
				</filter>
			</defs>
			<circle cx="930" cy="305" r="474" fill="url(#halo)"/>
			<rect width="1200" height="630" fill="url(#grid)"/>
			<image x="58" y="51" width="76" height="76" href="data:image/svg+xml;base64,${icon}"/>
			<text x="139" y="105" font-size="46" font-weight="700" letter-spacing="-2">Tiffin</text>
			<text x="68" y="259" class="headline">${first}</text>
			<text x="68" y="353" class="headline" fill="#c6f432">${second}</text>
			<text x="72" y="425" fill="#d2d7df" font-size="27">${caption}</text>
			<g transform="translate(73 531)" fill="#67e8f9" font-size="25" font-weight="600">
				<path d="m0 -9 7 7 15 -16m183 9 7 7 15 -16m177 9 7 7 15 -16" stroke="#67e8f9" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
				<text x="36">${uploads}</text><text x="241">${signup}</text><text x="440">${offline}</text>
			</g>
			<g fill="none" stroke="#7eacbc" stroke-opacity=".55">
				<circle cx="918" cy="312" r="231" stroke-dasharray="3 9"/>
				<circle cx="918" cy="312" r="198"/>
			</g>
			${illustration}
		</svg>`);
		await page.evaluate(() => document.fonts.ready);
		const long = await page
			.locator('svg > text')
			.evaluateAll((labels) =>
				labels
					.filter((label) => label.getBoundingClientRect().right > 678)
					.map((label) => label.textContent)
			);
		if (long.length) throw new Error(`Text runs into the illustration: ${long.join(', ')}`);
		writeFileSync(new URL(`../static${path}`, import.meta.url), await page.screenshot());
	}
	await render(
		'/tiffin-preview.png',
		['Your files stay', 'on your device.', 'Free tools for PDFs, images, audio and more.'],
		fallback
	);
	mkdirSync(new URL('../static/previews/', import.meta.url), { recursive: true });
	for (const [path, lines] of Object.entries(previewText)) {
		const locale = path.match(/^\/(hi|es)\//)?.[1];
		await render(previewFor(path).path, lines, art[locale ? path.slice(3) : path], locale);
	}
} finally {
	await browser.close();
}
