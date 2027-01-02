import { describe, expect, it } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { blocksOf, classOf, CLOUDS, factsOf, fit, halvingsOf, kindOf, lastOf, maskOf, merge, networkOf, overlapsIn, readAddress, readList, readNeeds, readNetwork, reverseZone, showAddress, showNetwork, showWhole, sizeOf, split } from '../src/lib/subnet';

const network = (text: string) => readNetwork(text).network;
const show = (text: string) => showNetwork(network(text));
const merged = (...lines: string[]) => merge(readList(lines.join('\n'))).flatMap(blocksOf).map(showNetwork);

describe('networks', () => {
	// As Python's ipaddress has them. 20,000 random ones of both kinds agree as well.
	it.each([
		['192.168.1.10/24', '192.168.1.0/24', '192.168.1.255', 256n, '255.255.255.0'],
		['10.20.30.40/13', '10.16.0.0/13', '10.23.255.255', 524288n, '255.248.0.0'],
		['172.16.5.9/30', '172.16.5.8/30', '172.16.5.11', 4n, '255.255.255.252'],
		['0.0.0.0/0', '0.0.0.0/0', '255.255.255.255', 2n ** 32n, '0.0.0.0'],
		['2001:db8:abcd:12::5/61', '2001:db8:abcd:10::/61', '2001:db8:abcd:17:ffff:ffff:ffff:ffff', 147573952589676412928n, ''],
		['::/0', '::/0', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 2n ** 128n, '']
	])('%s', (text, own, last, size, mask) => {
		const found = network(text);
		expect([showNetwork(found), showAddress(found.family, lastOf(found)), sizeOf(found)]).toEqual([own, last, size]);
		if (mask) expect(showAddress(4, maskOf(found.prefix))).toBe(mask);
	});

	it('reads masks, routers’ masks and single addresses', () => {
		expect(show('192.168.1.10 255.255.255.0')).toBe('192.168.1.0/24');
		expect(show('192.168.1.10/255.255.255.192')).toBe('192.168.1.0/26');
		expect(show('10.1.2.3 0.0.255.255')).toBe('10.1.0.0/16');
		expect(show('0.0.0.0/0.0.0.0')).toBe('0.0.0.0/0');
		expect(show('10.1.2.3')).toBe('10.1.2.3/32');
		expect(show('[2001:DB8::1]')).toBe('2001:db8::1/128');
		expect(show('fe80::1%eth0/64')).toBe('fe80::/64');
	});

	it('writes IPv6 as RFC 5952 wants it', () => {
		const same = (text: string) => showAddress(6, readAddress(text).value);
		expect(same('2001:0DB8:0:0:1:0:0:1')).toBe('2001:db8::1:0:0:1');
		expect(same('2001:db8:0:1:1:1:1:1')).toBe('2001:db8:0:1:1:1:1:1');
		expect(same('1:0:0:2:0:0:0:3')).toBe('1:0:0:2::3');
		expect(same('0:0:0:0:0:0:0:0')).toBe('::');
		expect(same('::ffff:1.2.3.4')).toBe('::ffff:1.2.3.4');
		expect(showWhole(readAddress('::1').value)).toBe('0000:0000:0000:0000:0000:0000:0000:0001');
	});

	it.each(['', '1.2.3', '1.2.3.4.5', '256.1.1.1', '192.168.01.1', '10.0.0.0/33', '::/129', '1:2:3', '1::2::3', '1:2:3:4:5:6:7:8:9', '12345::', '10.0.0.0/255.0.255.0', '10.0.0.0/-1', 'example.com', '::1.2.3.4.5'])('refuses “%s”', (text) =>
		expect(() => readNetwork(text)).toThrow()
	);

	it('knows special addresses, and networks that reach beyond them', () => {
		const kind = (text: string) => renderMessage(kindOf(network(text)).kind);
		expect(['10.1.2.3/8', '172.31.0.0/16', '172.32.0.0/16', '100.64.1.1', '127.0.0.1', '224.0.0.5', '255.255.255.255', '8.8.8.8', '192.0.0.0/8'].map(kind)).toEqual([
			'Private', 'Private', 'Public', 'Shared by a provider’s customers (CGNAT)', 'This device itself (loopback)', 'To many devices at once (multicast)', 'To every device nearby (broadcast)', 'Public', 'Several kinds'
		]);
		expect(['fd12::/48', 'fe80::1', '2001:db8::/48', '2606:4700::1111', '4000::1', '::1'].map(kind)).toEqual(['Private (unique local)', 'Only on one cable or Wi-Fi (link-local)', 'For examples in documents', 'Public', 'Reserved', 'This device itself (loopback)']);
		expect(['9.9.9.9', '150.0.0.1', '200.0.0.1', '230.0.0.1', '250.0.0.1'].map((text) => classOf(network(text)))).toEqual(['A', 'B', 'C', 'D', 'E']);
		expect(reverseZone(network('192.168.1.0/24'))).toBe('1.168.192.in-addr.arpa');
		expect(reverseZone(network('2001:db8::/32'))).toBe('8.b.d.0.1.0.0.2.ip6.arpa');
		expect(reverseZone(network('192.168.1.0/25'))).toBe('');
	});

	it('counts what’s left for devices, also where a cloud keeps some', () => {
		const range = (text: string, cloud?: string) => {
			const { first, last, usable } = factsOf(network(text), cloud ? CLOUDS[cloud] : undefined);
			return usable ? [showAddress(network(text).family, first), showAddress(network(text).family, last), usable] : usable;
		};
		expect(range('192.168.1.0/24')).toEqual(['192.168.1.1', '192.168.1.254', 254n]);
		// A link between two devices, and a single address (RFC 3021).
		expect(range('10.0.0.6/31')).toEqual(['10.0.0.6', '10.0.0.7', 2n]);
		expect(range('10.0.0.6/32')).toEqual(['10.0.0.6', '10.0.0.6', 1n]);
		expect(range('2001:db8::/64')).toEqual(['2001:db8::', '2001:db8::ffff:ffff:ffff:ffff', 2n ** 64n]);
		expect(range('10.0.0.0/24', 'aws')).toEqual(['10.0.0.4', '10.0.0.254', 251n]);
		expect(range('10.1.2.0/24', 'google')).toEqual(['10.1.2.2', '10.1.2.253', 252n]);
		expect(range('10.0.0.0/30', 'azure')).toBe(0n);
		expect(factsOf(network('10.0.0.0/30'), CLOUDS.azure).allowed).toEqual([2, 29]);
		expect(factsOf(network('10.0.0.0/24'), CLOUDS.aws).taken.map((address) => showAddress(4, address))).toEqual(['10.0.0.0', '10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.255']);
	});
});

describe('splitting', () => {
	it('makes equal parts', () => {
		expect(split(network('10.0.0.0/8'), 10, 4).map(showNetwork)).toEqual(['10.0.0.0/10', '10.64.0.0/10', '10.128.0.0/10', '10.192.0.0/10']);
		expect(showNetwork(split(network('2001:db8::/48'), 64, 65536).at(-1)!)).toBe('2001:db8:0:ffff::/64');
	});

	it('gives each part the room it needs, without gaps or overlaps', () => {
		const plan = fit(network('192.168.1.0/24'), readNeeds('Office 50, Guests: 20; 10\nFloor 2: 100'));
		expect('parts' in plan && plan.parts.map((part) => `${part.name} ${part.devices} ${showNetwork(part.network)}`)).toEqual(['Floor 2 100 192.168.1.0/25', 'Office 50 192.168.1.128/26', 'Guests 20 192.168.1.192/27', ' 10 192.168.1.224/28']);
		expect('free' in plan && plan.free.map(showNetwork)).toEqual(['192.168.1.240/28']);
		expect(fit(network('192.168.1.0/24'), readNeeds('200, 100'))).toEqual({ needed: 23 });
		// 30 devices fill a /27 exactly. A cloud keeps five addresses, so there it takes a /26.
		const size = (cloud?: string) => {
			const found = fit(network('10.0.0.0/16'), readNeeds('30'), cloud ? CLOUDS[cloud] : undefined);
			return 'parts' in found && found.parts[0]!.network.prefix;
		};
		expect([size(), size('aws'), size('google')]).toEqual([27, 26, 26]);
		expect(() => readNeeds('Office')).toThrow();
		const needs = (text: string) => readNeeds(text).map(({ name, devices }) => `${name || '-'} ${devices}`);
		expect(needs('1st floor 50, 2nd floor 30')).toEqual(['1st floor 50', '2nd floor 30']);
		expect(needs('2nd floor room 3: 50, 20 on floor 4')).toEqual(['2nd floor room 3 50', 'on floor 4 20']);
		expect(needs('Office 1,500, Guests 200')).toEqual(['Office 1500', 'Guests 200']);
		expect(needs('1,500\n200')).toEqual(['- 1500', '- 200']);
		expect(needs('100,200,300')).toEqual(['- 100', '- 200', '- 300']);
		expect(needs('50pcs, Floor 2: 20')).toEqual(['pcs 50', 'Floor 2 20']);
		// Parts that a cloud wouldn't take aren't offered.
		expect(halvingsOf(network('10.0.0.0/24'), CLOUDS.aws)).toEqual([1, 2, 3, 4]);
		expect(halvingsOf(network('10.0.0.0/24'))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(halvingsOf(network('2001:db8::/56'), CLOUDS.aws)).toEqual([4, 8]);
		expect(halvingsOf(network('2001:db8::/56'), CLOUDS.azure)).toEqual([8]);
		expect(halvingsOf(network('10.0.0.0/28'), CLOUDS.aws)).toEqual([]);
	});
});

describe('ranges and lists', () => {
	it('covers a range exactly, as Python does', () => {
		expect(merged('10.0.0.5 - 10.0.1.20')).toEqual(['10.0.0.5/32', '10.0.0.6/31', '10.0.0.8/29', '10.0.0.16/28', '10.0.0.32/27', '10.0.0.64/26', '10.0.0.128/25', '10.0.1.0/28', '10.0.1.16/30', '10.0.1.20/32']);
		expect(merged('10.0.0.5-20')).toEqual(merged('10.0.0.5 to 10.0.0.20'));
		expect(merged('2001:db8::fffe – 2001:db8::1:3')).toEqual(['2001:db8::fffe/127', '2001:db8::1:0/126']);
		expect(merged('0.0.0.0 - 255.255.255.255')).toEqual(['0.0.0.0/0']);
		expect(readList('10.0.0.0/24 10.0.1.0/24  2001:db8::/32 2001:db9::/32, 10.0.2.0/24 Guests').map((item) => item.text)).toEqual(['10.0.0.0/24', '10.0.1.0/24', '2001:db8::/32', '2001:db9::/32', '10.0.2.0/24 Guests']);
		expect(merged('192.168.1.10 255.255.255.0')).toEqual(['192.168.1.0/24']);
		expect(() => readList('10.0.0.9 - 10.0.0.1')).toThrow();
		expect(() => readList('10.0.0.9 - ::1')).toThrow();
	});

	it('merges neighbours and what lies inside others', () => {
		expect(merged('10.0.0.0/25', '10.0.0.128/25', '10.0.1.0/24', '10.0.4.0/24', '10.0.1.64/26', '2001:db8::/33', '2001:db8:8000::/33')).toEqual(['10.0.0.0/23', '10.0.4.0/24', '2001:db8::/32']);
	});

	it('finds what overlaps, and how', () => {
		const how = (...lines: string[]) => overlapsIn(readList(lines.join('\n'))).map(({ a, b, how }) => `${a.text} ${how} ${b.text}`);
		expect(how('10.0.0.0/16', '10.0.5.0/24', '10.1.0.0/16', '10.0.255.0 - 10.1.0.9', '10.1.0.0/16')).toEqual([
			'10.0.0.0/16 inside 10.0.5.0/24', '10.0.0.0/16 part 10.0.255.0 - 10.1.0.9', '10.0.255.0 - 10.1.0.9 part 10.1.0.0/16', '10.0.255.0 - 10.1.0.9 part 10.1.0.0/16', '10.1.0.0/16 same 10.1.0.0/16'
		]);
		expect(how('10.0.0.0/24', '10.0.1.0/24', '::a00:0/120')).toEqual([]);
	});

	it('copes with long lists', () => {
		const lines = Array.from({ length: 5000 }, (_, i) => `10.${i >> 8}.${i & 255}.0/24`);
		// 4096 + 512 + 256 + 128 + 8
		expect(merged(...lines)).toEqual(['10.0.0.0/12', '10.16.0.0/15', '10.18.0.0/16', '10.19.0.0/17', '10.19.128.0/21']);
		expect(() => readList([...lines, '::1'].join('\n'))).toThrow();
		expect(overlapsIn(readList(Array(5000).fill('10.0.0.0/8').join('\n')))).toHaveLength(200);
	});
});
