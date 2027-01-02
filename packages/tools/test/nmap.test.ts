import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { compare } from '../src/security/nmap/compare';
import { findingsOf } from '../src/security/nmap/findings';
import { Scans } from '../src/security/nmap/open';
import { markdown, page, portTable, workbook, type ReportWords } from '../src/security/nmap/report';
import { sampleScans } from '../src/security/nmap/sample';
import { byAddress, readScan, software } from '../src/security/nmap/scan';
import { readXml, type Attributes } from '../src/security/nmap/xml';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/scans/${name}`, import.meta.url));
const scan = (text: string | Uint8Array, name = 'scan.xml') => readScan(new Blob([text as BlobPart]), name);
const wrap = (hosts: string, head = '') => `<nmaprun scanner="nmap" args="nmap x" start="1700000000" version="7.98">${head}${hosts}<runstats><finished time="1700000100" exit="success"/><hosts up="1" down="0" total="1"/></runstats></nmaprun>`;
const host = (address: string, ports: string, more = '') => `<host><status state="up"/><address addr="${address}" addrtype="ipv4"/>${more}<ports>${ports}</ports></host>`;
const port = (number: number, service = '', state = 'open', inside = '') => `<port protocol="tcp" portid="${number}"><state state="${state}"/>${service && `<service ${service} method="probed"/>`}${inside}</port>`;
const sample = async () => {
	const [now, before] = sampleScans();
	const scans = await Scans.open(now!.blob, now!.name);
	return { scans, changes: await scans.add(before!.blob, before!.name, 'address') };
};

it('reads a real scan with versions, systems and scripts', async () => {
	const result = await scan(fixture('dionaea_scan.xml'));
	expect(result).toMatchObject({ program: 'nmap', version: '7.91', complete: true, up: 1, total: 1, looked: [{ protocol: 'tcp', type: 'syn', ports: '1-65535' }] });
	expect(result.command).toBe('nmap -sV -O -p 1-65535 --script default,safe --traceroute -oX /tmp/a.xml dionaea');
	const [one] = result.hosts;
	expect(one).toMatchObject({ address: '172.28.1.3', mac: '02:42:AC:1C:01:03', names: ['dionaea', 'dionaea.libnmap-testing_testing_net'] });
	expect(one!.ports).toHaveLength(16);
	const ftp = one!.ports.find(({ number }) => number === 21)!;
	expect(ftp).toMatchObject({ state: 'open', service: 'ftp' });
	expect(ftp.scripts.find(({ id }) => id === 'ftp-anon')!.output).toMatch(/^Anonymous FTP login allowed/);
	expect(findingsOf(result).map(({ kind, count }) => [kind, count])).toEqual([['weak', 2], ['open', 1], ['readable', 2], ['inside', 4], ['smb', 2]]);
});

it('reads a scan of a whole network by an old Nmap', async () => {
	const scans = await Scans.open(new Blob([fixture('full_sudo5.xml')]), 'home.xml');
	expect(scans.scan.hosts).toHaveLength(256);
	expect(scans.overview).toMatchObject({ version: '5.21', open: 11, up: 4, counts: { hosts: 4 } });
	// Old versions name only the family of a system when they aren't sure.
	expect(scans.scan.hosts.filter(({ os }) => os.length).map(({ os }) => os[0]!.name)).toEqual(['Chumby Internet radio', 'Linux 2.6.X', 'Microsoft Windows Vista SP0 or SP1, Server 2008 SP1, or Windows 7']);
});

it('puts hosts together that are named more than once, as masscan does', async () => {
	const one = (number: number) => `<host endtime="1700000000"><address addr="10.0.0.9" addrtype="ipv4"/><ports><port protocol="tcp" portid="${number}"><state state="open" reason="syn-ack"/></port></ports></host>`;
	const banner = '<host endtime="1700000001"><address addr="10.0.0.9" addrtype="ipv4"/><ports><port protocol="tcp" portid="80"><state state="open"/><service name="http" banner="nginx"/></port></ports></host>';
	const result = await scan(`<?xml version="1.0"?>\n<!-- masscan v1.0 scan -->\n<nmaprun scanner="masscan" start="1700000000" version="1.0-BETA" xmloutputversion="1.03">${one(443)}${one(80)}${banner}</nmaprun>`);
	expect(result.program).toBe('masscan');
	expect(result.hosts).toHaveLength(1);
	expect(result.hosts[0]!.ports.map((p) => [p.number, p.service, software(p)])).toEqual([[80, 'http', '(nginx)'], [443, '', '']]);
});

it('reads stopped and packed scans, and says what’s wrong with others', async () => {
	const text = wrap(host('10.0.0.1', port(22, 'name="ssh"')) + host('10.0.0.2', port(80, 'name="http"')));
	const stopped = await scan(text.slice(0, text.indexOf('portid="80"') + 30));
	expect([stopped.complete, stopped.hosts.map(({ address }) => address)]).toEqual([false, ['10.0.0.1', '10.0.0.2']]);
	expect((await scan(gzipSync(text))).hosts).toHaveLength(2);
	await expect(scan('# Nmap 7.98 scan initiated Mon as: nmap -oN a.nmap x\n', 'a.nmap')).rejects.toMatchObject({ hint: expect.stringContaining('-oX') });
	await expect(scan('<html><body>x</body></html>')).rejects.toThrow('isn’t a scan by Nmap');
	await expect(scan('')).rejects.toThrow('isn’t a scan by Nmap');
});

it('sees what’s worth a look, and leaves normal things alone', async () => {
	const script = (id: string, output: string) => `<script id="${id}" output="${output.replaceAll('"', '&quot;').replaceAll('\n', '&#xa;')}"/>`;
	const kinds = async (ports: string, more = '') => findingsOf(await scan(wrap(host('10.0.0.1', ports) + more))).map(({ kind, list }) => `${kind}: ${list.map(({ port: p, what }) => `${p} ${what}`).join(', ')}`);
	expect(await kinds(port(22, 'name="ssh" product="OpenSSH"') + port(443, 'name="http" tunnel="ssl"') + port(993, 'name="imap" tunnel="ssl"') + port(3306, 'name="mysql"', 'closed'))).toEqual([]);
	expect(await kinds(port(6379) + port(23, 'name="telnet"'))).toEqual(['readable: 23/tcp telnet', 'inside: 6379/tcp redis']);
	// Two years of a certificate, seen from the day of the scan: 14 November 2023.
	const cert = (until: string) => port(443, 'name="http" tunnel="ssl"', 'open', script('ssl-cert', `Subject: commonName=a.example/organizationName=A\nNot valid after:  ${until}T10:00:00`));
	expect(await kinds(cert('2023-12-01'))).toEqual(['certificate: 443/tcp a.example · 2023-12-01']);
	expect(await kinds(cert('2024-11-01'))).toEqual([]);
	expect(await kinds(port(443, 'name="https"', 'open', script('ssl-enum-ciphers', '  TLSv1.1: \n    ciphers: \n  TLSv1.2: \n')))).toEqual(['tls: 443/tcp TLSv1.1']);
	expect(await kinds(port(80, 'name="http"', 'open', script('http-something', '  VULNERABLE:\n  Old thing\n    State: NOT VULNERABLE')))).toEqual([]);
	expect(await kinds(port(6379, 'name="redis"', 'open', script('redis-info', 'ERROR: Script execution failed')))).toEqual(['inside: 6379/tcp redis']);
});

it('compares two scans like ndiff, and shows the later one whichever was opened first', async () => {
	const { scans, changes } = await sample();
	expect(changes).toMatchObject({ older: 'office-october.xml', newer: 'office-november.xml', same: 4, unsure: 0, other: false, counts: { 'host-new': 1, 'port-new': 1, changed: 3, 'port-gone': 1, 'host-gone': 1 } });
	expect(scans.changes.map(({ kind, host: at, port: number, before, after }) => [kind, at, number, before, after])).toEqual([
		['host-new', '192.168.10.66', '', '', '8000/tcp'],
		['port-new', '192.168.10.10', '3306/tcp', '', 'mysql · MySQL 8.0.40'],
		['changed', '192.168.10.10', '22/tcp', 'ssh · OpenSSH 9.6p1 (Ubuntu Linux; protocol 2.0)', 'ssh · OpenSSH 9.9p1 (Ubuntu Linux; protocol 2.0)'],
		['changed', '192.168.10.10', '80/tcp', 'http · nginx 1.24.0', 'http · nginx 1.28.0'],
		['changed', '192.168.10.10', '443/tcp', 'ssl/http · nginx 1.24.0', 'ssl/http · nginx 1.28.0'],
		['port-gone', '192.168.10.1', '23/tcp', 'telnet · BusyBox telnetd', 'closed'],
		['host-gone', '192.168.10.52', '', '445/tcp', '']
	]);
	const [now, before] = sampleScans();
	const other = await Scans.open(before!.blob, before!.name);
	expect(other.overview.name).toBe('office-october.xml');
	expect(await other.add(now!.blob, now!.name, 'address')).toEqual(changes);
	expect(other.changes).toEqual(scans.changes);
	expect(other.overview).toEqual(scans.overview);
	expect(other.lists.hosts.page({ search: 'directory listing', sort: 'address', down: false, from: 0, count: 5 }).rows).toMatchObject([{ address: '192.168.10.66' }]);
	expect(await portTable(other, true).text()).toBe(await portTable(scans, true).text());
	// A third one is compared with what's shown, and a scan that can't be read changes nothing.
	expect(await other.add(before!.blob, 'again.xml', 'address')).toMatchObject({ older: 'again.xml', newer: 'office-november.xml' });
	await expect(other.add(new Blob(['x']), 'x.xml', 'address')).rejects.toThrow('isn’t a scan by Nmap');
	expect([other.overview.name, other.other!.name]).toEqual(['office-november.xml', 'again.xml']);
});

it('doesn’t call a port new that the first scan never looked at', async () => {
	const looked = (services: string) => `<scaninfo type="syn" protocol="tcp" numservices="1" services="${services}"/>`;
	const few = await scan(wrap(host('10.0.0.1', port(22, 'name="ssh"')), looked('1-100')));
	const many = await scan(wrap(host('10.0.0.1', port(22, 'name="ssh"') + port(80, 'name="http"') + port(8080, 'name="http"')), looked('1-100,8000-9000')));
	expect(compare(few, many)).toMatchObject({ unsure: 1, changes: [{ kind: 'port-new', port: '80/tcp' }] });
	expect(compare(many, few)).toMatchObject({ unsure: 1, changes: [{ kind: 'port-gone', port: '80/tcp' }] });
});

it('recognises a device by its MAC address after it got another address', async () => {
	const mac = (value: string) => `<address addr="${value}" addrtype="mac"/>`;
	const a = await scan(wrap(host('10.0.0.1', port(22, 'name="ssh"'), mac('AA:00:00:00:00:01')) + host('10.0.0.2', port(80, 'name="http"'), mac('AA:00:00:00:00:02'))));
	const b = await scan(wrap(host('10.0.0.2', port(22, 'name="ssh"'), mac('AA:00:00:00:00:01')) + host('10.0.0.3', port(80, 'name="http"'), mac('AA:00:00:00:00:02'))));
	expect(compare(a, b, 'mac').changes).toEqual([]);
	expect(compare(a, b).changes.map(({ kind, host: at }) => `${kind} ${at}`)).toEqual(['host-new 10.0.0.3', 'device 10.0.0.2', 'port-new 10.0.0.2', 'port-gone 10.0.0.2', 'host-gone 10.0.0.1']);
});

it('lists hosts in order, services together, and finds both', async () => {
	const { scans } = await sample();
	const hosts = (search: string) => scans.lists.hosts.page({ search, sort: 'address', down: false, from: 0, count: 20 }).rows.map(({ address }) => address);
	expect(hosts('')).toEqual(['192.168.10.1', '192.168.10.10', '192.168.10.23', '192.168.10.40', '192.168.10.66']);
	expect(hosts('ssh openssh 9.9p1')).toEqual(['192.168.10.10']);
	expect(hosts('directory listing')).toEqual(['192.168.10.66']);
	// What's closed isn't found as a service.
	expect(hosts('telnet')).toEqual([]);
	expect(scans.lists.services.page({ search: 'nginx', sort: 'hosts', down: true, from: 0, count: 5 }).rows).toEqual([{ service: 'http', software: 'nginx 1.28.0', ports: ['80/tcp'], hosts: 1, where: ['192.168.10.10'] }, { service: 'ssl/http', software: 'nginx 1.28.0', ports: ['443/tcp'], hosts: 1, where: ['192.168.10.10'] }]);
	expect(['10.0.0.10', 'fe80::1', '10.0.0.9', '9.0.0.1'].sort(byAddress)).toEqual(['9.0.0.1', '10.0.0.9', '10.0.0.10', 'fe80::1']);
});

const words: ReportWords = { lang: 'en', rtl: false, title: 'Scan <x>', facts: [['Command', 'nmap `x` | <y>']], findings: [{ title: 'T', hint: 'H', evidence: ['10.0.0.1 * x'] }], worthALook: 'Worth a look', hosts: 'Hosts', address: 'Address', name: 'Name', system: 'System', port: 'Port', state: 'State', service: 'Service', version: 'Version', changes: 'Changes', change: 'Change', before: 'Before', after: 'After', openPorts: 'Open ports', kinds: { 'host-new': 'New host', 'host-gone': 'Host gone', 'port-new': 'Port opened', 'port-gone': 'Port closed', changed: 'Changed', device: 'Device' }, nothing: 'None', note: 'Note' };
// A name in the DNS or a banner can be written by anybody.
const NASTY = '&lt;img src=x onerror=alert(1)&gt;|[a](javascript:b)`';

it('writes tables for other programs', async () => {
	const { scans } = await sample();
	const csv = (await portTable(scans, true).text()).split('\r\n');
	expect(csv[0]).toBe('Address,Names,MAC,Vendor,System,Port,Protocol,State,Service,Product,Version,Details,CPE,Scripts');
	expect(csv.find((line) => line.includes(',3306,'))).toBe('192.168.10.10,files.example,00:00:5E:00:53:10,,Linux 6.8,3306,tcp,open,mysql,MySQL,8.0.40,,,');
	const XLSX = await import('xlsx');
	const book = XLSX.read(new Uint8Array(await (await workbook(scans)).arrayBuffer()));
	expect(book.SheetNames).toEqual(['Hosts', 'Ports', 'Changes']);
	expect(XLSX.utils.sheet_to_json(book.Sheets.Changes!)[0]).toMatchObject({ Change: 'new host', Address: '192.168.10.66' });
	expect(book.Sheets.Ports!.F2).toMatchObject({ t: 'n', v: 23 });
});

it('writes reports in which nothing from a scan becomes markup', async () => {
	const nasty = await Scans.open(new Blob([wrap(host('10.0.0.1', port(80, `name="http" product="${NASTY}"`, 'open', `<script id="http-title" output="${NASTY}&#xa;\`\`\`&#xa;# x"/>`), `<hostnames><hostname name="${NASTY}"/></hostnames>`))]), 'a.xml');
	const paper = await page(nasty, words, true).text();
	expect(paper).not.toMatch(/<img|<script|<x>|<y>/);
	expect(paper).toContain('&lt;img src=x onerror=alert(1)&gt;');
	expect(paper).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
	const notes = await markdown(nasty, words, true).text();
	expect(notes).toContain('# Scan \\<x\\>');
	expect(notes).toContain('| 80/tcp | open | http | \\<img src=x onerror=alert(1)\\>\\|\\[a\\](javascript:b)\\` |');
	// A fence inside is shorter than the one around it.
	expect(notes).toMatch(/\n````\n<img.*\n```\n# x\n````\n/);
	expect(await markdown(nasty, words, false).text()).not.toContain('http-title');
});

it('writes no links into Markdown, and isn’t confused by names that JavaScript has for itself', async () => {
	const { marked } = await import('marked');
	const scans = await Scans.open(new Blob([wrap(host('10.0.0.1', port(80, 'name="http" product="http://evil.example/login or www.evil.example"', 'open', ['constructor', '__proto__', 'toString'].map((id) => `<script id="${id}" output="x"/>`).join('')), '<hostnames><hostname name="www.evil.example"/></hostnames>'))]), 'a.xml');
	expect(scans.overview.findings).toEqual([]);
	const shown = await marked.parse(await markdown(scans, words, true).text());
	expect(shown).not.toContain('<a ');
	expect(shown).toContain('http://evil.example/login or www.evil.example');
});

it('takes no times that a scan can’t have, and says when it left something out', async () => {
	const odd = wrap(host('10.0.0.1', port(80, 'name="http"'))).replace('start="1700000000"', 'start="99999999999999"').replace('time="1700000100"', 'time="1e999"');
	expect((await Scans.open(new Blob([odd]), 'a.xml')).overview).toMatchObject({ start: 0, end: 0, unseen: false });
	const long = `<script id="a" output="${'x'.repeat(200_001)} VULNERABLE"/>`;
	expect((await Scans.open(new Blob([wrap(host('10.0.0.1', port(80, '', 'open', long)))]), 'a.xml')).overview.unseen).toBe(true);
});

// ── The XML reader ────────────────────────────────────────────────

const events = async (text: string, size = text.length) => {
	const list: string[] = [];
	// Pieces as small as this let every mark be cut in two once.
	const blob = { size: text.length, slice: (from: number, to: number) => new Blob([text.slice(from, Math.min(to, from + size))]) };
	const sink = { open: (name: string, a: Attributes) => void list.push(`<${name} ${Object.entries(a).map(([k, v]) => `${k}=${v}`).join(' ')}>`), text: (t: string) => void (t.trim() && list.push(t.trim())), close: (name: string) => void list.push(`</${name}>`) };
	const whole = await readXml(size === text.length ? new Blob([text]) : (blob as unknown as Blob), sink);
	return { list, whole };
};

it('reads tags, entities, comments and CDATA, and nothing from elsewhere', async () => {
	const text = `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY big "x">\n<!ENTITY file SYSTEM "file:///etc/hosts">]><!-- <b> --><a one='1 > 0' two = "&lt;&#65;&#x42;&amp;&nope;">t &file; <c/><![CDATA[<d>]]></a>`;
	expect(await events(text)).toEqual({ whole: true, list: ['<a one=1 > 0 two=<AB&&nope;>', 't &file;', '<c >', '</c>', '<d>', '</a>'] });
	expect((await events('<a><b><c></a>')).list).toEqual(['<a >', '<b >', '<c >', '</c>', '</b>', '</a>']);
	expect(await events('<a x="1"><b y="')).toEqual({ whole: false, list: ['<a x=1>', '</a>'] });
});

it('stays quick with documents made to slow it down', async () => {
	const before = performance.now();
	await events(`<a ${'b=">" '.repeat(200_000)}>`);
	await events(`<a ${'b="'.repeat(300_000)}`);
	await events('<'.repeat(300_000));
	await events('<a>'.repeat(200_000));
	await events(`<!-- ${'-'.repeat(3_000_000)}`);
	await events(`<a>${'&amp'.repeat(500_000)}`);
	await events(`<${'a'.repeat(400_000)} ${'b'.repeat(400_000)}>`);
	await events('<!a>'.repeat(200_000));
	const said = (id: string, output: string) => `<script id="${id}" output="${output}"/>`;
	for (const script of [said('a', `${' '.repeat(80_000)}x`), said('a', `${'&#xa;'.repeat(20_000)}x`), said('http-default-accounts', '['.repeat(150_000)), said('ssl-enum-ciphers', `x${'&#xa;'.repeat(20_000)}x`), said('vulners', `State: VULNERABLE&#xa;VULNERABLE:${'&#xa;'.repeat(60_000)}`)]) findingsOf(await scan(wrap(host('10.0.0.1', port(80, `name="http" product="a${' '.repeat(20_000)}b"`, 'open', script)))));
	const blanks = await Scans.open(new Blob([wrap(host('10.0.0.1', Array.from({ length: 20 }, (_, i) => port(80 + i, `name="http" product="a${' '.repeat(20_000)}b"`)).join('')))]), 'a.xml');
	markdown(blanks, words, true);
	expect(performance.now() - before).toBeLessThan(6000);
	let seed = 9;
	const random = (n: number) => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) % n;
	const text = await sampleScans()[0]!.blob.text();
	for (let round = 0; round < 60; round++) {
		const letters = [...text];
		for (let i = 0; i < 40; i++) letters[random(letters.length)] = '<>"\'&/= x'[random(9)]!;
		await scan(letters.join('')).then(
			(result) => findingsOf(result),
			(error: Error) => expect(error.name).toBe('ToolError')
		);
	}
});
