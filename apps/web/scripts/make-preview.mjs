// Render once with `node scripts/make-preview.mjs`. Only the PNG ships, not the artwork or a new font.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const font = readFileSync(
	new URL(import.meta.resolve('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'))
).toString('base64');
const icon = readFileSync(new URL('../static/icons/icon.svg', import.meta.url), 'base64');
const bars = [20, 52, 38, 90, 124, 58, 24, 74, 110, 44, 66, 24, 36];
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
	await page.setContent(`<!doctype html>
		<style>
			@font-face { font-family: Geist; font-weight: 100 900; src: url(data:font/woff2;base64,${font}) }
			body { margin: 0; background: #0e0f12; font: 500 26px Geist; color: #f2f3f5 }
			svg { display: block }
			.headline { font-size: 86px; font-weight: 720; letter-spacing: -4.5px }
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
			<text x="68" y="259" class="headline">Your files stay</text>
			<text x="68" y="353" class="headline" fill="#c6f432">on your device.</text>
			<text x="72" y="425" fill="#d2d7df" font-size="27">Free tools for PDFs, images, audio and more.</text>
			<g transform="translate(73 531)" fill="#67e8f9" font-size="25" font-weight="600">
				<path d="m0 -9 7 7 15 -16m183 9 7 7 15 -16m177 9 7 7 15 -16" stroke="#67e8f9" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
				<text x="36">No uploads</text><text x="241">No sign-up</text><text x="440">Works offline</text>
			</g>
			<g fill="none" stroke="#7eacbc" stroke-opacity=".55">
				<circle cx="918" cy="312" r="231" stroke-dasharray="3 9"/>
				<circle cx="918" cy="312" r="198"/>
			</g>
			<g transform="translate(916 89) rotate(13)" filter="url(#lift)">
				<rect width="218" height="184" rx="26" fill="#67e8f9"/>
				<circle cx="154" cy="51" r="22" fill="#f4fcff"/>
				<path d="M20 137 73 61 130 146H29Q20 146 20 137" fill="#0d667a"/>
				<path d="M88 146 146 87 199 136Q199 146 189 146" fill="#1297a7"/>
			</g>
			<g transform="translate(704 188) rotate(-10)" filter="url(#lift)">
				<path d="M25 0H157L222 65V255Q222 280 197 280H25Q0 280 0 255V25Q0 0 25 0" fill="#f5f6fa"/>
				<path d="M157 0V44Q157 65 178 65H222" fill="#c2cbda"/>
				<path d="M31 67H118M31 209H182M31 237H137" stroke="#a1adbd" stroke-width="11" stroke-linecap="round"/>
				<rect x="-18" y="99" width="192" height="79" rx="15" fill="#ff795e"/>
				<text x="23" y="156" font-size="50" font-weight="800" fill="#321611">PDF</text>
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
			</g>
		</svg>`);
	await page.evaluate(() => document.fonts.ready);
	writeFileSync(new URL('../static/tiffin-preview.png', import.meta.url), await page.screenshot());
} finally {
	await browser.close();
}
