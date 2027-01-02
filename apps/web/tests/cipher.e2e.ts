import type { Page } from '@playwright/test';
import { captureClipboard, expect, overflow, test } from './fixtures';
import { expectAccessible } from './formats';

const decoder = 'tools/cipher-decoder';
const secret = (page: Page) => page.getByLabel('Encoded or secret text');
const reading = (page: Page) => page.locator('.reading');
const named = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });

test('reads a typed text at once, and lets you change what it found', async ({ page }) => {
	await page.goto(decoder);
	await secret(page).pressSequentially('Wkh whd lv uhdgb');
	await expect(named(page, 'Caesar cipher 3')).toBeVisible();
	await expect(reading(page)).toHaveText('The tea is ready');
	await expect(page.getByText('Very likely')).toBeVisible();
	await expect(page.getByText('With this key, the text reads like English.')).toBeVisible();

	// Another key by hand, and back.
	const places = page.getByLabel('Places to shift');
	await places.press('ControlOrMeta+a');
	await places.pressSequentially('4');
	await expect(reading(page)).toHaveText('Sgd sdz hr qdzcx');
	await page.getByRole('button', { name: 'Back to what was found' }).click();
	await expect(reading(page)).toHaveText('The tea is ready');

	await page.getByText('All 25 moves of the alphabet').click();
	await page.getByRole('button', { name: /^2\s*Uif/ }).click();
	await expect(reading(page)).toHaveText('Uif ufb jt sfbez');
	// A new text starts anew.
	await secret(page).fill('.... .. / - .... . .-. .');
	await expect(named(page, 'Morse code')).toBeVisible();
	await expect(reading(page)).toHaveText('HI THERE');

	// What nobody hid, and what these ciphers don't change.
	await secret(page).fill('https://tiffin.tools/tools/compress-pdf');
	await expect(named(page, 'Not hidden')).toBeVisible();
	await secret(page).fill('कल शाम को हम सब मिलकर चाय पीएंगे');
	await expect(named(page, 'These letters aren’t A to Z')).toBeVisible();
	await expect(reading(page)).toBeHidden();
	await expectAccessible(page);
});

test('takes layers off, and steps can be added and removed', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto(decoder);
	const sample = page.getByRole('button', { name: 'Try a sample' });
	await sample.click();
	await expect(reading(page)).toHaveText('The kettle sings when the guests are near.');
	await sample.click();
	await expect(named(page, 'Base64 → ROT13')).toBeVisible();
	// A setting that only matters for making a puzzle stays away.
	await expect(page.getByLabel('For web addresses, with - and _')).toBeHidden();
	await expect(reading(page)).toHaveText('Look under the third cup from the left.');
	expect(await overflow(page)).toBeLessThanOrEqual(0);
	await expectAccessible(page);

	await page.getByRole('button', { name: 'Remove step: ROT13' }).click();
	await expect(reading(page)).toHaveText('Ybbx haqre gur guveq phc sebz gur yrsg.');
	await page.getByRole('button', { name: 'Add a step' }).click();
	await expect(reading(page)).toHaveText('Look under the third cup from the left.');
	await page.getByLabel('Step 2 of 2').selectOption('hex');
	await expect(
		page.getByText('This step can’t use the text or the key that it gets.')
	).toBeVisible();
	await page.getByRole('button', { name: 'Clear' }).click();
	await expect(secret(page)).toHaveValue('');
	await expect(page.getByText('Paste a text. You’ll see what it probably is')).toBeVisible();
});

test('finds the key of a cryptogram, and letters can be corrected', async ({ page }) => {
	test.setTimeout(120_000);
	await page.goto(decoder);
	for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Try a sample' }).click();
	await expect(named(page, 'Simple substitution')).toBeVisible({ timeout: 90_000 });
	await expect(reading(page)).toHaveText(/^Every evening the baker counts the stars/);
	const key = page.getByRole('group', { name: 'Cipher key' });
	await expect(key.getByLabel('T', { exact: true })).toHaveValue('E');
	// Two letters never mean the same, so they swap.
	await key.getByLabel('T', { exact: true }).press('o');
	await expect(reading(page)).toHaveText(/^Ovory ovoning tho bakor ceunts/);
	await expect(key.getByLabel('G', { exact: true })).toHaveValue('E');

	// Random letters keep the search busy, until somebody stops it.
	await secret(page).fill('QXZJ KVWP GFHX MBNY LKJD QWXZ PVBG TRMK XQJZ WVKP HGFD NMBZ XCVQ LPKJ');
	await expect(page.getByText('Very likely')).toBeHidden();
	await page.getByRole('button', { name: 'Stop' }).click();
	await expect(page.getByText('Trying more ciphers')).toBeHidden();
	await expect(named(page, 'Nothing readable found')).toBeVisible();
});

test('makes a puzzle that it can read again', async ({ page }) => {
	await page.goto(decoder);
	await page.getByText('Encode', { exact: true }).click();
	await page.getByLabel('Your message').pressSequentially('Meet me under the old clock at 9!');
	await expect(reading(page)).toHaveText('Phhw ph xqghu wkh rog forfn dw 9!');
	// A number can be emptied and typed anew, and is corrected only afterwards.
	await page.getByLabel('Step 1 of 1').selectOption('rails');
	const lines = page.getByLabel('Lines');
	await lines.press('End');
	await lines.press('Backspace');
	await lines.pressSequentially('12');
	await expect(lines).toHaveValue('12');
	await lines.press('End');
	await lines.press('Backspace');
	await lines.press('Backspace');
	await lines.pressSequentially('99');
	await lines.blur();
	await expect(lines).toHaveValue('60');
	await page.getByLabel('Step 1 of 1').selectOption('taps');
	await expect(page.getByText('Left out, because this code has no sign for it: 9 !')).toBeVisible();
	await page.getByLabel('Step 1 of 1').selectOption('vigenere');
	const key = page.getByLabel('Cipher key');
	await key.press('ControlOrMeta+a');
	await key.pressSequentially('Cup');
	await expect(reading(page)).toHaveText('Oytv gt whsgl ijy dnx rnirm ui 9!');
	const copied = await captureClipboard(page);
	await page.getByRole('button', { name: 'Copy' }).click();
	expect(await copied()).toBe('Oytv gt whsgl ijy dnx rnirm ui 9!');
	await page.getByRole('button', { name: 'Decode', exact: true }).click();
	await expect(named(page, 'Vigenère cipher CUP')).toBeVisible({ timeout: 30_000 });
	await expect(reading(page)).toHaveText('Meet me under the old clock at 9!');
	await expectAccessible(page);
});
