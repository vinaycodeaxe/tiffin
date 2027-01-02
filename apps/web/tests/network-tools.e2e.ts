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

test.describe('EVTX viewer', () => {
	test('the sample: what’s worth a look, the events behind it and a table for Excel', async ({
		page
	}) => {
		await page.goto('tools/evtx-viewer');
		await layout(page);
		await button(page, 'Try a sample').click();
		const look = page.getByRole('region', { name: 'Worth a look' });
		await expect(look).toContainText(
			'backup signed in from 192.168.10.66 after 53 failed sign-ins'
		);
		await expect(look).toContainText('office-support → Administrators · by backup');
		await expect(page.getByRole('region', { name: /^Who signed in/ })).toContainText(
			'administrator ← 192.168.10.66'
		);
		await layout(page);
		const clipboard = await captureClipboard(page);
		await button(page, 'Copy summary').click();
		expect(await clipboard()).toContain('- Logs cleared: 1\n  System · by backup');

		await look.getByRole('button', { name: 'Log entries: New services: 1' }).click();
		await expect(page.getByText('Log entries: 1 of 95')).toBeVisible();
		await page.getByRole('button', { name: /^Log entry 4697/ }).click();
		const event = page.getByRole('region', { name: /^Log entry 4697/ });
		await expect(event).toContainText('C:\\ProgramData\\PrintHelper\\helper.exe');
		await expect(event).toContainText('S-1-5-21-1004336348-1177238915-682003330-1003');
		await layout(page);
		// Everything else that this account did.
		await event.getByRole('button', { name: 'backup', exact: true }).click();
		await expect(page.getByText('Log entries: 39 of 95')).toBeVisible();
		await button(page, 'Clear').click();

		await page.getByLabel('Event ID').fill('4625');
		await page.getByRole('combobox', { name: 'Severity', exact: true }).selectOption('Failure');
		await page.getByRole('searchbox', { name: 'Search' }).fill('192.168.10.23');
		await button(page, 'Apply filter').click();
		await expect(page.getByText('Log entries: 2 of 95')).toBeVisible();
		const csv = await save(page, 'Save as CSV');
		expect(csv.name).toBe('event-logs-filtered.csv');
		expect(csv.bytes.toString()).toContain('2026-11-16 08:02:04.000,Audit failure,4625,');
		const book = await save(page, 'Save for Excel');
		expect(book.name).toBe('event-logs-filtered.xlsx');
		expect(book.bytes.subarray(0, 2).toString()).toBe('PK');

		await nothingStored(page, /office-support|192\.168\.10/);
		await button(page, 'Close').click();
		await expect(button(page, 'Try a sample')).toBeVisible();
	});

	test('logs from Windows join one timeline, and a file that isn’t one is named', async ({
		page
	}) => {
		await page.goto('tools/evtx-viewer');
		await choose(page, 'new-user.evtx', fixture('event-logs/new-user-security.evtx'));
		const files = page.locator('#evtx-files');
		await expect(files).toHaveText('new-user.evtx');
		await expect(page.getByRole('region', { name: 'Worth a look' })).toContainText('IEUser');
		await choose(page, 'forwarded.evtx', fixture('event-logs/forwarded-events.evtx'));
		await expect(files).toHaveText('new-user.evtx, forwarded.evtx');
		await choose(page, 'notes.evtx', Buffer.from('These are just some notes.'));
		await expect(page.getByText('“notes.evtx” isn’t a Windows event log (.evtx).')).toBeVisible();
		await expect(files).toHaveText('new-user.evtx, forwarded.evtx');
	});
});

test.describe('Server log analyser', () => {
	test('the sample: what the server gave away, the lines behind it and a list to block', async ({
		page
	}) => {
		await page.goto('tools/server-log-analyser');
		await layout(page);
		await button(page, 'Try a sample').click();
		const look = page.getByRole('region', { name: 'Worth a look' });
		await expect(look).toContainText('Attempts answered with success: 1');
		await expect(look).toContainText('GET /backup.zip → 200');
		await expect(look).toContainText('backup signed in from 203.0.113.50 after 41 failed sign-ins');
		await expect(page.getByRole('region', { name: /^Names that were tried/ })).toContainText(
			'root'
		);
		await layout(page);

		await button(page, 'Lines: Attempts answered with success: 1').click();
		await expect(page.getByText('Lines: 1', { exact: true })).toBeVisible();
		await expect(page.getByRole('list').filter({ hasText: 'backup.zip' })).toContainText(
			'"GET /backup.zip HTTP/1.1" 200 48213077'
		);
		await page.getByRole('searchbox', { name: 'Search' }).fill('"post /sign-in"');
		await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('Errors');
		await button(page, 'Apply filter').click();
		await expect(page.getByText('Lines: 48', { exact: true })).toBeVisible();
		await layout(page);
		const lines = await save(page, 'Save these lines');
		expect(lines.name).toBe('server-logs-lines.txt');
		expect(lines.bytes.toString().trim().split('\n')).toHaveLength(48);

		await view(page, 'Block list').click();
		const list = page.getByRole('textbox', { name: 'Addresses to block' });
		await expect(list).toHaveValue('203.0.113.99\n');
		await page
			.getByRole('combobox', { name: 'Reason to block', exact: true })
			.selectOption('Failed sign-ins');
		await view(page, 'Nginx').click();
		await expect(list).toHaveValue(/^deny 198\.51\.100\.21\d;\n/);
		// Somebody signed in from here, which may have been the owner.
		await expect(list).not.toHaveValue(/203\.0\.113\.50/);
		await layout(page);
		await nothingStored(page, /203\.0\.113|backup\.zip/);
		await button(page, 'Close').click();
		await expect(button(page, 'Try a sample')).toBeVisible();
	});

	test('packed and joined logs are counted together, and a letter is no log', async ({ page }) => {
		const line = (address: string) =>
			`${address} - - [02/Jan/2026:12:00:01 +0100] "GET / HTTP/1.1" 200 5 "-" "-"\n`;
		await page.goto('tools/server-log-analyser');
		const joined = Buffer.concat([
			gzipSync(line('198.51.100.7').repeat(3)),
			gzipSync(line('198.51.100.8').repeat(4))
		]);
		await choose(page, 'access.log.2.gz', joined);
		const files = page.getByRole('region', { name: 'access.log.2.gz' });
		await expect(files).toContainText('Apache / Nginx');
		await expect(page.getByRole('region', { name: /^Visitors/ })).toContainText('198.51.100.8');
		await choose(page, 'letter.txt', Buffer.from('Dear Anna,\nhow are you?\n'));
		await expect(page.getByText('“letter.txt” isn’t a log that this page knows.')).toBeVisible();
	});
});
