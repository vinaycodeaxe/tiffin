import { afterEach, describe, expect, it, vi } from 'vitest';
import packs from '@tiffin/tools/ai/packs.json';
import { packFileUrl } from '@tiffin/tools/lib/packs';
import { qaTarget } from '../../scripts/qa-target.mjs';
import { AZURE_PACKS, R2_PACKS } from '../../security.config.js';
import { coffeeProfile } from '../../site.config.js';

it('keeps the Azure container keys at the R2 root, but leaves OCR on the site', () => {
	const assetUrl = (path: string) => `https://tiffin.tools${path}`;
	for (const pack of packs) {
		for (const file of pack.files) {
			const url = (packsUrl: string) => packFileUrl({ assetUrl, packsUrl }, file.path);
			if (pack.vendor) {
				expect(url(R2_PACKS)).toBe(assetUrl(file.path));
			} else if (file.sha256) {
				const azure = url(AZURE_PACKS);
				expect(azure).toMatch(/^https:\/\/filekitpacks\.blob\.core\.windows\.net\/packs\//);
				const key = azure.slice(AZURE_PACKS.length);
				expect(url(R2_PACKS)).toBe(`https://packs.tiffin.tools/${key}`);
				if (pack.id === 'office') expect(file).toHaveProperty('url', url(R2_PACKS));
			}
		}
	}
});

describe('Buy Me a Coffee build setting', () => {
	it('is off by default and accepts only a direct creator link', () => {
		expect(coffeeProfile()).toBe('');
		expect(coffeeProfile('   ')).toBe('');
		expect(coffeeProfile(' https://buymeacoffee.com/TestCreator/ ')).toBe(
			'https://buymeacoffee.com/TestCreator'
		);
		expect(coffeeProfile('https://www.buymeacoffee.com/fixture_1')).toBe(
			'https://www.buymeacoffee.com/fixture_1'
		);
	});

	it.each([
		'http://buymeacoffee.com/fixture',
		'https://buymeacoffee.com.example.org/fixture',
		'https://user@buymeacoffee.com/fixture',
		'https://buymeacoffee.com:443/fixture',
		'https://buymeacoffee.com/',
		'https://buymeacoffee.com/Login',
		'https://buymeacoffee.com/checkout',
		'https://buymeacoffee.com/fixture/extras',
		'https://buymeacoffee.com/x/../fixture',
		'https://buymeacoffee.com/fixture%2Fcheckout',
		'https://buymeacoffee.com/fixture?ref=page',
		'https://buymeacoffee.com/fixture#item'
	])('rejects %s', (url) => {
		expect(() => coffeeProfile(url)).toThrow(/BUY_ME_A_COFFEE_URL/);
	});
});

describe('QA destinations', () => {
	afterEach(() => vi.unstubAllEnvs());

	it('allows local suites but refuses production and redirect hosts without an explicit opt-in', () => {
		vi.stubEnv('ALLOW_LIVE_QA', undefined);
		expect(qaTarget('http://localhost:4173/tiffin')).toBe('http://localhost:4173/tiffin/');
		for (const host of [
			'tiffin.tools',
			'www.TIFFIN.tools.',
			'packs.tiffin.tools',
			'tiffin.example.workers.dev',
			'pub-example.r2.dev',
			'filekit.page',
			'www.filekit.page',
			'app.azurestaticapps.net'
		])
			expect(() => qaTarget(`https://${host}/`)).toThrow(/ALLOW_LIVE_QA=1/);
		vi.stubEnv('ALLOW_LIVE_QA', '1');
		expect(qaTarget('https://tiffin.tools')).toBe('https://tiffin.tools/');
	});
});
