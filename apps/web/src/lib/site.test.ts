import { describe, expect, it } from 'vitest';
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
