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

		await button(page, 'Log lines: Attempts answered with success: 1').click();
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

test.describe('Nmap XML viewer', () => {
	test('the sample: what’s worth a look, a host, what changed and a report', async ({ page }) => {
		await page.goto('tools/nmap-xml-viewer');
		await layout(page);
		await button(page, 'Try a sample').click();
		const look = page.getByRole('region', { name: 'Worth a look' });
		await expect(look).toContainText('Open without a password: 1');
		await expect(look).toContainText('192.168.10.10:443/tcp · files.example · 2025-03-01');
		await expect(page.getByRole('region', { name: 'Changes' })).toContainText('New host: 1');
		await layout(page);

		await button(page, 'Host: Open without a password: 1').click();
		const host = page.getByRole('region', { name: '192.168.10.10' });
		await expect(host).toContainText('OpenSSH 9.9p1');
		await host.getByText('ftp-anon').click();
		await expect(host.getByText(/Anonymous FTP login allowed/)).toBeVisible();
		await layout(page);

		await view(page, 'Network services').click();
		await page.getByRole('button', { name: /^ssh · OpenSSH 9\.9p1/ }).click();
		await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(
			/^ssh OpenSSH 9\.9p1/
		);
		await expect(page.getByRole('region', { name: /^Hosts 1$/ })).toBeVisible();

		await view(page, 'Compare').click();
		const changes = page.getByRole('region', { name: /^Changes/ });
		await expect(changes).toContainText('mysql · MySQL 8.0.40');
		await expect(changes).toContainText('telnet · BusyBox telnetd → closed');
		await layout(page);

		await view(page, 'Scan report').click();
		await page.getByLabel('Title').fill('Office <b>network</b>');
		await layout(page);
		const report = await save(page, 'Save as a page to print');
		expect(report.name).toBe('office-november-report.html');
		expect(report.bytes.toString()).toContain('<h1>Office &lt;b&gt;network&lt;/b&gt;</h1>');
		const notes = await save(page, 'Save as Markdown');
		expect(notes.bytes.toString()).toContain('| 3306/tcp | open | mysql | MySQL 8.0.40 |');
		const table = await save(page, 'Save as CSV');
		expect(table.name).toBe('office-november.csv');
		expect(table.bytes.toString().split('\r\n')[0]).toMatch(/^Address,Names,MAC/);
		await nothingStored(page, /192\.168\.10|files\.example/);
		// The report is a page of its own that needs nothing else.
		const paper = await page.context().newPage();
		await paper.setContent(report.bytes.toString());
		await expect(paper.getByRole('heading', { name: '192.168.10.66' })).toBeVisible();
		await expect(paper.locator('script')).toHaveCount(0);
	});

	test('two real scans at once show the later one, and help for a scan that isn’t XML', async ({
		page
	}) => {
		await page.goto('tools/nmap-xml-viewer');
		const scan = fixture('scans/dionaea_scan.xml');
		const before = scan
			.toString()
			.replace(/<port protocol="tcp" portid="23">.*?<\/port>/s, '')
			.replace('start="1606064907"', 'start="1600000000"');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				{ name: 'before.xml.gz', mimeType: 'application/gzip', buffer: gzipSync(before) },
				{ name: 'now.xml', mimeType: 'text/xml', buffer: scan }
			]);
		await expect(page.getByRole('region', { name: /^Changes 1$/ })).toContainText(
			'172.28.1.3:23/tcp'
		);
		await expect(page.getByRole('region', { name: 'now.xml' })).toBeVisible();
		await view(page, 'Overview').click();
		await expect(page.getByRole('region', { name: 'Worth a look' })).toContainText(
			'172.28.1.3:23/tcp · telnet'
		);
		await view(page, 'Scan report').click();
		const table = await save(page, 'Save as CSV');
		expect(table.name).toBe('now.csv');
		expect(table.bytes.toString()).toMatch(/,23,tcp,open,telnet,/);
		await button(page, 'Close').click();
		await choose(
			page,
			'scan.nmap',
			Buffer.from('# Nmap 7.98 scan initiated as: nmap -oN scan.nmap x')
		);
		await expect(page.getByRole('alert')).toContainText('-oX scan.xml');
	});
});

test('once used, each of them does the rest of its work offline too', async ({
	page,
	context,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
	let last = 0;
	context.on('request', () => (last = Date.now()));
	/** The rest of a tool's code has come, too. */
	const loaded = () =>
		expect.poll(() => Date.now() - last, { intervals: [500] }).toBeGreaterThan(1500);
	await page.goto('tools/pcap-viewer');
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	for (const slug of ['pcap-viewer', 'evtx-viewer', 'server-log-analyser', 'nmap-xml-viewer']) {
		await page.goto(`tools/${slug}`);
		await button(page, 'Try a sample').click();
		await expect(page.getByRole('region', { name: 'Worth a look' })).toBeVisible();
		await loaded();
	}
	// Only what the service worker saved is left, not the browser's own cache.
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await cdp.detach();
	await context.setOffline(true);

	// Browsers unpack only the first part of a joined file, so these need our own code for it.
	const joined = (bytes: Buffer) =>
		Buffer.concat([bytes.subarray(0, 100), bytes.subarray(100)].map((part) => gzipSync(part)));
	await page.goto('tools/pcap-viewer');
	await choose(page, 'web.pcap.gz', joined(fixture('captures/ipv4_tcp_http_xml.pcap')));
	await view(page, 'Data packets').click();
	expect((await save(page, 'Save as CSV')).bytes.toString()).toContain('HTTP');
	await page.goto('tools/evtx-viewer');
	await choose(page, 'new-user.evtx', fixture('event-logs/new-user-security.evtx'));
	await view(page, 'Log entries').click();
	expect((await save(page, 'Save for Excel')).bytes.subarray(0, 2).toString()).toBe('PK');
	await page.goto('tools/server-log-analyser');
	const line = '198.51.100.9 - - [16/Nov/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 5 "-" "x"\n';
	await choose(page, 'access.log.gz', joined(Buffer.from(line.repeat(3))));
	await expect(page.getByRole('region', { name: /^Web pages/ })).toContainText('× 3');
	await page.goto('tools/nmap-xml-viewer');
	await choose(page, 'scan.xml.gz', joined(fixture('scans/dionaea_scan.xml')));
	await view(page, 'Scan report').click();
	expect((await save(page, 'Save for Excel')).bytes.subarray(0, 2).toString()).toBe('PK');
	await context.setOffline(false);
});
