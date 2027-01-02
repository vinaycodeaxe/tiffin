import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ToolError } from '@tiffin/core';
import { keyBytes, parseAddress } from '../src/security/pcap/addresses';
import { Capture, range } from '../src/security/pcap/capture';
import type { Detail } from '../src/security/pcap/explain';
import { filterText, parseFilter } from '../src/security/pcap/filter';
import { Lists, type ListKind } from '../src/security/pcap/lists';
import { samplePcap } from '../src/security/pcap/sample';
import { packetTable, saveCapture, shareCapture } from '../src/security/pcap/save';
import { conversation, webFile } from '../src/security/pcap/stream';

const quiet = { progress: () => undefined };
const limits = { packets: 1_000_000, unpacked: 100_000_000 };
const open = (bytes: Blob | Uint8Array, name = 'x.pcap', most = limits) => Capture.open(bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart]), name, most, quiet);
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/captures/${name}`, import.meta.url)));
const all = (capture: Capture) => capture.rows(range(0, capture.index.length));
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const two = (n: number) => [(n >> 8) & 255, n & 255];
const four = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A .pcap file as some other program would write it. */
function pcap(packets: { at?: number; bytes: number[] | Uint8Array; wire?: number }[], { little = true, nano = false, link = 1 } = {}): Uint8Array {
	const u32 = (n: number) => (little ? four(n).reverse() : four(n));
	const u16 = (n: number) => (little ? two(n).reverse() : two(n));
	return Uint8Array.from([...u32(nano ? 0xa1b23c4d : 0xa1b2c3d4), ...u16(2), ...u16(4), ...u32(0), ...u32(0), ...u32(65_535), ...u32(link), ...packets.flatMap(({ at = 0, bytes, wire }) => [...u32(1_700_000_000 + Math.floor(at)), ...u32(Math.round((at % 1) * (nano ? 1e9 : 1e6))), ...u32(bytes.length), ...u32(wire ?? bytes.length), ...bytes])]);
}
/** One TCP packet over IPv4, without checksums. `back`: from the server. */
function tcp(seq: number, data: string | Uint8Array = '', { back = false, flags = 0x18, ack = 1 } = {}): number[] {
	const body = typeof data === 'string' ? text(data) : data;
	const ends = [[10, 0, 0, 5], [10, 0, 0, 9]];
	const ports = [...two(40_000), ...two(80)];
	return [...Array<number>(12).fill(2), 8, 0, 0x45, 0, ...two(40 + body.length), 0, 1, 0, 0, 64, 6, 0, 0, ...ends[+back]!, ...ends[+!back]!, ...(back ? [...ports.slice(2), ...ports.slice(0, 2)] : ports), ...four(seq >>> 0), ...four(ack), 0x50, flags, 255, 255, 0, 0, 0, 0, ...body];
}
const connection = (...packets: number[][]) => open(pcap([tcp(99, '', { flags: 2 }), tcp(499, '', { back: true, flags: 18 }), ...packets].map((bytes, i) => ({ at: i / 1000, bytes }))));
const said = async (capture: Capture, talk = 0) => (await conversation(capture, talk, 1e9)).turns.map(({ side, bytes, missing }) => [side, String.fromCharCode(...bytes), ...(missing ? [missing] : [])]);

describe('recordings of every kind', () => {
	it.each([[true, false], [false, false], [true, true], [false, true]])('reads .pcap with little endian %s and nanoseconds %s', async (little, nano) => {
		const capture = await open(pcap([{ at: 0.25, bytes: tcp(1, 'a') }, { at: 3.5, bytes: tcp(2, 'b'), wire: 900 }], { little, nano }));
		const rows = await all(capture);
		expect(rows.map(({ time, size }) => [time, size])).toEqual([[0, 55], [3.25, 900]]);
		expect(capture.overview).toMatchObject({ packets: 2, start: 1_700_000_000_250, length: 3250, file: { snapped: 1, cut: false } });
	});

	it('reads .pcapng with two interfaces whose clocks differ, and a second part in the other byte order', async () => {
		const block = (type: number, body: number[], little = true) => {
			const pad = [...body, ...Array<number>((4 - (body.length % 4)) % 4).fill(0)];
			const size = little ? four(pad.length + 12).reverse() : four(pad.length + 12);
			return [...(little ? four(type).reverse() : four(type)), ...size, ...pad, ...size];
		};
		const packet = (face: number, ticks: bigint, bytes: number[], little = true) => {
			const u32 = (n: number) => (little ? four(n).reverse() : four(n));
			return block(6, [...u32(face), ...u32(Number(ticks >> 32n)), ...u32(Number(ticks & 0xffffffffn)), ...u32(bytes.length), ...u32(bytes.length), ...bytes], little);
		};
		const start = 1_700_000_000n;
		const file = Uint8Array.from([
			...block(0x0a0d0d0a, [0x4d, 0x3c, 0x2b, 0x1a, 1, 0, 0, 0, ...Array<number>(8).fill(255)]),
			...block(1, [1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 4, 0, ...text('eth0')]),
			// Nanoseconds, and raw IP without a hardware address.
			...block(1, [101, 0, 0, 0, 0, 0, 0, 0, 9, 0, 1, 0, 9, 0, 0, 0]),
			...packet(0, start * 1_000_000n, tcp(1, 'a')),
			...packet(1, start * 1_000_000_000n + 1n, tcp(2, 'b').slice(14)),
			// A kind of block that nobody knows here.
			...block(0x40000bad, [1, 2, 3]),
			...block(0x0a0d0d0a, [0x1a, 0x2b, 0x3c, 0x4d, 0, 1, 0, 0, ...Array<number>(8).fill(255)], false),
			...block(1, [0, 1, 0, 0, 0, 0, 0, 0], false),
			...packet(0, (start + 2n) * 1_000_000n, tcp(3, 'c'), false)
		]);
		const capture = await open(file, 'x.pcapng');
		expect((await all(capture)).map(({ time, from, protocol, talk }) => [time, from, protocol, talk])).toEqual([0, 1e-9, 2].map((time) => [time, '10.0.0.5', 'TCP', 0]));
		expect(capture.index.file.interfaces.map(({ link, name }) => [link, name])).toEqual([[1, 'eth0'], [101, ''], [1, '']]);
		// Two kinds of interfaces don't fit into the older format.
		const saved = await saveCapture(capture, undefined, quiet);
		expect(saved.extension).toBe('pcapng');
		expect((await all(await open(saved.blob))).map(({ time }) => time)).toEqual([0, 1e-9, 2]);
	});

	it('unpacks .gz, also when it was put together from parts, and knows when it was cut', async () => {
		const file = pcap([1, 2, 3, 4].map((n) => ({ at: n, bytes: tcp(n, 'x') })));
		const joined = new Uint8Array([...gzipSync(file.subarray(0, 100)), ...gzipSync(file.subarray(100))]);
		expect((await open(joined, 'x.pcap.gz')).index).toMatchObject({ length: 4, file: { cut: false } });
		expect((await open(joined.subarray(0, joined.length - 12), 'x.pcap.gz')).index.file.cut).toBe(true);
		await expect(open(gzipSync(new Uint8Array(3_000_000)), 'x.gz', { ...limits, unpacked: 1_000_000 })).rejects.toThrow(ToolError);
	});

	it('goes on after damage, and says what’s missing', async () => {
		const file = pcap(Array.from({ length: 50 }, (_, n) => ({ at: n, bytes: tcp(n, 'hello') })));
		const size = (file.length - 24) / 50;
		const broken = file.slice();
		// The length of the 20th packet makes no sense any more.
		broken.fill(0xee, 24 + 20 * size + 8, 24 + 20 * size + 40);
		const capture = await open(broken);
		expect(capture.index).toMatchObject({ length: 49, file: { damaged: 1, skipped: size, cut: false } });
		expect((await open(file.subarray(0, file.length - 10))).index).toMatchObject({ length: 49, file: { cut: true, damaged: 0 } });
		await expect(open(file.subarray(0, 24))).rejects.toThrow('There are no packets in “x.pcap”.');
		await expect(open(text('Not a recording at all, but a text.'), 'notes.txt')).rejects.toThrow('“notes.txt” isn’t a .pcap or .pcapng file.');
		expect((await open(file, 'x.pcap', { ...limits, packets: 10 })).index).toMatchObject({ length: 10, file: { more: true } });
	});
});

/** Each value was checked with tshark 4.6.11. */
describe('recordings of others', () => {
	const find = (list: Detail[], key: string): string[] => list.flatMap((one) => [...(one.keys?.includes(key) ? [one.value] : []), ...(one.inside ? find(one.inside, key) : [])]);
	const values = async (capture: Capture, packet: number, ...keys: string[]) => {
		const { layers } = await capture.view(packet - 1);
		return keys.map((key) => find(layers, key).join(' '));
	};

	it('a TCP handshake with nanoseconds', async () => {
		const rows = await all(await open(fixture('tcp-handshake-nano.pcap')));
		expect(rows.map(({ time, info }) => [time.toFixed(9), info.replace(/ Win.*/, '')])).toEqual([
			['0.000000000', '46656 → 80 [SYN] Seq=0'],
			['0.127521774', '80 → 46656 [SYN, ACK] Seq=0 Ack=1'],
			['0.127609669', '46656 → 80 [ACK] Seq=1 Ack=1']
		]);
	});
	it('a tunnel recorded on a big endian computer, with every packet of one side twice', async () => {
		const capture = await open(fixture('pptp.pcap'));
		const rows = await all(capture);
		expect(rows.filter(({ protocol }) => protocol === 'PPTP')).not.toHaveLength(0);
		expect(await capture.filter('tcp.analysis.retransmission', quiet)).toContain(2);
	});
	it('DNS over TCP', async () => {
		const capture = await open(fixture('dns_tcp.pcap'));
		expect((await all(capture)).map(({ protocol }) => protocol).join(' ')).toBe('TCP TCP TCP DNS TCP DNS TCP TCP TCP TCP TCP');
		expect(await values(capture, 6, 'dns.qry.name', 'dns.a')).toEqual(['www.tcpdump.org', '192.139.46.66 198.199.88.104 209.87.249.18 97.107.133.15']);
	});
	it('DHCP, switches and a router that introduce themselves', async () => {
		const dhcp = await open(fixture('dhcp-rfc3004.pcap'));
		expect((await all(dhcp)).map(({ info }) => info)).toEqual(['DHCP Discover 192.168.1.4', 'DHCP Offer 192.168.1.4', 'DHCP Request 192.168.1.4', 'DHCP ACK 192.168.1.4']);
		expect(dhcp.index.facts.leases.get(parseAddress('00:0c:29:1f:74:06')!)).toMatchObject({ address: '192.168.1.4', server: '192.168.1.1' });
		const switches = await open(fixture('LLDP_and_CDP.pcap'));
		expect(switches.overview.devices.map(({ mac, names }) => `${mac} ${names[0]}`).sort()).toEqual(['00:18:ba:98:68:8f S1.cisco.com', '00:19:2f:a7:b2:8d S2.cisco.com']);
		const router = await open(fixture('icmpv6-ra-pref64.pcap'));
		expect(await values(router, 1, 'icmpv6.opt.prefix', 'icmpv6.nd.ra.router_lifetime')).toEqual(['2001:db8:cc:dd::/64', '500 s']);
		expect(router.overview.devices[0]).toMatchObject({ mac: 'e2:15:81:b4:b9:45', router: true });
	});
	it('the name of a Wi-Fi network', async () => {
		const capture = await open(fixture('ieee802.11_exthdr.pcap'));
		expect(capture.overview.radios).toMatchObject([{ name: 'omus', station: '90:a4:de:c0:46:0a' }]);
		expect((await capture.filter('wlan.ssid == "omus"', quiet))!.length).toBeGreaterThan(5);
	});
	it('the first packets of QUIC, which open with a key that follows from their header', async () => {
		const capture = await open(fixture('quic_handshake.pcap'));
		expect(capture.index.facts.tls).toMatchObject([{ name: 'localhost', ja4: 'q13d0311h3_55b375c5d22e_0e9637bee5d3', ja3: '9a78264e64e221797705e75a3c55df01', alpn: 'h3' }]);
		const rows = await all(capture);
		expect(rows[0]!.info).toBe('Initial: Client hello (localhost)');
		// The server's answer needs the address from the client's first packet.
		expect((await capture.view(1)).info).toContain('Server hello (TLS 1.3)');
	});
	it('Cisco’s lines, a web answer with XML, and names that point at themselves', async () => {
		expect((await all(await open(fixture('hdlc_slarp.pcapng'))))[0]!.info).toBe('SLARP');
		const web = await open(fixture('ipv4_tcp_http_xml.pcap'));
		const { rows } = new Lists(web.index).page({ kind: 'web', search: '', sort: 'first', down: false, from: 0, count: 5 });
		expect(rows).toMatchObject([{ status: 200, type: 'text/xml', length: 351, answered: true }]);
		const loops = await open(fixture('dns-zlip-3.pcap'));
		expect(await loops.view(0)).toMatchObject({ number: 1 });
	});
});

describe('the sample', () => {
	it('has something for each part of the page, and never shows a password outside of what was said', async () => {
		const capture = await open(samplePcap());
		const { overview } = capture;
		expect(overview.findings.map(({ kind }) => kind)).toEqual(['signIns', 'claims', 'scan', 'outdated', 'certificate', 'regular', 'noName']);
		expect(overview.findings.find(({ kind }) => kind === 'scan')).toMatchObject({ ports: 38, open: [21, 80, 445, 8443], who: { address: '192.168.10.66' } });
		expect(overview.devices.map(({ addresses, names, router, random }) => [addresses[0], names[0] ?? '', router, random])).toEqual(expect.arrayContaining([['192.168.10.1', '', true, false], ['192.168.10.23', 'Annas-Laptop', false, false], ['192.168.10.51', '', false, true], ['192.168.10.66', '', false, false]]));
		const lists = new Lists(capture.index);
		const pages = (['talks', 'pairs', 'names', 'web', 'tls', 'signIns'] as ListKind[]).map((kind) => lists.page({ kind, search: '', sort: 'first', down: false, from: 0, count: 500 }));
		const rows = await all(capture);
		const shown = JSON.stringify([overview, pages, rows]);
		expect(shown).toContain('anna');
		expect(shown).not.toContain('only-sample');
		// People search for what the list shows them.
		expect(lists.page({ kind: 'talks', search: 'annas-laptop → files.example:80 ', sort: 'bytes', down: true, from: 0, count: 5 })).toMatchObject({ rows: [{ protocol: 'HTTP' }], total: 1 });
		expect(lists.page({ kind: 'talks', search: '8443', sort: 'bytes', down: true, from: 0, count: 5 })).toMatchObject({ rows: [{ protocol: 'TLS', state: 'closed', stream: 3 }, { protocol: 'TCP' }], total: 2 });
		expect(await lists.table({ kind: 'signIns', search: '', sort: 'first', down: false }, true).text()).toBe('Protocol,User,Client,Server,Server port,Server name,Times\r\nHTTP,anna,192.168.10.23,192.168.10.10,80,files.example,1\r\nFTP,anna,192.168.10.23,192.168.10.10,21,files.example,1\r\n');
	});

	/** How many packets tshark 4.6.11 finds with the same filters. */
	it.each(Object.entries({
		'ip.addr == 192.168.10.66': 80,
		'ip.addr == 192.168.10.0/24 and not ip.addr == 192.168.10.23': 229,
		'ip.src == 192.168.10.23 and tcp.dstport == 80': 12,
		'tcp.flags.syn == 1 and tcp.flags.ack == 0': 55,
		'tcp.flags.reset == 1 or arp': 50,
		'tcp.port in {21, 80}': 48,
		'udp and !dns and !mdns': 14,
		'dns.flags.rcode == 3': 12,
		'dns.qry.name contains "office"': 24,
		'dns.a == 198.51.100.10': 2,
		'http.request.method == "POST"': 1,
		'http.response.code >= 300': 2,
		'tls.handshake.extensions_server_name == "www.example.com"': 2,
		'tls.handshake.type == 1': 3,
		quic: 10,
		'dhcp.option.dhcp == 5': 1,
		'eth.addr == 00:00:5e:00:53:66': 86,
		'arp.src.proto_ipv4 == 192.168.10.1': 6,
		'frame.len > 1000': 20,
		'ip.addr != 192.168.10.23': 231,
		'not (tcp or udp)': 12,
		'tcp.stream == 1': 22,
		ftp: 7,
		'ip.ttl < 60': 79
	}))('finds as many packets as Wireshark with %s', async (filter, count) => {
		expect((await (sample ??= open(samplePcap())).then((capture) => capture.filter(filter, quiet)))!.length).toBe(count);
	});
	let sample: Promise<Capture> | undefined;

	it('looks for anything else as text, in the bytes and in names', async () => {
		const capture = await open(samplePcap());
		const count = async (filter: string) => (await capture.filter(filter, quiet))?.length;
		expect(await count('"WEATHER.example.net"')).toBe(2);
		expect(await count('only-sample')).toBe(2);
		expect(await count('only-sample ftp')).toBe(1);
		expect(await count('192.168.10.77')).toBe(await count('ip.addr == 192.168.10.77'));
		expect(await count('')).toBeUndefined();
	});
});

describe('filters', () => {
	it('understands what was typed, and says what it understood', () => {
		const understood = (source: string) => filterText(parseFilter(source)!);
		expect(understood('ip.addr==10.0.0.5&&!(tcp.port eq 443||udp)')).toBe('ip.addr == 10.0.0.5 and not (tcp.port == 443 or udp)');
		expect(understood('a or b and c')).toBe('"a" or ("b" and "c")');
		expect(understood('443')).toBe('any.port == 443');
		expect(understood('fe80::1')).toBe('any.addr == fe80::1');
		expect(understood('ssl.handshake.type == 1')).toBe('tls.handshake.type == 1');
		expect(understood('tcp.port in {80 443, 8000..8100}')).toBe('tcp.port in {80, 443, 8000..8100}');
		expect(understood('"and"')).toBe('"and"');
	});
	it.each(['(tcp', 'tcp)', 'ip.addr ==', '== 5', 'tcp and', 'or', 'tcp.port in {80', '"open', '('.repeat(5000)])('refuses %s', (source) => {
		expect(() => parseFilter(source)).toThrow(ToolError);
	});
});

describe('conversations', () => {
	it('puts both sides in order, with late, repeated and lost pieces', async () => {
		const capture = await connection(tcp(100, 'GET '), tcp(108, 'bye'), tcp(104, '/one'), tcp(104, '/one'), tcp(500, 'yes', { back: true }), tcp(503, 'lost', { back: true, flags: 0x10 }).slice(0, -2), tcp(530, 'end', { back: true }), tcp(111, '!'));
		expect(await said(capture)).toEqual([[0, 'GET /onebye'], [1, 'yeslo'], [0, '!'], [1, 'end', 23]]);
	});
	it('follows numbers that start again from zero, and another connection on the same ports', async () => {
		const near = 0xffff_fffe;
		const capture = await open(pcap([tcp(near - 1, '', { flags: 2 }), tcp(near, 'ab'), tcp(0, 'cd'), tcp(2, 'ef'), tcp(7000, '', { flags: 2 }), tcp(7001, 'new')].map((bytes, i) => ({ at: i, bytes }))));
		expect(capture.index.talks.length).toBe(2);
		expect(await said(capture, 0)).toEqual([[0, 'abcdef']]);
		expect(await said(capture, 1)).toEqual([[0, 'new']]);
	});
	it('puts files from the web together again', async () => {
		const page = gzipSync('<h1>Hello</h1>'.repeat(50));
		const part = (b: Uint8Array) => [...text(`${b.length.toString(16)}\r\n`), ...b, 13, 10];
		const answer = Uint8Array.from([...text('HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\nContent-Disposition: attachment; filename="../a b.html"\r\n\r\n'), ...part(page.subarray(0, 30)), ...part(page.subarray(30)), ...text('0\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nsmall')]);
		const capture = await connection(tcp(100, 'GET /page HTTP/1.1\r\nHost: x\r\n\r\nGET /small?a=1 HTTP/1.1\r\nHost: x\r\n\r\n'), tcp(500, answer.subarray(0, 190), { back: true }), tcp(690, answer.subarray(190), { back: true }));
		const [first, second] = capture.index.facts.web;
		expect(await webFile(capture, first!, false, quiet)).toMatchObject({ name: '../a b.html', type: 'text/html', missing: 0, packed: '' });
		expect(await (await webFile(capture, first!, false, quiet)).blob.text()).toBe('<h1>Hello</h1>'.repeat(50));
		const small = await webFile(capture, second!, false, quiet);
		expect([small.name, await small.blob.text()]).toEqual(['small', 'small']);
	});
});

describe('saving', () => {
	it('writes the chosen packets as they were', async () => {
		const capture = await open(samplePcap());
		const list = (await capture.filter('ftp or arp', quiet))!;
		const { blob, extension } = await saveCapture(capture, list, quiet);
		const again = await open(blob);
		expect([extension, again.index.length]).toEqual(['pcap', list.length]);
		for (const [i, packet] of [...list].entries()) expect(await again.bytes(i)).toEqual(await capture.bytes(packet));
		const table = (await (await packetTable(capture, list.subarray(0, 1), true, quiet)).text()).split('\r\n');
		expect(table[1]).toBe('5,2026-11-16T08:00:00.450Z,0.450000,00:00:5e:00:53:23,,ff:ff:ff:ff:ff:ff,,ARP,60,Who has 192.168.10.1? Tell 192.168.10.23');
	});

	it('leaves nothing in a copy to share that tells who or what it was', async () => {
		const capture = await open(samplePcap());
		const { blob, packets } = await shareCapture(capture, undefined, quiet);
		expect(packets).toBe(capture.index.length);
		const bytes = Buffer.from(await bytesOf(blob));
		for (const word of ['anna', 'Anna', 'only-sample', 'example', 'office', 'Mozilla', 'MSFT', 'Files']) expect(bytes.includes(word), word).toBe(false);
		for (const address of ['192.168.10.23', '192.168.10.10', '198.51.100.10', '203.0.113.50', '00:00:5e:00:53:23', 'da:4c:11:07:5e:29']) expect(bytes.includes(Buffer.from(keyBytes(parseAddress(address)!))), address).toBe(false);
		const again = await open(blob);
		// The same conversations between the same devices, only under other addresses.
		expect(again.index.talks.length).toBe(capture.index.talks.length);
		expect(again.index.addresses.length).toBe(capture.index.addresses.length);
		const scan = again.overview.findings.find(({ kind }) => kind === 'scan');
		expect(scan).toMatchObject({ ports: 38, open: [21, 80, 445, 8443], who: { name: '' } });
		for (let i = 0; i < again.index.length; i++) {
			const b = await again.bytes(i);
			if (b[12] !== 8 || b[13] !== 0) continue;
			let sum = 0;
			for (let p = 14; p < 34; p += 2) sum += (b[p]! << 8) | b[p + 1]!;
			expect((sum & 0xffff) + (sum >> 16)).toBe(0xffff);
		}
	});
});

describe('files that want to do harm', () => {
	it('survives thousands of changed bytes', { timeout: 120_000 }, async () => {
		const names = ['dns_tcp.pcap', 'dhcp-rfc3004.pcap', 'LLDP_and_CDP.pcap', 'ieee802.11_exthdr.pcap', 'icmpv6-ra-pref64.pcap', 'quic_handshake.pcap', 'ipv4_tcp_http_xml.pcap'];
		const sources = [...names.map(fixture), (await bytesOf(samplePcap())).subarray(0, 30_000)];
		let seed = 7;
		const random = (n: number) => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) % n;
		for (let round = 0; round < 240; round++) {
			const bytes = sources[round % sources.length]!.slice();
			for (let i = 1 + random(60); i > 0; i--) bytes[24 + random(bytes.length - 24)] = [0, 255, 1, 128, 0xc0, random(256)][random(6)]!;
			try {
				const capture = await open(bytes);
				expect(capture.overview.packets).toBeGreaterThan(0);
				for (let i = 0; i < Math.min(capture.index.length, 12); i++) await capture.view(i);
				if (capture.index.talks.length) await conversation(capture, 0, 1e6);
				await shareCapture(capture, undefined, quiet);
			} catch (error) {
				if (!(error instanceof ToolError)) throw error;
			}
		}
	});
	it('stops at packets inside packets inside packets', async () => {
		const ip = (inner: number[], protocol: number) => [0x45, 0, ...two(20 + inner.length), 0, 0, 0, 0, 64, protocol, 0, 0, 10, 0, 0, 1, 10, 0, 0, 2, ...inner];
		let packet = ip([1, 2, 3], 1);
		for (let i = 0; i < 300; i++) packet = ip(packet, 4);
		const capture = await open(pcap([{ bytes: packet }], { link: 101 }));
		expect((await capture.view(0)).layers.length).toBeLessThan(20);
	});
});
