import type { Page } from '@playwright/test';
import { downloaded, expect, readZip, test } from './fixtures';
import { expectAccessible } from './formats';
import { narrow } from './publishing';

const DOC = `# Trip plan

Leave **early** on Friday.

| City | Days |
| --- | --- |
| Delhi | 2 |

![route map](https://example.org/map.png)
`;

/** The preview region; on phones it is behind the Preview switch. */
async function preview(page: Page) {
	const region = page.getByRole('region', { name: 'Preview' });
	if (!(await region.isVisible())) await page.getByRole('radio', { name: 'Preview' }).click();
	return region;
}

async function save(page: Page, name: string) {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name, exact: true }).click()
	]);
	return { name: download.suggestedFilename(), data: await downloaded(download) };
}

test.describe('Markdown editor', () => {
	test(
		'navigates duplicate headings and lists only preview links without following them',
		{ tag: '@base' },
		async ({ page, isMobile }) => {
			await narrow({ page, isMobile });
			const requests: string[] = [];
			page.on('request', (req) => {
				if (/quiet-route|notes\.example/.test(req.url())) requests.push(req.url());
			});
			await page.goto('tools/markdown-editor');
			const editor = page.getByLabel(/^Markdown/);
			const source = `River **walk**
==========

[First][guide] and [nearby](quiet-route).

## Map

\`\`\`
# Not a heading
[not a link](quiet-route)
\`\`\`

## Map

![bridge](https://notes.example/bridge.png)

[guide]: https://notes.example/walk?a=1&b=2`;
			await editor.fill(source);
			await page.getByText('Outline & links', { exact: true }).click();
			const outline = page.getByRole('navigation', { name: 'Document outline' });
			const links = page.getByRole('region', { name: 'Document links' });
			await expect(outline.getByRole('button')).toHaveText([
				/H1\s*River walk/,
				/H2\s*Map/,
				/H2\s*Map/
			]);
			await expect(links.locator('code')).toHaveText([
				'https://notes.example/walk?a=1&b=2',
				'quiet-route'
			]);
			await expect(links.getByRole('link')).toHaveCount(0);
			await outline.getByRole('button').last().press('Enter');
			const region = page.getByRole('region', { name: 'Preview' });
			await expect(region.getByRole('heading', { name: 'Map' }).last()).toBeFocused();
			expect(new URL(page.url()).hash).toBe('');
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
			).toBeLessThanOrEqual(1);
			await expectAccessible(page);
			expect((await save(page, 'Markdown')).data.toString()).toBe(source);
			if (!(await editor.isVisible())) await page.getByRole('radio', { name: 'Write' }).click();
			await editor.fill('# Final draft');
			await expect(outline.getByRole('button')).toHaveText(['H1 Final draft']);
			await expect(links).toContainText('No links');
			await page.getByRole('button', { name: 'Clear', exact: true }).click();
			await expect(outline).toContainText('No headings');
			expect(requests).toEqual([]);
		}
	);

	test('previews as you type and saves Markdown, HTML and Word', async ({ page }) => {
		await page.goto('tools/markdown-editor');
		await page.getByLabel(/^Markdown/).fill(DOC);
		const shown = await preview(page);
		// One h1 per page: the document's headings show a level down.
		await expect(shown.getByRole('heading', { level: 2, name: 'Trip plan' })).toBeVisible();
		await expect(shown.locator('strong')).toHaveText('early');
		await expect(shown.getByRole('cell', { name: 'Delhi' })).toBeVisible();
		// A picture from another site is not loaded (the guard fails the test on any such request).
		await expect(shown.locator('img')).toHaveAttribute('alt', 'route map');
		expect(await shown.locator('img').getAttribute('src')).toBeNull();

		const md = await save(page, 'Markdown');
		expect(md.name).toBe('document.md');
		expect(md.data.toString()).toBe(DOC);

		const html = await save(page, 'HTML');
		expect(html.name).toBe('document.html');
		const page_ = html.data.toString();
		expect(page_).toContain('<title>Trip plan</title>');
		expect(page_).toContain('<h1>Trip plan</h1>');
		// Saved pages keep the picture's address; only Tiffin's own preview leaves it out.
		expect(page_).toContain('src="https://example.org/map.png"');

		const word = await save(page, 'Word document');
		expect(word.name).toBe('document.docx');
		const xml = readZip(word.data)['word/document.xml']!.toString();
		expect(xml).toContain('Heading1');
		expect(xml).toContain('Trip plan');
		expect(xml).toMatch(/<w:tbl>[\s\S]*Delhi/);
	});

	test('turns pasted web pages and opened HTML files into Markdown', async ({ page }) => {
		await page.goto('tools/markdown-editor');
		const editor = page.getByLabel(/^Markdown/);
		await editor.fill('');
		await editor.evaluate((el) => {
			const data = new DataTransfer();
			data.setData(
				'text/html',
				'<h2>Menu</h2><p>Hot <b>tea</b> and <a href="https://example.org">more</a></p>'
			);
			data.setData('text/plain', 'Menu Hot tea and more');
			el.dispatchEvent(
				new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
			);
		});
		await expect(editor).toHaveValue('## Menu\n\nHot **tea** and [more](https://example.org)');

		await page.locator('.md-studio input[type=file]').setInputFiles({
			name: 'page.html',
			mimeType: 'text/html',
			buffer: Buffer.from('<h1>Title</h1><ul><li>One</li></ul><script>alert(1)</script>')
		});
		await expect(editor).toHaveValue('# Title\n\n-   One\n');
		await expect(page.getByText('page.md')).toBeVisible();
	});

	test('prints only the document', async ({ page }) => {
		await page.goto('tools/markdown-editor');
		await page.evaluate(() => {
			(window as unknown as { printed: number }).printed = 0;
			window.print = () => void (window as unknown as { printed: number }).printed++;
		});
		await page.getByLabel(/^Markdown/).fill('# Invoice 42\n\nThank you!');
		await expect(page.locator('article.md-doc .md-h1')).toHaveText('Invoice 42');
		await page.getByRole('button', { name: 'Print or PDF' }).click();
		expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);

		await page.emulateMedia({ media: 'print' });
		await expect(page.locator('#md-print .md-h1')).toHaveText('Invoice 42');
		await expect(page.locator('#md-print')).toBeVisible();
		await expect(page.getByLabel(/^Markdown/)).toBeHidden();
		await page.emulateMedia({ media: 'screen' });
		await page.evaluate(() => dispatchEvent(new Event('afterprint')));
		await expect(page.locator('#md-print')).toHaveCount(0);
	});
});
