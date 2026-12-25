import { downloaded, expect, test } from './fixtures';
import { expectAccessible } from './formats';

test.describe('timestamp & date converter', () => {
	test('converts epochs and ISO dates across time zones @smoke', async ({ page }) => {
		await page.goto('tools/timestamp-date-converter');
		await page.getByLabel('Time zone for dates without an offset').fill('UTC');
		await page.locator('#ts-input').fill('1700000000');
		const convert = page.getByRole('region', { name: 'Convert a timestamp' });
		await expect(convert).toContainText('Read as Unix seconds');
		await expect(convert).toContainText('2023-11-14T22:13:20.000Z');
		await expect(convert).toContainText('1700000000000');
		await expect(convert).toContainText('Tue, 14 Nov 2023 22:13:20 +0000');
		await expect(page.getByRole('region', { name: 'Around the world' })).toContainText(
			'2023-11-15T03:43:20.000+05:30'
		);
		await page.locator('#ts-input').fill('1700000000123456');
		await expect(convert).toContainText('Read as Unix microseconds');
		await expect(convert).toContainText('2023-11-14T22:13:20.123456Z');
		await page.locator('#ts-input').fill('2025-03-14T09:30:00+05:30');
		await expect(convert).toContainText('1741924800');
		await expectAccessible(page);
	});
});

test.describe('cron expression explainer', () => {
	test('explains, validates and lists the next runs in a time zone', async ({ page }) => {
		await page.goto('tools/cron-expression-explainer');
		const meaning = page.locator('#cron-meaning');
		await expect(meaning).toContainText('At 09:30, Monday through Friday');
		await page.getByLabel('Time zone').fill('UTC');
		await page.getByLabel('How many').selectOption('5');
		const runs = page.getByRole('region', { name: 'Next runs' }).getByRole('listitem');
		await expect(runs).toHaveCount(5);
		for (const text of await runs.allTextContents()) {
			expect(text).toMatch(/T09:30:00\.000Z/);
			expect(text).not.toMatch(/Saturday|Sunday/);
		}
		await expectAccessible(page);

		await page.locator('#cron-input').fill('*/15 * * * *');
		await expect(meaning).toContainText('Every 15 minutes');
		await page.locator('#cron-input').fill('61 * * * *');
		await expect(page.getByRole('alert')).toHaveText('Minute 61 is out of range — use 0–59.');
		await page.getByRole('group', { name: 'Presets' }).getByRole('button').first().click();
		await expect(page.getByRole('alert')).toHaveCount(0);
	});
});

test.describe('number base converter', () => {
	test('converts bases, big integers and two’s complement bits', async ({ page }) => {
		await page.goto('tools/number-base-converter');
		const number = page.getByRole('region', { name: 'Number', exact: true });
		await expect(number).toContainText('12,648,430');
		await expect(number).toContainText('1100 0000 1111 1111 1110 1110');
		await expect(number).toContainText('60177756');
		await expect(number).toContainText('7J3LA');

		await page.locator('#base-input').fill('-1');
		const bits = page.getByRole('region', { name: 'Bits & two’s complement' });
		await bits.getByRole('radio', { name: '8', exact: true }).click();
		await expect(bits).toContainText('255');
		await expect(bits).toContainText('0xFF');
		await bits.getByRole('button', { name: /^Bit 7:/ }).click();
		await expect(page.locator('#base-input')).toHaveValue('127');
		await expectAccessible(page);

		await page.locator('#base-input').fill('0xFFFFFFFFFFFFFFFFFFFF');
		await expect(number).toContainText('1,208,925,819,614,629,174,706,175');
		await page.locator('#base-input').fill('0b102');
		await expect(number).toContainText("“2” isn't a binary digit (use 0–1).");
	});
});

test.describe('JSON to types', () => {
	test('infers TypeScript, Zod and JSON Schema from a sample', async ({ page }) => {
		await page.goto('tools/json-to-types');
		const out = page.getByRole('region', { name: 'Generated code' });
		await expect(out).toContainText('export type Order = OrderItem[];');
		await expect(out).toContainText('coupon: string | null;');
		await expect(out).toContainText('notes?: string;');
		await expectAccessible(page);

		await page.locator('#types-lang').selectOption('zod');
		await expect(out).toContainText("import { z } from 'zod';");
		await expect(out).toContainText('notes: z.string().optional(),');
		await page.locator('#types-lang').selectOption('json-schema');
		await expect(out).toContainText('"$schema"');
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download .schema.json' }).click()
		]);
		expect(download.suggestedFilename()).toBe('Order.schema.json');
		const schema = JSON.parse((await downloaded(download)).toString()) as { type: string };
		expect(schema.type).toBe('array');

		await page.locator('#types-in').fill('{"a": 1,}');
		await expect(page.getByRole('alert')).toContainText('Invalid JSON at line 1');
	});
});

test.describe('code formatter & minifier', () => {
	test('formats and minifies JavaScript in a worker', async ({ page }) => {
		await page.goto('tools/code-formatter-minifier');
		const result = page.getByRole('region', { name: 'Result' });
		await expect(result.locator('pre')).toHaveText(
			'const greet = (name) => {\n  return `Hello, ${name}!`;\n};\nconsole.log(greet("Tiffin"));\n'
		);
		await expectAccessible(page);
		await page.getByRole('radio', { name: 'Minify' }).click();
		await page.getByRole('button', { name: 'Minify', exact: true }).click();
		await expect(result.locator('pre')).toHaveText(
			'const greet=e=>`Hello, ${e}!`;console.log(greet("Tiffin"));'
		);
		await expect(result).toContainText('smaller');
		// One long line: the result scrolls sideways on phones and must stay keyboard-reachable.
		await expectAccessible(page);
	});

	test('a syntax error points to its line and column', async ({ page }) => {
		// SQL, CSS and the other languages are unit-tested (devtools.test.ts).
		await page.goto('tools/code-formatter-minifier');
		const input = page.locator('#fmt-in');
		const result = page.getByRole('region', { name: 'Result' });
		await input.fill('const = 1');
		await page.getByRole('button', { name: 'Format code', exact: true }).click();
		await expect(result.getByRole('alert')).toContainText('line 1, column 7');
		await result.getByRole('button', { name: 'Show' }).click();
		await expect(input).toBeFocused();
	});
});
