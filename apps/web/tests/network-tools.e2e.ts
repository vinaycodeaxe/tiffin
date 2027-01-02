import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const view = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const save = async (page: Page, name: string) => {
	const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: download.suggestedFilename(), bytes: await downloaded(download) };
};
const choose = (page: Page, name: string, buffer: Buffer) =>
	page
		.locator('input[type=file]')
		.first()
		.setInputFiles({ name, mimeType: 'application/octet-stream', buffer });

/** Files from other programs. Where they're from is written beside them. */
const fixture = (path: string) =>
	readFileSync(new URL(`../../../packages/tools/test/fixtures/${path}`, import.meta.url));

test.beforeEach(narrow);

test.describe('PCAP viewer', () => {
	test('the sample: what’s worth a look, a conversation, filtered packets and a copy to share', async ({
		page
	}) => {
		await page.goto('tools/pcap-viewer');
		await layout(page);
		await button(page, 'Try a sample').click();
		const look = page.getByRole('region', { name: 'Worth a look' });
		await expect(look).toContainText('Passwords sent without encryption: 2');
		await expect(look).toContainText('More than one device says it’s 192.168.10.1');
		await expect(look).toContainText('192.168.10.66 tried 38 ports of files.example');
		await expect(page.locator('main')).not.toContainText('only-sample');
		await expect(page.getByRole('region', { name: /^Names asked for/ })).toContainText(
			'www.example.com'
		);
		await layout(page);
		const clipboard = await captureClipboard(page);
		await button(page, 'Copy summary').click();
		expect(await clipboard()).toContain('Passwords sent without encryption: 2');

		await view(page, 'Network conversations').click();
		await page.getByRole('searchbox', { name: 'Search' }).fill('files.example:80');
		await page.getByRole('button', { name: /annas-laptop → files\.example:80$/ }).click();
		const talk = page.getByRole('region', { name: /annas-laptop .*:80$/ });
		await expect(talk).toContainText('GET /logo.png HTTP/1.1');
		await expect(talk).toContainText('HTTP/1.1 404 Not Found');
		await layout(page);

		await view(page, 'Data packets').click();
		await expect(page.getByText('Data packets: 366', { exact: true })).toBeVisible();
		const filter = page.getByRole('searchbox', { name: 'Filter' });
		await filter.fill('ip.addr == 192.168.10.23 and http.request.method == "GET"');
		await filter.press('Enter');
		await expect(page.getByText('Data packets: 3 of 366')).toBeVisible();
		await button(page, 'Data packet 54').click();
		const tree = page.getByRole('tree', { name: 'Content' });
		await tree.getByRole('treeitem', { name: /^Hypertext Transfer Protocol/ }).click();
		await expect(tree).toContainText('/logo.png');
		await layout(page);

		const table = await save(page, 'Save as CSV');
		expect(table.name).toBe('sample-office-filtered.csv');
		expect(table.bytes.toString().trim().split('\r\n')).toHaveLength(4);
		const smaller = await save(page, 'Save as PCAP');
		expect(smaller.name).toBe('sample-office-filtered.pcap');
		expect(smaller.bytes.includes('GET /logo.png')).toBe(true);
		const shared = await save(page, 'Save a copy to share');
		expect(shared.bytes.includes('GET ')).toBe(false);
		expect(shared.bytes.includes(Buffer.from([192, 168, 10, 23]))).toBe(false);

		await filter.fill('tcp.port == 443 and (');
		await filter.press('Enter');
		await expect(page.getByRole('alert')).toContainText('doesn’t work');
		await nothingStored(page, /sample-office|annas-laptop|only-sample/i);
		await button(page, 'Close').click();
		await expect(button(page, 'Try a sample')).toBeVisible();
	});

	test('a packed recording from tcpdump, and the page that was sent in it', async ({ page }) => {
		await page.goto('tools/pcap-viewer');
		await choose(page, 'web.pcap.gz', gzipSync(fixture('captures/ipv4_tcp_http_xml.pcap')));
		const web = page.getByRole('region', { name: /^Web requests without encryption/ });
		await expect(web).toContainText('text/xml');
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			web.getByRole('button', { name: /^Save/ }).first().click()
		]);
		// The same bytes as Wireshark exports.
		expect((await downloaded(download)).byteLength).toBe(351);

		await choose(page, 'notes.pcap', Buffer.from('These are just some notes.'));
		await expect(page.getByRole('alert')).toContainText('isn’t a .pcap or .pcapng file');
	});
});
