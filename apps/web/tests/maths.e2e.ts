import type { Page } from '@playwright/test';
import { activeDownloads, captureClipboard, downloaded, expect, test } from './fixtures';
import { expectAccessible } from './formats';
import { keepShelf, narrow } from './publishing';

const duration = 'tools/duration-calculator';
const draw = 'tools/random-draw';
const fractions = 'tools/fractions-proportions';
const integers = 'tools/integer-properties';
const quadratic = 'tools/quadratic-solver';
const timer = 'tools/timer-stopwatch';
const electricity = 'tools/electricity-cost-planner';
const fuel = 'tools/trip-fuel-budget';
const pace = 'tools/pace-split-planner';
const scientific = 'tools/scientific-calculator';
const timestamp = 'tools/timestamp-date-converter';
const units = 'tools/unit-converter';
const base = { tag: '@base' };
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const select = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const answer = (page: Page) => page.locator('.data-desk .answer');
const alert = (page: Page) => page.getByRole('main').getByRole('alert');
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const related = (page: Page) => page.getByRole('region', { name: 'Related tools' });

const privateText =
	/PrivateOrchid|PrivateLeg|PrivateFan|2021-01-01|MCMXCIV|1234567\.8901|test:shelf-write/i;
const leaks: string[] = [];

test.beforeEach(narrow);
test.beforeEach(async ({ page, context }) => {
	leaks.length = 0;
	await keepShelf(page);
	context.on('request', (r) => {
		if (r.method() !== 'GET' || r.postData() || privateText.test(decodeURIComponent(r.url())))
			leaks.push(r.url());
	});
	page.on('console', (line) => {
		if (privateText.test(line.text())) leaks.push('console');
	});
});

test.afterEach(async ({ page, context }) => {
	expect(leaks).toEqual([]);
	expect(
		await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage]))
	).not.toMatch(privateText);
	const { origins } = await context.storageState({ indexedDB: true });
	expect(JSON.stringify(origins)).not.toMatch(privateText);
});

async function check(page: Page, existing = false) {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		window.scrollTo({ top: 0, behavior: 'instant' });
	});
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	if (!existing) {
		expect(page.url()).not.toMatch(/[?#]/);
		expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
	}
	await expectAccessible(page);
}

test(
	'duration: signed totals past midnight and an ISO download released on reset or leaving',
	base,
	async ({ page }) => {
		await page.goto(duration);
		const time = field(page, 'Durations');
		await time.fill('1:65');
		await expect(alert(page)).toContainText('00–59');
		await time.fill('23:59:59.950 + 100ms');
		await expect(answer(page)).toHaveText('24:00:00.050');
		await check(page);
		const active = await activeDownloads(page);
		async function save() {
			const [file] = await Promise.all([
				page.waitForEvent('download'),
				button(page, 'Download ISO text').click()
			]);
			expect(file.suggestedFilename()).toBe('duration.txt');
			return (await downloaded(file)).toString('utf8');
		}
		expect(await save()).toBe('PT24H0.05S');
		expect(await active()).toBe(1);
		await button(page, 'Reset').press('Enter');
		expect(await active()).toBe(0);
		await expect(time).toHaveValue('');
		await time.fill('1h\n-2h\n-1ns');
		expect(await save()).toBe('-PT1H0.000000001S');
		await related(page)
			.getByRole('link', { name: /^Timer & stopwatch/ })
			.click();
		await expect(page.getByRole('timer')).toHaveText('00:00:00.000');
		expect(await active()).toBe(0);
	}
);

test('random draw: formatted inclusive samples, duplicate tickets, shuffle, dice and coin', async ({
	page
}) => {
	await page.goto(draw);
	const mode = select(page, 'Draw from');
	const count = field(page, 'Count (1–1000)');
	const results = field(page, 'Results');
	await expect(results).toHaveCount(0);
	await button(page, '001–999').click();
	await field(page, 'Maximum').fill('2');
	await count.fill('3');
	await page.getByRole('checkbox', { name: 'Without replacement' }).press('Space');
	await button(page, 'Pick at random').press('Enter');
	await expect(alert(page)).toContainText('Only 2 distinct');
	await count.fill('2');
	await button(page, 'Pick at random').click();
	expect((await results.inputValue()).split('\n').sort()).toEqual(['001', '002']);
	await button(page, '0.00–1.00').click();
	await expect(results).toHaveCount(0);
	await field(page, 'Minimum').fill('0.99');
	await button(page, 'Pick at random').click();
	expect((await results.inputValue()).split('\n').sort()).toEqual(['0.99', '1.00']);
	await mode.selectOption('list');
	await expect(results).toHaveCount(0);
	const entries = field(page, 'Entries (one per line)');
	await entries.fill('PrivateOrchid\nFern\nFern');
	await button(page, 'Pick at random').click();
	expect((await results.inputValue()).split('\n').sort()).toEqual(['Fern', 'PrivateOrchid']);
	await mode.selectOption('shuffle');
	await button(page, 'Shuffle').click();
	expect((await results.inputValue()).split('\n').sort()).toEqual([
		'Fern',
		'Fern',
		'PrivateOrchid'
	]);
	await check(page);
	await mode.selectOption('dice');
	await select(page, 'Sides per die').selectOption('6');
	await button(page, 'Roll').click();
	await expect(results).toHaveValue(/^[1-6]\n[1-6]$/);
	await mode.selectOption('coin');
	await button(page, 'Flip').click();
	await expect(results).toHaveValue(/^(Heads|Tails)\n(Heads|Tails)$/);
	await button(page, 'Reset').click();
	await mode.selectOption('list');
	await expect(entries).toHaveValue('');
	await expect(results).toHaveCount(0);
});

test('fractions: exact arithmetic, zero denominator and missing ratio terms', async ({ page }) => {
	await page.goto(fractions);
	const op = select(page, 'Operation');
	await field(page, 'First value').fill('4/6');
	await expect(answer(page)).toHaveText('2/3');
	await op.selectOption('subtract');
	await field(page, 'Second value').fill('7/9');
	await expect(answer(page)).toHaveText('-1/9');
	const clipboard = await captureClipboard(page);
	await button(page, 'Copy exact value').press('Enter');
	expect(await clipboard()).toBe('-1/9');
	await field(page, 'Second value').fill('7/0');
	await expect(alert(page)).toContainText('denominator cannot be zero');
	await expect(answer(page)).toHaveCount(0);
	await op.selectOption('proportion');
	await field(page, 'Term A').fill('0');
	await field(page, 'Term C').fill('0');
	await field(page, 'Term D').fill('6');
	await expect(alert(page)).toContainText('Many solutions');
	await field(page, 'Term C').fill('3');
	await expect(alert(page)).toContainText('No solution');
	await field(page, 'Term A').fill('2');
	await expect(answer(page)).toHaveText('B = 4');
	await check(page);
	await button(page, 'Reset').click();
	await expect(field(page, 'First value')).toHaveValue('');
});

test('integers: signed factors, primality and large common values', async ({ page }) => {
	await page.goto(integers);
	const first = field(page, 'First integer');
	await first.fill('-72');
	await field(page, 'Second integer (optional)').fill('42');
	const panel = page.getByRole('region', { name: 'Integer properties', exact: true });
	await expect(panel).toContainText('-1 × 2 × 2 × 2 × 3 × 3');
	await expect(panel.locator('dd')).toHaveText(['6', '504']);
	await first.fill('0');
	await expect(panel).toContainText('Zero has no prime factorisation');
	await expect(panel.locator('dd')).toHaveText(['42', '0']);
	await first.fill('1000000000001');
	await expect(alert(page)).toContainText('1000000000000');
	await first.fill('2147483647');
	await expect(panel).toContainText('2147483647 · Prime');
	await check(page);
});

test('quadratic: small real root, conjugates, repeated, linear and constant equations', async ({
	page
}) => {
	await page.goto(quadratic);
	const a = field(page, 'a (quadratic)');
	const b = field(page, 'b (linear)');
	const c = field(page, 'c (constant)');
	await a.fill('1');
	await b.fill('1e12');
	await c.fill('1');
	await expect(answer(page)).toHaveText('x = -1000000000000 or -1e-12');
	await b.fill('2');
	await expect(answer(page)).toHaveText('x = -1');
	await expect(page.getByText('Repeated real root')).toBeVisible();
	await c.fill('5');
	await expect(answer(page)).toHaveText('x = -1 ± 2i');
	await check(page);
	await a.fill('0');
	await expect(answer(page)).toHaveText('x = -2.5');
	await b.fill('0');
	await expect(answer(page)).toHaveText('No solution.');
	await c.fill('0');
	await expect(answer(page)).toHaveText('Every value of x works.');
	await a.fill('NaN');
	await expect(alert(page)).toContainText('coefficient');
});

test('scientific: keypad edits, precedence, angles, precision and non-maths errors', async ({
	page
}) => {
	await page.goto(scientific);
	const input = field(page, 'Calculation');
	for (const key of ['sqrt(', '9', 'Close parenthesis )', 'Add (+)', '2', 'Power (^)', '3'])
		await button(page, key).click();
	await expect(input).toHaveValue('sqrt(9)+2^3');
	await expect(answer(page)).toHaveText('11');
	await button(page, 'Delete').click();
	await expect(answer(page)).toHaveCount(0);
	await button(page, '4').click();
	await expect(answer(page)).toHaveText('19');
	await input.selectText();
	await button(page, '5').click();
	await expect(input).toHaveValue('5');
	await input.fill('sin(30) + log(100) + 3! + 5 mod 4');
	await expect(answer(page)).toHaveText('9.5');
	await radio(page, 'Degrees').press('ArrowRight');
	await input.fill('sin(pi/2) / 3');
	await select(page, 'Significant digits').selectOption('4');
	await expect(answer(page)).toHaveText('0.3333');
	await check(page);
	await input.fill('1234567.8901 - 1234567');
	await expect(answer(page)).toHaveText('0.8901');
	await input.fill('Math.sin(0)');
	await expect(alert(page)).toBeVisible();
	await input.fill('1/0');
	await expect(alert(page)).toContainText('divide by zero');
	await input.fill('1'.repeat(513));
	await expect(alert(page)).toContainText('512');
	await button(page, 'Reset').press('Enter');
	await expect(input).toHaveValue('');
	await expect(radio(page, 'Degrees')).toBeChecked();
});

test('clock: explicit start, lap deltas, pause and delayed countdown and focus callbacks', async ({
	page
}) => {
	const start = new Date('2026-03-03T00:00:00Z');
	await page.clock.install({ time: start });
	await page.goto(timer);
	const time = page.getByRole('timer');
	await expect(time).toHaveText('00:00:00.000');
	await page.clock.pauseAt(new Date(start.getTime() + 60_000));
	await expect(time).toHaveText('00:00:00.000');
	const press = (name: string) => button(page, name).press('Enter');
	await press('Start');
	await page.clock.fastForward(1234);
	await press('Lap');
	await press('Pause');
	await page.clock.fastForward(9000);
	await expect(time).toHaveText('00:00:01.234');
	await press('Resume');
	await page.clock.fastForward(2000);
	await press('Lap');
	await expect(page.getByRole('table', { name: 'Laps' }).locator('tbody td')).toHaveText([
		'00:00:01.234',
		'00:00:01.234',
		'00:00:02.000',
		'00:00:03.234'
	]);
	await press('Reset');
	await expect(page.getByRole('table')).toHaveCount(0);
	await radio(page, 'Stopwatch').press('ArrowRight');
	const countdown = field(page, 'Countdown duration');
	await countdown.fill('0s');
	await expect(button(page, 'Start')).toBeDisabled();
	await expect(alert(page)).toContainText('millisecond');
	await countdown.fill('3s');
	await press('Start');
	await page.clock.fastForward(1250);
	await press('Pause');
	await expect(time).toHaveText('00:00:01.750');
	await page.clock.fastForward(7000);
	await press('Resume');
	await page.clock.fastForward(5000);
	await expect(time).toHaveText('00:00:00.000');
	await expect(page.getByText('Time is up', { exact: true })).toBeVisible();
	await press('Start again');
	await page.clock.fastForward(500);
	await expect(time).toHaveText('00:00:02.500');
	await press('Reset');
	await radio(page, 'Countdown').press('ArrowRight');
	await field(page, 'Focus duration').fill('2s');
	await field(page, 'Rest duration').fill('1s');
	await field(page, 'Rounds (1–100)').fill('4');
	await press('Start');
	await page.clock.fastForward(5250);
	await expect(time).toHaveAccessibleName('Rest time · round 2 of 4');
	await expect(time).toHaveText('00:00:00.750');
	await page.clock.fastForward(4250);
	await expect(time).toHaveAccessibleName('Focus time · round 4 of 4');
	await expect(time).toHaveText('00:00:01.500');
	await page.clock.fastForward(1500);
	await expect(time).toHaveAccessibleName('All rounds complete');
	await page.clock.resume();
	await check(page);
	await press('Reset');
	await press('Start');
	await related(page)
		.getByRole('link', { name: /^Duration calculator/ })
		.click();
	await expect(field(page, 'Durations')).toBeVisible();
	await related(page)
		.getByRole('link', { name: /^Timer & stopwatch/ })
		.click();
	await expect(time).toHaveText('00:00:00.000');
	await expect(button(page, 'Start')).toBeEnabled();
});

test('electricity: separate usage and fixed fees when comparing appliances', async ({ page }) => {
	await page.goto(electricity);
	await field(page, 'Tariff per kWh').fill('6.75');
	await field(page, 'Fixed fee for period').fill('15.50');
	await field(page, 'Name (optional)').fill('PrivateFan');
	await field(page, 'Power (W)').fill('150');
	const hours = field(page, 'Hours per day');
	await hours.fill('25');
	await expect(alert(page)).toContainText('24 hours');
	await hours.fill('2');
	await expect(answer(page)).toHaveText('INR 76.25');
	await expect(page.locator('.data-desk dd')).toHaveText(['9 kWh', 'INR 60.75', 'INR 15.50']);
	await button(page, 'Add appliance').press('Enter');
	await field(page, 'Power (W)').last().fill('100');
	await hours.last().fill('1');
	await expect(page.getByRole('table').locator('tbody td')).toHaveText([
		'9',
		'60.75',
		'3',
		'20.25'
	]);
	await expect(answer(page)).toHaveText('INR 96.50');
	await check(page);
	await button(page, 'Remove appliance 2').click();
	await expect(answer(page)).toHaveText('INR 76.25');
	await button(page, 'Reset').click();
	await expect(field(page, 'Name (optional)')).toHaveValue('');
	await expect(answer(page)).toHaveCount(0);
});

test('trip fuel: segment efficiencies, individual prices and totals', async ({ page }) => {
	await page.goto(fuel);
	await field(page, 'Name (optional)').fill('PrivateLeg');
	await field(page, 'Distance (km)').fill('100');
	const efficiency = field(page, 'Efficiency (km/L)');
	await efficiency.fill('0');
	await field(page, 'Price per litre').fill('95.25');
	await expect(alert(page)).toContainText('positive');
	await efficiency.fill('20');
	await button(page, 'Add segment').click();
	await field(page, 'Distance (km)').last().fill('60');
	await efficiency.last().fill('15');
	await expect(page.locator('.data-desk dd')).toHaveText(['160 km', '9 L']);
	await expect(answer(page)).toHaveText('INR 857.25');
	await field(page, 'Price per litre').last().fill('100');
	await expect(answer(page)).toHaveText('INR 876.25');
	await check(page);
	await button(page, 'Remove segment 1').click();
	await expect(answer(page)).toHaveText('INR 400.00');
});

test('pace: exact per-unit time, partial last split and cumulative rounding', async ({ page }) => {
	await page.goto(pace);
	await field(page, 'Total distance (km)').fill('10.5');
	await field(page, 'Elapsed time').fill('55:00');
	await expect(answer(page)).toHaveText('00:05:14.286 / km');
	await expect(page.getByText('Exact pace: 2200/7 seconds per km')).toBeVisible();
	const rows = page.getByRole('table', { name: 'Split times' }).locator('tbody tr');
	await expect(rows).toHaveCount(11);
	await expect(rows.last().locator('td')).toHaveText([
		'0.5',
		'10.5',
		'00:02:37.143',
		'00:55:00.000'
	]);
	const times = await rows.locator('td:nth-child(4)').allTextContents();
	const seconds = times.map((s) => s.split(':').reduce((a, part) => 60 * a + Number(part), 0));
	expect(seconds.reduce((a, b) => a + b, 0)).toBeCloseTo(3300, 8);
	await check(page);
	await radio(page, 'Kilometres').press('ArrowRight');
	await expect(answer(page)).toContainText('/ mi');
	await field(page, 'Split distance (mi)').fill('0.001');
	await expect(alert(page)).toContainText('500 splits');
	await expect(rows).toHaveCount(0);
});

test(
	'calendar: existing difference and addition links, ISO week boundaries and custom holidays',
	base,
	async ({ page }) => {
		await page.goto(`${timestamp}#diff`);
		await expect(radio(page, 'Difference')).toBeChecked();
		await field(page, 'Start date').fill('2020-12-28');
		await field(page, 'End date').fill('2021-01-04');
		await expect(
			page.locator('dl div').filter({ hasText: 'Weekdays (Mon–Fri)' }).locator('dd')
		).toHaveText('5');
		await radio(page, 'Weeks & working days').click();
		const week = field(page, 'Date or ISO week');
		const holidays = field(page, 'Holidays to exclude (optional)');
		await week.fill('2021-01-01');
		await expect(page.getByText('2020-W53', { exact: true })).toBeVisible();
		await expect(page.getByText('2020-12-28 to 2021-01-03 (end included)')).toBeVisible();
		await expect(answer(page)).toHaveText('5 working days');
		await holidays.fill('2021-01-01\n2021-01-01\n2021-01-02');
		await expect(answer(page)).toHaveText('4 working days');
		await expect(page.locator('.data-desk dd')).toHaveText(['5', '1']);
		await check(page, true);
		await week.fill('2021-W53');
		await expect(alert(page)).toContainText('52 weeks');
		await week.fill('2020-W53');
		await expect(answer(page)).toHaveText('4 working days');
		await radio(page, 'Custom dates').click();
		await field(page, 'Start date (inclusive)').fill('2020-12-31');
		await field(page, 'End date').fill('2021-01-04');
		await expect(answer(page)).toHaveText('2 working days');
		await select(page, 'Last day').selectOption({ label: 'Exclude the end date' });
		await expect(answer(page)).toHaveText('1 working day');
		await holidays.fill('2021-02-29');
		await expect(alert(page)).toContainText('Holiday 1');
		await button(page, 'Reset').click();
		await expect(holidays).toHaveValue('');
		await expect(page).toHaveURL(/timestamp-date-converter#diff$/);
		await page.goto('tools');
		await page.goto(`${timestamp}#add`);
		await expect(radio(page, 'Add / subtract')).toBeChecked();
		await field(page, 'Time zone for dates without an offset').fill('UTC');
		await field(page, 'Start date').fill('2024-01-31');
		await field(page, 'How many').fill('1');
		await select(page, 'Unit').selectOption('months');
		await expect(page.getByRole('region', { name: 'Add or subtract time' })).toContainText(
			'2024-02-29T00:00:00.000Z'
		);
	}
);

test(
	'number formats: valid scale links survive Roman and ordinal conversions without sharing the new input',
	base,
	async ({ page }) => {
		await page.goto(`${units}?c=numbers&v=2.5&f=crore&t=million`);
		await expect(page.getByTestId('unit-result')).toHaveText('25');
		await expect(page.getByTestId('num-words')).toHaveText('two crore fifty lakh');
		const old = page.url();
		await button(page, 'Roman & ordinals').click();
		const input = field(page, 'Number, Roman numeral or ordinal');
		await input.fill('IIII');
		await expect(alert(page)).toContainText('standard Roman');
		await input.fill('MCMXCIV');
		await expect(page.locator('.data-desk dd')).toHaveText([
			'1994',
			'MCMXCIV',
			'1994th',
			'1.994e+3',
			'one thousand nine hundred ninety-four'
		]);
		await check(page, true);
		await input.fill('21st');
		await expect(page.locator('.data-desk dd').nth(1)).toHaveText('XXI');
		await expect(page).toHaveURL(old);
		await button(page, 'Numbers (lakh/crore)').click();
		await expect(page.getByTestId('unit-result')).toHaveText('25');
		await button(page, 'Roman & ordinals').click();
		await expect(input).toHaveValue('');
		await button(page, 'Weight').click();
		await field(page, 'Value').fill('1');
		await expect(page.getByTestId('unit-result')).toHaveText('2.204623');
	}
);

const searches = [
	['add time', duration],
	['random number generator', draw],
	['fraction calculator', fractions],
	['prime factorization', integers],
	['quadratic formula', quadratic],
	['pomodoro', timer],
	['electricity bill calculator', electricity],
	['fuel cost calculator', fuel],
	['running pace', pace],
	['business days', timestamp],
	['roman numerals', units],
	['scientific calculator', scientific]
] as const;

test(
	'search, palette and direct related cards find each job under the current base',
	base,
	async ({ page, baseURL }) => {
		await page.goto('tools');
		const first = page.getByRole('region', { name: 'Search results' }).getByRole('link').first();
		for (const [query, path] of searches) {
			await page.getByRole('searchbox').fill(query);
			await expect(first, query).toHaveAttribute('href', new URL(path, baseURL).pathname);
		}
		await page.keyboard.press('ControlOrMeta+k');
		const palette = page.getByRole('dialog').getByRole('combobox');
		await palette.fill('scientific calculator');
		await expect(page.getByRole('option').first()).toContainText('Scientific calculator');
		await palette.press('Enter');
		await expect(field(page, 'Calculation')).toBeVisible();
		for (const [source, targets] of [
			['tools/percentage-calculator', [quadratic, fractions]],
			['tools/number-base-converter', [integers]],
			[units, [electricity, fuel, pace, duration]],
			[timestamp, [timer]],
			['tools/statistics-calculator', [draw, scientific]]
		] as const) {
			await page.goto(source);
			for (const path of targets)
				await expect(
					related(page).locator(`a[href="${new URL(path, baseURL).pathname}"]`)
				).toHaveCount(1);
		}
		await related(page)
			.getByRole('link', { name: /^Random draw/ })
			.click();
		await expect(button(page, 'Pick at random')).toBeVisible();
	}
);

test(
	'all local calculators work offline after one visit each, without warming via online reloads',
	base,
	async ({ page, context, browserName }) => {
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		for (const [, path] of searches) {
			await page.goto(path);
			if (path === timestamp) await expect(radio(page, 'Weeks & working days')).toBeVisible();
			else await expect(button(page, 'Reset')).toBeVisible();
		}
		if (browserName === 'chromium') {
			const session = await context.newCDPSession(page);
			await session.send('Network.clearBrowserCache');
			await session.detach();
		} else {
			// WebKit has no CDP cache command. Routing disables the browser HTTP cache.
			await context.route('**/*', (route) => route.continue());
		}
		await context.setOffline(true);
		await page.goto(duration);
		await field(page, 'Durations').fill('1h - 2s');
		await expect(answer(page)).toHaveText('00:59:58.000');
		await page.goto(draw);
		await select(page, 'Draw from').selectOption('list');
		await field(page, 'Entries (one per line)').fill('PrivateOrchid');
		await button(page, 'Pick at random').click();
		await expect(field(page, 'Results')).toHaveValue('PrivateOrchid');
		await page.goto(fractions);
		await field(page, 'First value').fill('10/15');
		await expect(answer(page)).toHaveText('2/3');
		await page.goto(integers);
		await field(page, 'First integer').fill('97');
		await expect(page.getByText('97 · Prime')).toBeVisible();
		await page.goto(quadratic);
		await field(page, 'a (quadratic)').fill('1');
		await field(page, 'b (linear)').fill('0');
		await field(page, 'c (constant)').fill('-4');
		await expect(answer(page)).toHaveText('x = -2 or 2');
		await page.goto(timer);
		await button(page, 'Start').press('Enter');
		await expect(page.getByRole('timer')).not.toHaveText('00:00:00.000');
		await button(page, 'Pause').press('Enter');
		await page.goto(electricity);
		await field(page, 'Power (W)').fill('1000');
		await field(page, 'Hours per day').fill('1');
		await field(page, 'Tariff per kWh').fill('1');
		await expect(answer(page)).toHaveText('INR 30.00');
		await page.goto(fuel);
		await field(page, 'Distance (km)').fill('85');
		await field(page, 'Efficiency (km/L)').fill('17');
		await field(page, 'Price per litre').fill('95.25');
		await expect(answer(page)).toHaveText('INR 476.25');
		await page.goto(pace);
		await field(page, 'Total distance (km)').fill('5');
		await field(page, 'Elapsed time').fill('25min');
		await expect(answer(page)).toHaveText('00:05:00.000 / km');
		await page.goto(scientific);
		await field(page, 'Calculation').fill('2^3^2');
		await expect(answer(page)).toHaveText('512');
		await page.goto(timestamp);
		await radio(page, 'Weeks & working days').click();
		await field(page, 'Date or ISO week').fill('2020-W53');
		await expect(answer(page)).toHaveText('5 working days');
		await page.goto(units);
		await button(page, 'Roman & ordinals').click();
		await field(page, 'Number, Roman numeral or ordinal').fill('42');
		await expect(page.getByText('XLII', { exact: true })).toBeVisible();
		await context.setOffline(false);
	}
);
