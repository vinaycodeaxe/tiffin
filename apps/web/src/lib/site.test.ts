import { afterEach, describe, expect, it, vi } from 'vitest';
import { qaTarget } from '../../scripts/qa-target.mjs';
import { coffeeProfile } from '../../site.config.js';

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
			'filekit.page',
			'www.filekit.page',
			'app.azurestaticapps.net'
		])
			expect(() => qaTarget(`https://${host}/`)).toThrow(/ALLOW_LIVE_QA=1/);
		vi.stubEnv('ALLOW_LIVE_QA', '1');
		expect(qaTarget('https://tiffin.tools')).toBe('https://tiffin.tools/');
	});
});
