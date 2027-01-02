/**
 * A recording of a small office that doesn't exist, made when somebody asks for it. Every address and name is one of
 * those kept free for examples, and there's something in it for each part of the page.
 */
import { ecb, gcm } from '@noble/ciphers/aes.js';
import { parseAddress, keyBytes } from './addresses';
import { initialKeys } from './quic';

const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const two = (n: number) => [(n >> 8) & 255, n & 255];
const four = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const join = (...parts: ArrayLike<number>[]): Uint8Array => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};
/** With its length in front, in one, two or three bytes. */
const sized = (bytes: number, ...parts: ArrayLike<number>[]): Uint8Array => {
	const body = join(...parts);
	return join(four(body.length).slice(4 - bytes), body);
};
/** Looks like something encrypted, and is always the same. */
function noise(length: number, seed: number): Uint8Array {
	let n = seed * 2_654_435_761;
	return Uint8Array.from({ length }, () => {
		n = (Math.imul(n, 1_103_515_245) + 12_345) >>> 0;
		return (n >>> 16) & 255;
	});
}
function sum(...parts: ArrayLike<number>[]): number[] {
	const b = join(...parts);
	let total = 0;
	for (let i = 0; i < b.length; i += 2) total += (b[i]! << 8) | (b[i + 1] ?? 0);
	while (total > 0xffff) total = (total & 0xffff) + (total >>> 16);
	return two(~total & 0xffff);
}

interface Host {
	mac: number[];
	ip: string;
	/** Reached through the router. */
	far?: boolean;
}
const host = (last: number, ip: string, far = false): Host => ({ mac: [0, 0, 0x5e, 0, 0x53, last], ip, far });
const router = host(1, '192.168.10.1');
const laptop = host(0x23, '192.168.10.23');
const files = host(0x10, '192.168.10.10');
const printer = host(0x40, '192.168.10.40');
const sensor = host(0x77, '192.168.10.77');
const stranger = host(0x66, '192.168.10.66');
const phone: Host = { mac: [0xda, 0x4c, 0x11, 0x07, 0x5e, 0x29], ip: '192.168.10.51' };
const web = host(1, '198.51.100.10', true);
const cloud = host(1, '203.0.113.50', true);

const START = Date.UTC(2026, 10, 16, 8, 0) / 1000;
/** Expired on 1 March 2025, and made for this. */
const CERTIFICATE =
	'MIIBOjCB4qADAgECAgISZzAKBggqhkjOPQQDAjAYMRYwFAYDVQQDDA1maWxlcy5leGFtcGxlMB4XDTIzMDMwMTAwMDAwMFoXDTI1MDMwMTAwMDAwMFowGDEWMBQGA1UEAwwNZmlsZXMuZXhhbXBsZTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABB1ZBvzM0WXbrFvgE5GI8F5zidKVXPdA9NU9CW+bGjcEb7TBFW5lP6IxE/aAVrIdjTUuTqmTDFOrKMOJkJoPGvCjHDAaMBgGA1UdEQQRMA+CDWZpbGVzLmV4YW1wbGUwCgYIKoZIzj0EAwIDRwAwRAIgf/ymWPgqPGRiEugR8cJGhVtnn0CVTQcFKEKNL2AneHQCICmnNgsc6gUjFVevKt6pwkC5GSXDmNY7JGRb8kGidBsd';

class Recorder {
	private readonly packets: { time: number; bytes: Uint8Array }[] = [];
	private id = 1000;

	frame(time: number, to: number[], from: number[], type: number, body: ArrayLike<number>): void {
		this.packets.push({ time, bytes: join(to, from, two(type), body) });
	}
	ip(time: number, from: Host, to: Host, protocol: number, body: Uint8Array, mac = to.mac): void {
		const addresses = [keyBytes(parseAddress(from.ip)!), keyBytes(parseAddress(to.ip)!)];
		const head = (check: number[]) => join([0x45, 0], two(20 + body.length), two(++this.id & 0xffff), [0x40, 0, from.far ? 56 : 64, protocol], check, ...addresses);
		const first = head([0, 0]);
		this.id--;
		this.frame(time, from.far || to.far ? (from.far ? to.mac : router.mac) : mac, from.far ? router.mac : from.mac, 0x0800, join(head(sum(first)), body));
	}
	udp(time: number, from: Host, to: Host, sport: number, dport: number, data: Uint8Array, mac?: number[]): void {
		const size = two(8 + data.length);
		const pseudo = join(keyBytes(parseAddress(from.ip)!), keyBytes(parseAddress(to.ip)!), [0, 17], size);
		const head = join(two(sport), two(dport), size);
		this.ip(time, from, to, 17, join(head, sum(pseudo, head, [0, 0], data), data), mac);
	}
	tcp(time: number, from: Host, to: Host, sport: number, dport: number, flags: number, seq: number, ack: number, data: ArrayLike<number> = [], options: number[] = []): void {
		const size = two(20 + options.length + data.length);
		const pseudo = join(keyBytes(parseAddress(from.ip)!), keyBytes(parseAddress(to.ip)!), [0, 6], size);
		const head = join(two(sport), two(dport), four(seq), four(ack), [((20 + options.length) / 4) << 4, flags], two(flags & 4 ? 0 : 64_240));
		const rest = join([0, 0], options, data);
		this.ip(time, from, to, 6, join(head, sum(pseudo, head, [0, 0], rest), rest));
	}
	arp(time: number, operation: number, from: Host, to: Host, claimed = from.ip): void {
		const asks = operation === 1;
		this.frame(time, asks ? Array<number>(6).fill(255) : to.mac, from.mac, 0x0806, join([0, 1, 8, 0, 6, 4], two(operation), from.mac, keyBytes(parseAddress(claimed)!), asks ? [0, 0, 0, 0, 0, 0] : to.mac, keyBytes(parseAddress(to.ip)!), new Uint8Array(18)));
	}
	end(): Blob {
		this.packets.sort((a, b) => a.time - b.time);
		const little = (n: number) => four(n).reverse();
		const parts = this.packets.flatMap(({ time, bytes }) => {
			const micro = Math.round((START + time) * 1e6);
			return [join(little(Math.floor(micro / 1e6)), little(micro % 1e6), little(bytes.length), little(bytes.length)), bytes];
		});
		return new Blob([join([0xd4, 0xc3, 0xb2, 0xa1, 2, 0, 4, 0], new Uint8Array(8), little(262_144), little(1)), join(...parts)] as BlobPart[]);
	}
}

/** One connection, with every piece acknowledged. */
class Connection {
	private seq: [number, number];
	private sent = 0;
	constructor(
		private readonly net: Recorder,
		private time: number,
		private readonly ends: [Host, Host],
		private readonly ports: [number, number]
	) {
		this.seq = [ports[0] * 50_021 + Math.round(time * 1000), ports[1] * 70_001 + Math.round(time * 777)];
		const options = [2, 4, 5, 0xb4, 1, 1, 4, 2, 1, 3, 3, 8];
		this.packet(0, 2, [], options);
		this.packet(1, 18, [], options);
		this.packet(0, 16);
	}
	private packet(side: 0 | 1, flags: number, data: Uint8Array | number[] = [], options: number[] = []): void {
		const other = side ? 0 : 1;
		this.time += this.ends[0].far || this.ends[1].far ? 0.008 : 0.0006;
		this.net.tcp(this.time, this.ends[side], this.ends[other], this.ports[side], this.ports[other], flags, this.seq[side], flags & 16 ? this.seq[other] : 0, data, options);
		this.seq[side] += data.length + (flags & 3 ? 1 : 0);
	}
	say(side: 0 | 1, data: Uint8Array | string): this {
		const bytes = typeof data === 'string' ? text(data) : data;
		for (let at = 0; at < bytes.length; at += 1460) this.packet(side, at + 1460 >= bytes.length ? 24 : 16, bytes.subarray(at, at + 1460));
		this.packet(side ? 0 : 1, 16);
		this.sent++;
		return this;
	}
	wait(seconds: number): this {
		this.time += seconds;
		return this;
	}
	close(): void {
		this.packet(0, 17);
		this.packet(1, 17);
		this.packet(0, 16);
	}
}

const name = (host: string) => join(...host.split('.').map((label) => sized(1, text(label))), [0]);
/** A question, or the answer to it: A, AAAA or PTR records. */
function dns(id: number, host: string, type: number, answers?: ArrayLike<number>[], code = 0, multicast = false): Uint8Array {
	const flags = answers ? (multicast ? 0x8400 : 0x8180) + code : 0x0100;
	const question = multicast ? [] : join(name(host), two(type), [0, 1]);
	const records = (answers ?? []).map((data) => join(multicast ? name(host) : [0xc0, 12], two(type), multicast ? [0x80, 1] : [0, 1], four(300), sized(2, data)));
	return join(two(id), two(flags), two(multicast ? 0 : 1), two(records.length), [0, 0, 0, 0], question, ...records);
}

const record = (kind: number, version: number, ...parts: ArrayLike<number>[]) => join([kind, 3, version], sized(2, ...parts));
const handshake = (kind: number, ...parts: ArrayLike<number>[]) => join([kind], sized(3, ...parts));
const extension = (kind: number, ...parts: ArrayLike<number>[]) => join(two(kind), sized(2, ...parts));
/** `newest`: 3 for TLS 1.2 and 4 for 1.3. */
function clientHello(server: string, newest: 1 | 4, protocol: string, seed: number): Uint8Array {
	const ciphers = newest === 4 ? [0x1301, 0x1302, 0x1303, 0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8] : [0x002f, 0x0035, 0x000a];
	const extensions = [
		extension(0, sized(2, [0], sized(2, text(server)))),
		extension(10, sized(2, two(29), two(23), two(24))),
		extension(11, [1, 0]),
		...(newest === 4 ? [extension(13, sized(2, two(0x0403), two(0x0804), two(0x0401), two(0x0503), two(0x0805))), extension(16, sized(2, sized(1, text(protocol)), ...(protocol === 'h2' ? [sized(1, text('http/1.1'))] : []))), extension(43, sized(1, two(0x0304), two(0x0303))), extension(45, [1, 1]), extension(51, sized(2, two(29), sized(2, noise(32, seed + 1))))] : [])
	];
	return handshake(1, [3, newest === 4 ? 3 : 1], noise(32, seed), sized(1, newest === 4 && protocol === 'h2' ? noise(32, seed + 2) : []), sized(2, ...ciphers.map(two)), [1, 0], sized(2, ...extensions));
}
const serverHello = (old: boolean, seed: number) => handshake(2, [3, old ? 1 : 3], noise(32, seed), sized(1, noise(32, seed + 2)), two(old ? 0x002f : 0x1301), [0], ...(old ? [] : [sized(2, extension(43, two(0x0304)), extension(51, two(29), sized(2, noise(32, seed + 1))))]));

/** The first packet of a QUIC connection, encrypted as the standard says. */
function quicInitial(hello: Uint8Array): Uint8Array {
	const dcid = noise(8, 77);
	const keys = initialKeys(1, dcid, true)!;
	const number = [0, 0, 0, 1];
	const crypto = join([6, 0, 0x40 | (hello.length >> 8), hello.length & 255], hello);
	const head = (size: number) => join([0xc3], four(1), sized(1, dcid), [0, 0], two(0x4000 | size), number);
	const empty = head(0).length;
	const plain = join(crypto, new Uint8Array(1200 - empty - 16 - crypto.length));
	const top = head(number.length + plain.length + 16);
	const nonce = keys.iv.slice();
	nonce[11]! ^= 1;
	const out = join(top, gcm(keys.key, nonce, top).encrypt(plain));
	const mask = ecb(keys.head, { disablePadding: true }).encrypt(out.slice(empty, empty + 16));
	out[0]! ^= mask[0]! & 15;
	for (let i = 0; i < 4; i++) out[empty - 4 + i]! ^= mask[1 + i]!;
	return out;
}

/** One blue pixel. */
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==';
const base64 = (data: string) => text(atob(data));

export function samplePcap(): File {
	const net = new Recorder();
	const nobody: Host = { mac: laptop.mac, ip: '0.0.0.0' };
	const everybody: Host = { mac: Array<number>(6).fill(255), ip: '255.255.255.255' };
	const bytesOf = (ip: string) => keyBytes(parseAddress(ip)!);

	// The laptop joins the network.
	const dhcp = (op: number, type: number, yours: string, ...options: Uint8Array[]) => join([op, 1, 6, 0], four(0x3a7c1e55), new Uint8Array(8), bytesOf(yours), new Uint8Array(8), laptop.mac, new Uint8Array(10 + 64 + 128), [0x63, 0x82, 0x53, 0x63, 53, 1, type], ...options, [255]);
	const option = (code: number, data: ArrayLike<number>) => join([code], sized(1, data));
	const own = [option(12, text('Annas-Laptop')), option(60, text('MSFT 5.0'))];
	const given = [option(54, bytesOf(router.ip)), option(51, four(86_400)), option(1, [255, 255, 255, 0]), option(3, bytesOf(router.ip)), option(6, bytesOf(router.ip)), option(15, text('office.example'))];
	net.udp(0, nobody, everybody, 68, 67, dhcp(1, 1, '0.0.0.0', ...own));
	net.udp(0.021, router, { ...everybody }, 67, 68, dhcp(2, 2, laptop.ip, ...given));
	net.udp(0.024, nobody, everybody, 68, 67, dhcp(1, 3, '0.0.0.0', option(50, bytesOf(laptop.ip)), option(54, bytesOf(router.ip)), ...own));
	net.udp(0.039, router, { ...everybody }, 67, 68, dhcp(2, 5, laptop.ip, ...given));
	net.arp(0.45, 1, laptop, router);
	net.arp(0.4512, 2, router, laptop);

	let id = 4100;
	const ask = (time: number, from: Host, host: string, answers: string[], type = 1, code = 0) => {
		const port = 50_000 + (++id % 9000);
		net.udp(time, from, router, port, 53, dns(id, host, type));
		net.udp(time + 0.014, router, from, 53, port, dns(id, host, type, answers.map(bytesOf), code));
	};

	// A web page over TLS 1.3.
	ask(1, laptop, 'www.example.com', [web.ip]);
	ask(1.001, laptop, 'www.example.com', ['2001:db8::10'], 28);
	new Connection(net, 1.03, [laptop, web], [51_204, 443])
		.say(0, record(22, 1, clientHello('www.example.com', 4, 'h2', 3)))
		.say(1, join(record(22, 3, serverHello(false, 9)), record(20, 3, [1]), record(23, 3, noise(2100, 12))))
		.say(0, join(record(20, 3, [1]), record(23, 3, noise(69, 13))))
		.say(0, record(23, 3, noise(420, 14)))
		.say(1, record(23, 3, noise(12_400, 15)))
		.wait(2)
		.say(0, record(23, 3, noise(180, 16)))
		.say(1, record(23, 3, noise(5300, 17)))
		.close();

	// The file server, which still talks without encryption.
	ask(4, laptop, 'files.example', [files.ip]);
	net.arp(4.016, 1, laptop, files);
	net.arp(4.0163, 2, files, laptop);
	const agent = 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)\r\n';
	const answer = (status: string, type: string, body: Uint8Array | string, more = '') => join(text(`HTTP/1.1 ${status}\r\nServer: files\r\nContent-Type: ${type}\r\nContent-Length: ${body.length}\r\n${more}\r\n`), typeof body === 'string' ? text(body) : body);
	new Connection(net, 4.02, [laptop, files], [51_210, 80])
		.say(0, `GET / HTTP/1.1\r\nHost: files.example\r\n${agent}Accept: text/html\r\n\r\n`)
		.say(1, answer('200 OK', 'text/html', '<!doctype html><title>Files</title><img src="/logo.png" alt=""><h1>Files of the office</h1><p>Please sign in.</p>\n'))
		.say(0, `GET /logo.png HTTP/1.1\r\nHost: files.example\r\n${agent}\r\n`)
		.say(1, answer('200 OK', 'image/png', base64(PICTURE)))
		.say(0, `GET /news HTTP/1.1\r\nHost: files.example\r\n${agent}\r\n`)
		.say(1, answer('404 Not Found', 'text/html', '<h1>Not found</h1>\n'))
		.wait(6)
		.say(0, `POST /sign-in HTTP/1.1\r\nHost: files.example\r\n${agent}Content-Type: application/x-www-form-urlencoded\r\nContent-Length: 30\r\n\r\nuser=anna&password=only-sample`)
		.say(1, answer('303 See Other', 'text/plain', '', 'Location: /folders\r\n'))
		.close();
	new Connection(net, 14, [laptop, files], [51_218, 21])
		.say(1, '220 FTP server ready\r\n')
		.say(0, 'USER anna\r\n')
		.say(1, '331 Password required\r\n')
		.say(0, 'PASS only-sample\r\n')
		.say(1, '230 Logged in\r\n')
		.say(0, 'QUIT\r\n')
		.say(1, '221 Goodbye\r\n')
		.close();
	new Connection(net, 18, [laptop, files], [51_222, 8443])
		.say(0, record(22, 1, clientHello('files.example', 1, '', 21)))
		.say(1, join(record(22, 1, serverHello(true, 24)), record(22, 1, handshake(11, sized(3, sized(3, base64(CERTIFICATE))))), record(22, 1, handshake(14))))
		.say(0, join(record(22, 1, handshake(16, sized(2, noise(256, 25)))), record(20, 1, [1]), record(22, 1, noise(48, 26))))
		.say(1, join(record(20, 1, [1]), record(22, 1, noise(48, 27))))
		.say(0, record(23, 1, noise(208, 28)))
		.say(1, record(23, 1, noise(1600, 29)))
		.close();

	// A phone opens the same page over QUIC.
	ask(21, phone, 'www.example.com', [web.ip]);
	net.udp(21.03, phone, web, 49_733, 443, quicInitial(clientHello('www.example.com', 4, 'h3', 41)));
	for (let i = 0; i < 9; i++) net.udp(21.05 + i * 0.006, i % 3 ? web : phone, i % 3 ? phone : web, i % 3 ? 443 : 49_733, i % 3 ? 49_733 : 443, join([0x43], noise(i % 3 ? 1180 : 46, 50 + i)));

	// The printer says its name.
	const group: Host = { mac: [1, 0, 0x5e, 0, 0, 0xfb], ip: '224.0.0.251' };
	for (const time of [25, 26]) net.udp(time, printer, group, 5353, 5353, dns(0, 'Office-Printer.local', 1, [bytesOf(printer.ip)], 0, true));
	net.udp(25.2, printer, group, 5353, 5353, dns(0, '_ipp._tcp.local', 12, [name('Office Printer._ipp._tcp.local')], 0, true));

	// A device nobody knows looks for open doors.
	net.arp(40, 1, stranger, files);
	net.arp(40.0004, 2, files, stranger);
	const open = [21, 80, 445, 8443];
	[21, 22, 23, 25, 53, 80, 110, 111, 135, 139, 143, 161, 389, 443, 445, 465, 514, 587, 631, 993, 995, 1433, 1521, 2049, 3000, 3306, 3389, 5000, 5432, 5900, 6379, 8000, 8080, 8443, 9000, 9200, 11_211, 27_017].forEach((port, i) => {
		const time = 40.1 + i * 0.021;
		const [from, seq] = [41_000 + i, 9_000_000 + i * 4099];
		net.tcp(time, stranger, files, from, port, 2, seq, 0, [], [2, 4, 5, 0xb4]);
		const answers = open.includes(port);
		net.tcp(time + 0.0004, files, stranger, port, from, answers ? 18 : 20, answers ? 7_000_000 + i : 0, seq + 1);
		if (answers) net.tcp(time + 0.0008, stranger, files, from, port, 4, seq + 1, 0);
	});
	// Then it says that it's the router.
	for (const time of [52, 54, 56, 58]) net.arp(time, 2, stranger, laptop, router.ip);
	net.arp(55, 1, laptop, router);
	net.arp(55.0006, 2, router, laptop);

	// Names that don't exist, and a sensor that reports every half a minute.
	for (let i = 0; i < 12; i++) ask(62 + i * 0.3, laptop, `${['wiki', 'intranet', 'mail', 'printer', 'calendar', 'backup'][i % 6]}${i < 6 ? '' : i}.office.example`, [], 1, 3);
	ask(69, sensor, 'weather.example.net', [cloud.ip]);
	for (let i = 0; i < 13; i++)
		new Connection(net, 70 + i * 30 + (i % 3) * 0.2, [sensor, cloud], [42_100 + i, 8883])
			.say(0, record(23, 3, noise(96, 90 + i)))
			.say(1, record(23, 3, noise(40, 120 + i)))
			.close();
	return new File([net.end()], 'sample-office.pcap', { type: 'application/vnd.tcpdump.pcap' });
}
