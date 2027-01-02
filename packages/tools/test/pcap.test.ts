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
import { formSignIn } from '../src/security/pcap/signin';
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
interface Ends {
	client?: number[];
	server?: number[];
	own?: number;
	port?: number;
}
/** One TCP packet over IPv4, without checksums. `back`: from the server. */
function tcp(seq: number, data: string | Uint8Array = '', { back = false, flags = 0x18, ack = 1, client = [10, 0, 0, 5], server = [10, 0, 0, 9], own = 40_000, port = 80 }: Ends & { back?: boolean; flags?: number; ack?: number } = {}): number[] {
	const body = typeof data === 'string' ? text(data) : data;
	const [from, to, sport, dport] = back ? [server, client, port, own] : [client, server, own, port];
	return [...Array<number>(12).fill(2), 8, 0, 0x45, 0, ...two(40 + body.length), 0, 1, 0, 0, 64, 6, 0, 0, ...from, ...to, ...two(sport), ...two(dport), ...four(seq >>> 0), ...four(ack), 0x50, flags, 255, 255, 0, 0, 0, 0, ...body];
}
/** A connection from its start. Each text is a packet, and those of the server start with "<". */
function talk(ends: Ends, ...said: (string | Uint8Array)[]): number[][] {
	const next = [100, 500];
	return [
		tcp(99, '', { ...ends, flags: 2 }),
		tcp(499, '', { ...ends, back: true, flags: 18 }),
		...said.map((one) => {
			const side = one[0] === '<' || one[0] === 60 ? 1 : 0;
			const data = typeof one === 'string' ? one.slice(side) : one.subarray(side);
			next[side]! += data.length;
			return tcp(next[side]! - data.length, data, { ...ends, back: !!side, ack: next[1 - side]! });
		})
	];
}
const record = (packets: number[][], options: { link?: number } = {}) => open(pcap(packets.map((bytes, i) => ({ at: i / 1000, bytes })), options));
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

describe('what a review found', () => {
	const findings = (capture: Capture, kind: string) => capture.overview.findings.filter((one) => one.kind === kind) as unknown as Record<string, unknown>[];
	const web = (capture: Capture) => capture.index.facts.web.map(({ target, status, program }) => [target, status, program]);

	it('never puts a password into a table, whichever way it came', async () => {
		const secret = (name: string) => `Secret-${name}`;
		const capture = await record([
			...talk({ port: 25 }, '<220 mail ESMTP\r\n', 'EHLO pc\r\n', 'AUTH LOGIN\r\n', '<334 VXNlcm5hbWU6\r\n', `${btoa('anna')}\r\n`, `${btoa(secret('Mail'))}\r\n`, '<235 ok\r\n', 'DATA\r\n', 'QUIT\r\n'),
			...talk({ port: 143, own: 40_001 }, '<* OK ready\r\n', `a1 LOGIN anna ${secret('Imap')}\r\n`, 'a2 LOGIN {4}\r\n', '<+ go on\r\n', 'anna {14}\r\n', `${secret('Literal')}\r\n`, `a4 LOGIN "anna b" "${secret('Quoted')}"\r\n`, 'a3 SELECT INBOX\r\n'),
			...talk({ port: 110, own: 40_002 }, '<+OK ready\r\n', 'USER anna\r\n', `PASS ${secret('Pop')}\r\n`, 'STAT\r\n'),
			...talk({ port: 119, own: 40_003 }, '<200 news\r\n', `AUTHINFO PASS ${secret('News')}\r\n`),
			...talk({ port: 21, own: 40_004 }, '<220 ftp\r\n', `PASS ${secret('Ftp')}\r\n`),
			...talk({ port: 23, own: 40_005 }, '<Password: ', `${secret('Telnet')}\r\n`),
			...talk({ port: 6379, own: 40_006 }, `AUTH ${secret('Redis')}\r\n`),
			...talk({ port: 5222, own: 40_007 }, `<stream:stream to='x'>`.replace('<', ' <').trim(), ` <auth mechanism='PLAIN'>${btoa(secret('Chat'))}</auth>`),
			...talk({ port: 554, own: 40_008 }, `DESCRIBE rtsp://10.0.0.9/user=admin_password=${secret('Camera')}_channel=1 RTSP/1.0\r\n\r\n`),
			...talk({ own: 40_009 }, `GET /login?user=anna&password=${secret('Url')}&lang=en HTTP/1.1\r\nHost: x\r\n\r\n`, '<HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n', `GET http://anna:${secret('Proxy')}@x/a?api_key=${secret('Key')} HTTP/1.1\r\nHost: x\r\n\r\n`)
		]);
		const lists = new Lists(capture.index);
		const tables = [await packetTable(capture, undefined, true, quiet), ...(['web', 'signIns', 'talks'] as ListKind[]).map((kind) => lists.table({ kind, search: '', sort: '', down: true }, true))];
		const saved = (await Promise.all(tables.map((table) => table.text()))).join('\n') + JSON.stringify(capture.overview);
		expect(saved).not.toMatch(/Secret|U2VjcmV0/);
		for (const shown of ['a3 SELECT INBOX', ',QUIT', ',DATA', ',STAT', 'a1 LOGIN anna ••••', 'PASS ••••', '/login?user=anna&password=••••&lang=en', 'password=••••_channel=1', '235 ok']) expect(saved, shown).toContain(shown);
		// They're still noticed.
		expect(findings(capture, 'signIns')[0]!.count).toBeGreaterThan(8);
	});

	it('notices a program in any packet after the head of the answer', async () => {
		const ask = (i: number) => `GET /${i} HTTP/1.1\r\nHost: x\r\n\r\n`;
		const head = (...more: string[]) => `<${['HTTP/1.1 200 OK', ...more].join('\r\n')}\r\n\r\n`;
		const answers: string[][] = [
			[head('Content-Length: 8'), '<MZ\x90\0data'],
			[head('Connection: close'), '<MZ\x90\0data'],
			[head('Transfer-Encoding: chunked'), '<8\r\n', '<MZ\x90\0data\r\n', '<0\r\n\r\n'],
			[head('Transfer-Encoding: chunked'), '<1\r\nM\r\n', '<1\r\nZ\r\n6\r\n', '<\x90\0data\r\n0\r\n\r\n'],
			[head('Content-Length: 8'), ...[...'MZ\x90\0data'].map((c) => `<${c}`)],
			[`${head('Content-Length: 8')}MZ\x90\0data`],
			[head('Content-Length: 8'), '<<html>\n\n'],
			[head('Content-Length: 4'), '<MZ', '<ok']
		];
		const capture = await record(answers.flatMap((answer, i) => talk({ own: 41_000 + i }, ask(i), ...answer)));
		expect(web(capture).map(([, , program]) => program)).toEqual([true, true, true, true, true, true, false, true]);
		expect(findings(capture, 'program')).toMatchObject([{ count: 7 }]);
		// When the start of a file is missing, what comes next isn't its start.
		const [syn, answered, asked, start] = talk({}, ask(1), head('Content-Length: 1000'));
		const gap = await record([syn!, answered!, asked!, start!, tcp(500 + 41 + 500, 'MZ\x90\0data', { back: true })]);
		expect(web(gap)).toEqual([['/1', 200, false]]);
	});

	it('reads web traffic behind a port that FTP announced', async () => {
		const evil = ['GET /a.exe?password=q HTTP/1.1\r\nHost: x\r\n\r\n', '<HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nMZ\x90\0data'];
		const ftp = (...lines: string[]) => talk({ port: 21, own: 42_000 }, '<220 ftp\r\n', ...lines);
		const capture = await record([
			...ftp('PASV\r\n', '<227 Entering Passive Mode (10,0,0,9,0,80)\r\n', '<227 Entering Passive Mode (10,0,0,9,195,80)\r\n', '<227 Entering Passive Mode (10,0,0,9,200,10)\r\n', '<229 Entering Extended Passive Mode (|||51211|)\r\n', 'PORT 10,0,0,5,200,12\r\n'),
			...talk({ client: [10, 0, 0, 6] }, ...evil),
			...talk({ client: [10, 0, 0, 7], own: 50_000, server: [10, 0, 0, 8] }, ...evil),
			// The files themselves, in each way to announce one.
			...talk({ own: 42_001, port: 51_210 }, '<list of files'),
			...talk({ own: 42_002, port: 51_211 }, '<another file'),
			...talk({ client: [10, 0, 0, 9], own: 20_000, server: [10, 0, 0, 5], port: 51_212 }, 'a third one'),
			// Whoever announces a port can speak something else there.
			...talk({ own: 42_003, port: 50_000 }, ...evil)
		]);
		expect(web(capture)).toEqual(Array.from({ length: 3 }, () => ['/a.exe?password=q', 200, true]));
		expect(findings(capture, 'program')).toMatchObject([{ count: 3 }]);
		const names = new Lists(capture.index).page({ kind: 'talks', search: '', sort: 'first', down: false, from: 0, count: 20 }).rows.map(({ protocol }) => protocol);
		expect(names).toEqual(['FTP', 'HTTP', 'HTTP', 'FTP data', 'FTP data', 'FTP data', 'HTTP']);
	});

	/** A section, an interface and blocks as they're given, all little endian. */
	const section = (length = 28) => [0x0a, 0x0d, 0x0d, 0x0a, ...four(length).reverse(), 0x4d, 0x3c, 0x2b, 0x1a, 1, 0, 0, 0, ...Array<number>(8).fill(255), ...four(length).reverse()];
	const block = (type: number, ...body: number[]) => [...four(type).reverse(), ...four(body.length + 12).reverse(), ...body, ...four(body.length + 12).reverse()];

	it('comes to an end with lengths that lead nowhere', { timeout: 20_000 }, async () => {
		for (const length of [0xfffffffc, 0xffffffff, 0x7ffffff0, 0x80000000]) await expect(open(Uint8Array.from(section(length)), 'x.pcapng'), String(length)).rejects.toThrow('There are no packets');
		const large = new Uint8Array(17_000_000);
		large.set(section(0x7ffffff0));
		await expect(open(large, 'x.pcapng')).rejects.toThrow('There are no packets');
		// The last block is larger than anything that's read at once, and ends without the bytes that fill it up.
		const size = 16 * 1024 * 1024 + 5;
		const unpadded = new Uint8Array(28 + size);
		unpadded.set([...section(), ...four(0x40000bad).reverse(), ...four(size).reverse()]);
		await expect(open(unpadded, 'x.pcapng')).rejects.toThrow('There are no packets');
		// A packet without room for itself is empty, and doesn't take along what comes after it.
		const short = await open(Uint8Array.from([...section(), ...block(1, 1, 0, 0, 0, 0, 0, 0, 0), ...block(3), ...block(3, ...four(60).reverse(), ...tcp(1, 'abcd').slice(0, 56))]), 'x.pcapng');
		expect([0, 1].map((i) => short.index.captured.get(i))).toEqual([0, 56]);
	});

	it('knows the time of clocks that count in parts of two, or finer than nanoseconds', async () => {
		const seconds = 1_700_000_000n;
		const clock = async (code: number, ticks: bigint) => {
			const bytes = tcp(1, 'ab');
			const packet = block(6, ...[0, Number(ticks >> 32n), Number(ticks & 0xffffffffn), bytes.length, bytes.length].flatMap((n) => four(n).reverse()), ...bytes);
			const file = [...section(), ...block(1, 1, 0, 0, 0, 0, 0, 0, 0, 9, 0, 1, 0, code, 0, 0, 0), ...packet];
			return open(Uint8Array.from(file), 'x.pcapng');
		};
		expect((await clock(0x94, seconds << 20n)).overview.start).toBe(Number(seconds) * 1000);
		expect((await clock(10, seconds * 10n ** 10n + 70n)).index.file.start).toBe(seconds * 10n ** 9n + 7n);
		// A time that no calendar has.
		const never = await clock(6, 0xffffffffffffffffn);
		expect((await (await packetTable(never, undefined, true, quiet)).text()).split('\r\n')[1]).toMatch(/^1,,0\.000000,/);
	});

	it('stays quick with packets made to slow it down, and says that it gave up', { timeout: 60_000 }, async () => {
		const quick = async (name: string, packets: number[][], most = 3000) => {
			const before = performance.now();
			const capture = await record(packets);
			await all(capture);
			expect(performance.now() - before, name).toBeLessThan(most);
			return capture.overview;
		};
		await quick('no line end', Array.from({ length: 16_000 }, (_, i) => tcp(1, 'GET /abcdefghij', { own: 1024 + i, server: [11, 11, 11, 11], port: 81 })).map((one) => one.map((n) => (n === 10 ? 11 : n))), 12_000);
		const head = `HTTP/1.1 200 OK\r\nX: ${'a'.repeat(16_000)}`;
		expect((await quick('byte by byte', talk({}, 'GET / HTTP/1.1\r\nHost: x\r\n\r\n', ...[...head].map((c) => `<${c}`)), 9000)).unseen).toBe(true);
		expect((await quick('small records', Array.from({ length: 20_000 }, (_, i) => tcp(1 + 6 * i, Uint8Array.of(22, 3, 3, 0, 1, 2))), 9000)).unseen).toBe(true);
		await quick('digits', talk({ port: 21 }, '<220 ftp\r\n', `<227 ${'1'.repeat(16_000)}\r\n`));
		await quick('zeros', talk({ port: 20 }, ...Array.from({ length: 100 }, () => `<${'\0'.repeat(32_000)}a`)), 9000);
		// 2,000 records whose names go through 8,000 places.
		const places = Array.from({ length: 8000 }, (_, i) => two(0xc000 + (i ? 12 + 2 * (i - 1) : 0))).flat();
		const names = Array.from({ length: 2000 }, () => [...two(0xc000 + 12 + 2 * 7999), ...two(1), ...two(1), ...four(0), 0, 0]).flat();
		const dns = Uint8Array.from([0, 1, 0x80, 0, 0, 0, ...two(2000), 0, 0, 0, 0, ...places, ...names]);
		await quick('names', talk({ port: 53 }, Uint8Array.from([60, ...two(dns.length), ...dns])));
		expect((await record(talk({}, 'GET / HTTP/1.1\r\nHost: x\r\n\r\n'))).overview.unseen).toBe(false);
		const before = performance.now();
		expect(formSignIn(`--${'; name="a"'.repeat(30_000)}`)).toBe(undefined);
		expect(performance.now() - before).toBeLessThan(2000);
	});

	it('reads recordings of all interfaces of a Linux computer, with VLANs', async () => {
		const cooked = (type: number[], rest: number[]) => [0, 0, 0, 1, 0, 6, 2, 2, 2, 2, 2, 2, 0, 0, ...type, ...rest];
		const arp = [0, 1, 8, 0, 6, 4, 0, 1, 2, 2, 2, 2, 2, 2, 10, 0, 0, 5, 0, 0, 0, 0, 0, 0, 10, 0, 0, 9];
		const capture = await record([cooked([0x81, 0], [0, 7, 8, 0, ...tcp(1, 'GET / HTTP/1.1\r\n\r\n').slice(14)]), cooked([8, 6], arp)], { link: 113 });
		expect((await all(capture)).map(({ protocol, from, to }) => [protocol, from, to])).toEqual([['HTTP', '10.0.0.5', '10.0.0.9'], ['ARP', '02:02:02:02:02:02', '00:00:00:00:00:00']]);
		expect(capture.overview.devices).toMatchObject([{ mac: '02:02:02:02:02:02', addresses: ['10.0.0.5'] }]);
	});

	it('calls only those routers who pass on what others sent', async () => {
		const six = (mac: number, from: number[], i: number) => [...Array<number>(6).fill(8), ...Array<number>(6).fill(mac), 0x86, 0xdd, 0x60, 0, 0, 0, 0, 8, 17, 64, 0x2a, 2, 0x81, 9, ...from, 0x2a, 1, 1, 1, ...Array<number>(11).fill(0), i, ...two(5000 + i), ...two(4000), 0, 8, 0, 0];
		const own = [0, 1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0x23];
		const capture = await record([
			...Array.from({ length: 6 }, (_, i) => six(2, own, i)),
			...Array.from({ length: 2 }, (_, i) => six(4, [0, 1, 0, 3 + i, 0, 0, 0, 0, 0, 0, 0, 1], i)),
			...Array.from({ length: 6 }, (_, i) => tcp(1, 'x', { client: [198, 51, 100, 7], own: 2000 + i }).map((n, at) => (at >= 6 && at < 12 ? 6 : n)))
		]);
		expect(Object.fromEntries(capture.overview.devices.map(({ mac, router }) => [mac.slice(0, 2), router]))).toMatchObject({ '02': false, '04': true, '06': false });
	});

	it('gives an answer to the question it’s for, also when another one is missing', async () => {
		const [syn, answered, ...rest] = talk({}, 'GET /a HTTP/1.1\r\nHost: x\r\n\r\n', '<HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok', 'GET /b.exe HTTP/1.1\r\nHost: x\r\n\r\n', '<HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n\r\nno');
		expect(web(await record([syn!, answered!, rest[0]!, rest[2]!, rest[3]!]))).toEqual([['/a', 0, false], ['/b.exe', 404, false]]);
		expect(web(await record([syn!, answered!, ...rest]))).toEqual([['/a', 200, false], ['/b.exe', 404, false]]);
	});

	it('notices passwords that apps send', async () => {
		const post = (type: string, body: string) => `POST /api/login HTTP/1.1\r\nHost: x\r\nContent-Type: ${type}\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
		const users = async (...bodies: [type: string, body: string][]) => {
			const capture = await record(bodies.flatMap(([type, body], i) => talk({ own: 43_000 + i, server: [10, 0, 0, 20 + i] }, post(type, body))));
			return [...capture.index.facts.signIns.values()].map(({ user, clear }) => [user, clear]);
		};
		expect(
			await users(
				['application/json', '{"username":"anna","password":"Secret"}'],
				['application/json; charset=utf-8', '{\n  "user": {"email": "ben@example.com", "pwd" : "Sec\\"ret"},\n  "cut": "'],
				['multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="login"\r\n\r\ncara\r\n--x\r\nContent-Disposition: form-data; name="password"\r\nContent-Type: text/plain\r\n\r\nSecret\r\n--x--\r\n'],
				['application/json', '{"username":"dora","password":""}']
			)
		).toEqual([['anna', true], ['ben@example.com', true], ['cara', true]]);
	});

	it('leaves no words behind or inside the options of TCP in a copy to share', async () => {
		const packet = (options: number[]) => {
			const bytes = tcp(1, 'content');
			bytes[46] = ((20 + options.length) / 4) << 4;
			bytes.splice(54, 0, ...options);
			[bytes[16], bytes[17]] = two(40 + options.length + 7) as [number, number];
			return bytes;
		};
		const hidden = [...text('Secret-Password-123')];
		const capture = await record([packet([2, 4, 5, 180, 1, 0, ...hidden, ...Array<number>(15).fill(0)]), packet([2, 21, ...hidden, 1, 1, 1]), packet([5, 10, 0, 0, 0, 1, 0, 0, 0, 9, 1, 1])]);
		const shared = await bytesOf((await shareCapture(capture, undefined, quiet)).blob);
		expect(String.fromCharCode(...shared)).not.toContain('Secret');
		const again = await open(shared);
		expect([...(await again.bytes(0)).subarray(54, 62)]).toEqual([2, 4, 5, 180, 1, 0, 0, 0]);
		expect([...(await again.bytes(2)).subarray(54)]).toEqual([5, 10, 0, 0, 0, 1, 0, 0, 0, 9, 1, 1]);
	});

	it('isn’t confused by names that JavaScript has for itself', async () => {
		const capture = await record(talk({}, 'GET / HTTP/1.1\r\nHost: x\r\nConstructor: a\r\n__proto__: b\r\n\r\n'));
		expect(structuredClone(await capture.view(2)).layers.at(-1)!.inside!.map(({ name }) => name)).toContain('Constructor');
		expect(await capture.filter('constructor', quiet)).toHaveLength(1);
	});
});
