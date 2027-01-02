import type { Locator } from '@playwright/test';
import { levels } from '@tiffin/tools/security/lab/levels';
import { expect, test } from './fixtures';
import { expectAccessible, pngSize } from './formats';
import { saveImage } from './publishing';

const lab = 'tools/web-security-practice-lab';

interface Counted {
	counts: { started: number };
}

test('a beginner finds and repairs all ten mistakes', async ({ page }) => {
	test.setTimeout(180_000);
	const dialogs: string[] = [];
	page.on('dialog', (dialog) => {
		dialogs.push(dialog.message());
		void dialog.dismiss();
	});
	await page.goto(lab);
	const shop = page.getByRole('group', { name: 'Made-up browser' });
	await page.getByRole('button', { name: 'Start', exact: true }).click();

	for (const [i, level] of levels.entries()) {
		await test.step(level.id, async () => {
			await expect(page.getByRole('heading', { name: `${i + 1}. ${level.title}` })).toBeFocused();
			await expect(shop.getByRole('heading')).toBeVisible();
			const flag = page.getByRole('button', { name: level.flag });
			await expect(flag).toBeHidden();

			if (level.id === 'reset')
				for (const name of ['guest', 'meera']) {
					await shop.getByLabel('Name').fill(name);
					await shop.getByRole('button', { name: 'Send me a link' }).click();
					await expect(shop.getByText(`If we know ${name}`)).toBeVisible();
				}
			await page.getByRole('button', { name: 'Show a hint' }).click();
			for (let more = 1; more < 3; more++)
				await page.getByRole('button', { name: 'Show the next hint' }).click();
			await page.getByRole('button', { name: 'Fill it in for me' }).click();
			if (level.id === 'price') {
				await expect(shop.getByLabel('Value of price')).toHaveValue('1');
				await shop.getByText('Page', { exact: true }).click();
			}
			const fill = level.fill({ cookies: { token: 'e30.e30.' }, codes: new Map() } as never);
			if (fill?.address || level.id === 'reset')
				await shop.getByRole('button', { name: 'Open', exact: true }).click();
			else if (fill?.boxes)
				await shop.getByRole('button', { name: /^(Buy|Sign in|Search|Send)$/ }).click();
			await expect(page.getByText('There’s a flag. Press it to take it.')).toBeVisible();
			await flag.click();

			await expect(page.getByRole('heading', { name: 'You found it' })).toBeFocused();
			const wrong = level.fixes.findIndex((fix) => !fix.right);
			const options = page.getByRole('list', { name: 'What repairs it?' }).getByRole('button');
			await options.nth(wrong).click();
			await expect(page.getByText('This doesn’t repair it.')).toBeVisible();
			await options.nth(level.fixes.findIndex((fix) => fix.right)).click();
			await expect(page.getByText('This repairs it.')).toBeVisible();
			await expect(page.getByRole('radio', { name: 'After the repair' })).toBeChecked();
			if (i === 4) await expectAccessible(page);
			await page
				.getByRole('button', { name: i < 9 ? 'Next level' : 'The end' })
				.last()
				.click();
		});
	}
	await expect(
		page.getByRole('heading', { name: 'All mistakes are repaired. Kettle Lane can open.' })
	).toBeFocused();
	expect(pngSize(await saveImage(page))).toEqual({ width: 1200, height: 630 });
	await expect(page.getByRole('link', { name: 'OWASP Juice Shop' })).toHaveAttribute(
		'href',
		'https://owasp.org/www-project-juice-shop/'
	);
	await expectAccessible(page);
	expect(dialogs, 'nothing that was typed ran').toEqual([]);
});

test('the repaired shop withstands the same trick, and the database is a real one', async ({
	page
}) => {
	await page.goto(lab);
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.getByRole('button', { name: /^5: / }).click();
	const shop = page.getByRole('group', { name: 'Made-up browser' });
	const signIn = async (name: string) => {
		await shop.getByLabel('Name', { exact: true }).fill(name);
		await shop.getByLabel('Password', { exact: true }).fill('x');
		await shop.getByRole('button', { name: 'Sign in' }).click();
	};
	await signIn("'");
	await expect(shop.getByText('Database error: unrecognized token')).toBeVisible();
	// As an iPhone’s keyboard writes it.
	await signIn('meera’ —');
	await page.getByRole('button', { name: /^flag\{a-value/ }).click();
	await page.getByRole('button', { name: /^Put placeholders into/ }).click();
	await signIn("meera' --");
	await expect(shop.getByText('Wrong name or password.')).toBeVisible();
	await expect(page.getByText('WHERE name = ? AND password = ?')).toBeVisible();

	// Code in a comment is shown as what it would have done, and never becomes part of the page.
	await page.getByRole('button', { name: /^7: / }).click();
	await shop
		.getByLabel('Your comment')
		.fill('<b>Hi</b> <img src=x onerror="document.title=\'changed\'">');
	await shop.getByRole('button', { name: 'Send' }).click();
	await expect(page.getByText("document.title='changed'", { exact: true })).toBeVisible();
	await expect(shop.locator('img, script, b')).toHaveCount(0);
	await expect(page).toHaveTitle(/^Learn web security/);
});

test('a question that floods the page or stays open does no harm', async ({ page }) => {
	await page.goto(lab);
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.getByRole('button', { name: /^6: / }).click();
	const shop = page.getByRole('group', { name: 'Made-up browser' });
	const search = async (words: string) => {
		await shop.getByLabel('Search our teas').fill(words);
		await shop.getByRole('button', { name: 'Search' }).click();
	};
	await expect(shop.getByText('Assam Gold')).toBeVisible();
	await search("' UNION SELECT hex(zeroblob(5000000)), 1 --");
	await expect(shop.getByText(/^0{300}$/)).toBeVisible();
	await search("'; BEGIN; --");
	await expect(shop.getByText(/^0{300}$/)).toBeHidden();
	await search('Darjeeling');
	await expect(shop.getByText('Darjeeling First Flush')).toBeVisible();
	await expect(page.getByText("The SQL engine couldn't start")).toBeHidden();
});

test('a level that was left while its database was loading leaves the next one alone', async ({
	page
}) => {
	// The database answers late, as on a slow phone.
	await page.addInitScript(() => {
		const counts = { started: 0 };
		Object.assign(window, { counts });
		window.Worker = class extends Worker {
			constructor(url: string | URL, options?: WorkerOptions) {
				super(url, options);
				if (options?.name === 'tiffin-sql') counts.started++;
			}
			override postMessage(message: unknown) {
				setTimeout(() => super.postMessage(message), 300);
			}
		};
	});
	await page.goto(lab);
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.getByRole('button', { name: /^6: / }).click();
	await page.getByRole('button', { name: /^7: / }).click();
	await page.waitForTimeout(3000);
	expect(await page.evaluate(() => (window as never as Counted).counts.started)).toBe(1);
	await page.getByRole('button', { name: 'Show a hint' }).click();
	for (let more = 1; more < 3; more++)
		await page.getByRole('button', { name: 'Show the next hint' }).click();
	await page.getByRole('button', { name: 'Fill it in for me' }).click();
	await expect(page.getByLabel('Your comment')).toHaveValue("<script>alert('Hello')</script>");
});

test('cookies and a token can be changed by hand', async ({ page }) => {
	await page.goto(lab);
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	const shop = page.getByRole('group', { name: 'Made-up browser' });
	const type = async (box: Locator, text: string) => {
		await box.press('ControlOrMeta+a');
		await box.press('Delete');
		await box.pressSequentially(text);
	};
	const openStaff = async () => {
		await type(shop.getByLabel('Web address'), '/staff');
		await shop.getByLabel('Web address').press('Enter');
	};
	await page.getByRole('button', { name: /^4: / }).click();
	await shop.getByText('Cookies').click();
	await type(shop.getByLabel('role'), 'owner');
	await openStaff();
	await expect(shop.getByText('owner')).toBeVisible();
	await shop.getByText('Cookies').click();
	await type(shop.getByLabel('role'), 'staff');
	await openStaff();
	await expect(page.getByRole('button', { name: /^flag\{cookies-belong/ })).toBeVisible();

	await page.getByRole('button', { name: /^9: / }).click();
	await shop.getByText('Cookies').click();
	const before = await shop.getByLabel('token', { exact: true }).inputValue();
	await type(shop.getByLabel('Second part of the token'), '{"name":"guest","role":"staff"}');
	const after = await shop.getByLabel('token', { exact: true }).inputValue();
	expect(after.split('.')[1]).toBe(
		Buffer.from('{"name":"guest","role":"staff"}').toString('base64url')
	);
	expect(after.split('.')[2], 'the old signature stays').toBe(before.split('.')[2]);
	await openStaff();
	await expect(page.getByRole('button', { name: /^flag\{check-the/ })).toBeVisible();
});

test('progress is kept only for those who ask, and can be erased', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto(lab);
	const remember = page.getByLabel('Remember my progress on this device');
	const first = page.getByRole('button', { name: /^1: Left in the source/ });
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.getByRole('group', { name: 'Made-up browser' }).getByText('Source code').click();
	await page.getByRole('button', { name: /^flag\{the-source/ }).click();
	await expect(first).toHaveAccessibleName(/Found, not repaired yet$/);
	await expectAccessible(page);
	const kept = () => page.evaluate(() => localStorage.getItem('tiffin:practice-lab'));
	expect(await kept()).toBeNull();

	// It lasts as long as the tab, and longer once somebody wants that.
	await page.reload();
	await page.getByText('Remember my progress on this device').click();
	await expect(remember).toBeChecked();
	expect(await kept()).toBe('{"found":["source"],"fixed":[]}');
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(first).toHaveAccessibleName(/Found, not repaired yet$/);

	await page.goto('privacy');
	const row = page.getByRole('listitem').filter({ hasText: 'Web security practice lab' });
	await expect(row).toContainText('1 saved');
	await row.getByRole('button', { name: 'Clear' }).click();
	await row.getByRole('button', { name: 'Delete for good' }).click();
	await expect(row).toContainText('0 saved');
	expect(await kept()).toBeNull();
});
