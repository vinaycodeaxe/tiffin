import { describe, expect, it } from 'vitest';
import {
	addDuration,
	dayOfYear,
	difference,
	epochToNs,
	excelSerial,
	guessUnit,
	isoWeek,
	nsToEpoch,
	parseInstant,
	toIso,
	toRfc2822,
	wallToInstant
} from '../src/lib/datetime';
import { describeCron, nextRuns, parseCron } from '../src/lib/cron';
import { bitLength, bitsOf, fits, flipBit, groupDigits, parseInteger, smallestWidth, toBase, toSigned, toUnsigned } from '../src/lib/bases';
import { inferModel, jsonToTypes, printModel } from '../src/lib/json-types';
import { checkXml, formatCode, formatXml, minifyCode, minifyHtml, minifySql, minifyXml } from '../src/lib/format';
import { staticPreview } from '../src/lib/static-preview';

const iso = (input: string, zone = 'UTC', out = 'UTC') => {
	const p = parseInstant(input, { zone });
	return p ? toIso(p.ns, out) : null;
};

describe('timestamps', () => {
	it('detects seconds, milliseconds, microseconds and nanoseconds exactly', () => {
		expect(guessUnit('1700000000')).toBe('s');
		expect(guessUnit('1700000000000')).toBe('ms');
		expect(iso('1700000000')).toBe('2023-11-14T22:13:20.000Z');
		expect(iso('1700000000123')).toBe('2023-11-14T22:13:20.123Z');
		expect(iso('1700000000123456')).toBe('2023-11-14T22:13:20.123456Z');
		expect(iso('1700000000123456789')).toBe('2023-11-14T22:13:20.123456789Z');
		expect(iso('1700000000.5')).toBe('2023-11-14T22:13:20.500Z');
		expect(iso('1 700 000 000')).toBe('2023-11-14T22:13:20.000Z');
		expect(toIso(parseInstant('-1', { unit: 's', zone: 'UTC' })!.ns)).toBe('1969-12-31T23:59:59.000Z');
		expect(epochToNs('1.5', 's')).toBe(1_500_000_000n);
		expect(nsToEpoch(1_500_000_000n, 's')).toBe('1.5');
		expect(nsToEpoch(-1_500_000_000n, 's')).toBe('-1.5');
		expect(nsToEpoch(1_700_000_000_123_456_789n, 'ms')).toBe('1700000000123.456789');
	});

	it('reads ISO 8601 and RFC 2822, using the chosen zone when no offset is given', () => {
		expect(iso('2024-02-29 12:00', 'Asia/Kolkata')).toBe('2024-02-29T06:30:00.000Z');
		expect(iso('2024-02-29 12:00', 'Asia/Kolkata', 'Asia/Kolkata')).toBe('2024-02-29T12:00:00.000+05:30');
		expect(iso('2023-11-14T22:13:20+05:30')).toBe('2023-11-14T16:43:20.000Z');
		expect(iso('2024-02-30')).toBeNull();
		expect(iso('yesterday-ish')).toBeNull();
		const rfc = parseInstant('Tue, 14 Nov 2023 22:13:20 +0000', { zone: 'UTC' })!;
		expect(rfc.as).toBe('RFC 2822');
		expect(rfc.ns).toBe(1_700_000_000_000_000_000n);
	});

	it('handles daylight-saving gaps and repeats', () => {
		const gap = parseInstant('2024-03-10 02:30', { zone: 'America/New_York' })!;
		expect(gap.gap).toBe(true);
		expect(toIso(gap.ns, 'America/New_York')).toBe('2024-03-10T03:30:00.000-04:00');
		const twice = parseInstant('2024-11-03 01:30', { zone: 'America/New_York' })!;
		expect(toIso(twice.ns, 'America/New_York')).toBe('2024-11-03T01:30:00.000-04:00');
		expect(wallToInstant(Date.UTC(2024, 6, 1, 12), 'Europe/London')).toEqual({ ms: Date.UTC(2024, 6, 1, 11), gap: false });
	});

	it('formats RFC 2822, ISO weeks, day of year and Excel serials', () => {
		expect(toRfc2822(1_700_000_000_000, 'UTC')).toBe('Tue, 14 Nov 2023 22:13:20 +0000');
		expect(toRfc2822(1_700_000_000_000, 'Asia/Kolkata')).toBe('Wed, 15 Nov 2023 03:43:20 +0530');
		expect(isoWeek(2021, 1, 3)).toEqual([2020, 53, 7]);
		expect(isoWeek(2024, 12, 30)).toEqual([2025, 1, 1]);
		expect(dayOfYear(2024, 3, 1)).toBe(61);
		expect(excelSerial(Date.UTC(2024, 0, 1))).toBe(45292);
	});

	it('measures calendar differences and adds durations', () => {
		const d = difference(Date.UTC(2024, 0, 31), Date.UTC(2024, 2, 1));
		expect([d.years, d.months, d.days, d.totalDays, d.weekdays]).toEqual([0, 1, 1, 30, 22]);
		const q = difference(Date.UTC(2024, 0, 1), Date.UTC(2024, 2, 1));
		expect([q.years, q.months, q.days, q.totalDays, q.weekdays]).toEqual([0, 2, 0, 60, 44]);
		const e = difference(Date.UTC(2020, 1, 29, 10), Date.UTC(2021, 1, 28, 9));
		expect([e.years, e.months, e.days, e.hours]).toEqual([0, 11, 29, 23]);
		expect(difference(Date.UTC(2024, 0, 2), Date.UTC(2024, 0, 1)).sign).toBe(-1);
		expect(new Date(addDuration(Date.UTC(2024, 0, 31), 1, 'months')).toISOString()).toBe('2024-02-29T00:00:00.000Z');
		// "1 day" across the US clock change keeps 12:00 on the wall clock.
		expect(new Date(addDuration(Date.UTC(2024, 2, 9, 17), 1, 'days', 'America/New_York')).toISOString()).toBe('2024-03-10T16:00:00.000Z');
	});
});

describe('cron', () => {
	const say = (e: string) => describeCron(parseCron(e));
	it('explains schedules in plain English', () => {
		expect(say('*/15 * * * *')).toBe('Every 15 minutes');
		expect(say('* * * * *')).toBe('Every minute');
		expect(say('0 9 * * 1-5')).toBe('At 09:00, Monday through Friday');
		expect(say('30 9 * * MON')).toBe('At 09:30, on Monday');
		expect(say('0 9,18 * * *')).toBe('At 09:00 and 18:00');
		expect(say('0 */2 * * *')).toBe('At minute 0 past every 2nd hour');
		expect(say('*/15 9-17 * * *')).toBe('Every 15 minutes, between 09:00 and 17:59');
		expect(say('0 0 1 * *')).toBe('At 00:00, on day 1 of the month');
		expect(say('0 18 L * *')).toBe('At 18:00, on the last day of the month');
		expect(say('0 10 * * 5L')).toBe('At 10:00, on the last Friday of the month');
		expect(say('0 10 * * 1#2')).toBe('At 10:00, on the 2nd Monday of the month');
		expect(say('0 0 1 */3 *')).toBe('At 00:00, on day 1 of the month, every 3 months');
		expect(say('0 12 1 * 1')).toBe('At 12:00, on day 1 of the month, or on Monday');
		expect(say('*/30 * * * * *')).toBe('Every 30 seconds');
		expect(say('15 30 9 * * *')).toBe('At 09:30:15');
		expect(say('@daily')).toBe('At 00:00');
		expect(say('@reboot')).toBe('Once, when the system starts up');
		expect(parseCron('0 0 * * FRI-MON').dow.values).toEqual([0, 1, 5, 6]);
	});

	it('gives friendly errors', () => {
		expect(() => parseCron('60 * * * *')).toThrow(/Minute 60 is out of range/);
		expect(() => parseCron('* * * *')).toThrow(/Expected 5 fields/);
		expect(() => parseCron('0 0 * JANN *')).toThrow(/isn't a valid month/);
		expect(() => parseCron('*/0 * * * *')).toThrow(/at least 1/);
		expect(() => parseCron('@sometimes')).toThrow(/Unknown shortcut/);
		expect(() => parseCron('')).toThrow(/Type a cron expression/);
	});

	it('lists the next runs in a time zone', () => {
		const at = (e: string, from: string, n: number, zone = 'UTC') => nextRuns(parseCron(e), new Date(from), n, zone).map((d) => d.toISOString());
		expect(at('0 9 * * 1-5', '2024-03-08T10:00:00Z', 3)).toEqual(['2024-03-11T09:00:00.000Z', '2024-03-12T09:00:00.000Z', '2024-03-13T09:00:00.000Z']);
		expect(at('0 9 * * *', '2024-03-08T00:00:00Z', 1, 'Asia/Kolkata')).toEqual(['2024-03-08T03:30:00.000Z']);
		expect(at('30 2 * * *', '2024-03-09T12:00:00Z', 2, 'America/New_York')).toEqual(['2024-03-11T06:30:00.000Z', '2024-03-12T06:30:00.000Z']);
		expect(at('0 0 30 2 *', '2024-01-01T00:00:00Z', 3)).toEqual([]);
		expect(at('0 18 L * *', '2024-02-01T00:00:00Z', 2)).toEqual(['2024-02-29T18:00:00.000Z', '2024-03-31T18:00:00.000Z']);
		expect(at('0 10 * * 1#2', '2024-03-01T00:00:00Z', 1)).toEqual(['2024-03-11T10:00:00.000Z']);
		expect(at('0 9 15W * *', '2024-06-01T00:00:00Z', 1)).toEqual(['2024-06-14T09:00:00.000Z']);
		expect(at('0 9 LW * *', '2024-08-01T00:00:00Z', 1)).toEqual(['2024-08-30T09:00:00.000Z']);
		expect(at('15 30 9 * * *', '2024-01-01T00:00:00Z', 1)).toEqual(['2024-01-01T09:30:15.000Z']);
		expect(nextRuns(parseCron('@reboot'), new Date(), 3, 'UTC')).toEqual([]);
	});
});

describe('number bases', () => {
	it('parses any base with prefixes and separators', () => {
		const v = (s: string, b?: number) => {
			const r = parseInteger(s, b ?? 'auto');
			return r.ok ? r.value : r.error;
		};
		expect(v('0xff')).toBe(255n);
		expect(v('ff')).toMatch(/Letters need a base/);
		expect(v('ff', 16)).toBe(255n);
		expect(v('0b1010')).toBe(10n);
		expect(v('0o17')).toBe(15n);
		expect(v('1_000_000')).toBe(1_000_000n);
		expect(v('1,000')).toBe(1000n);
		expect(v('-42')).toBe(-42n);
		expect(v('12', 2)).toMatch(/isn't a binary digit/);
		expect(v('zz', 36)).toBe(1295n);
		expect(v('123456789012345678901234567890')).toBe(123456789012345678901234567890n);
		expect(v('')).toMatch(/Type a number/);
	});

	it('converts, groups and works with two’s complement', () => {
		expect(toBase(255n, 16, true)).toBe('FF');
		expect(toBase(-255n, 2)).toBe('-11111111');
		expect(groupDigits('11110000', 4)).toBe('1111 0000');
		expect(groupDigits('1234567', 3, ',')).toBe('1,234,567');
		expect(groupDigits('-1234', 3, ',')).toBe('-1,234');
		expect(toUnsigned(-1n, 8)).toBe(255n);
		expect(toSigned(255n, 8)).toBe(-1n);
		expect(toSigned(127n, 8)).toBe(127n);
		expect(toSigned(128n, 8)).toBe(-128n);
		expect(fits(128n, 8, true)).toBe(false);
		expect(fits(-128n, 8, true)).toBe(true);
		expect(fits(255n, 8, false)).toBe(true);
		expect(smallestWidth(300n, false)).toBe(16);
		expect(smallestWidth(-129n, true)).toBe(16);
		expect(bitLength(255n)).toBe(8);
		expect(bitsOf(5n, 4)).toEqual([0, 1, 0, 1]);
		expect(flipBit(5n, 1)).toBe(7n);
	});
});

describe('JSON to types', () => {
	const sample = JSON.stringify([
		{ id: 1, name: 'A', tags: ['x'], price: 9.5, address: { city: 'Pune' }, note: null, 'first-name': 'Ann' },
		{ id: 2, name: 'B', tags: [], price: 10, address: { city: 'Delhi', zip: '110001' }, note: 'hi', 'first-name': 'Bo' }
	]);

	it('infers optional, nullable and nested types for TypeScript', () => {
		expect(jsonToTypes(sample, 'typescript', 'Order')).toBe(
			[
				'export type Order = OrderItem[];',
				'',
				'export interface OrderItem {',
				'\tid: number;',
				'\tname: string;',
				'\ttags: string[];',
				'\tprice: number;',
				'\taddress: Address;',
				'\tnote: string | null;',
				'\t"first-name": string;',
				'}',
				'',
				'export interface Address {',
				'\tcity: string;',
				'\tzip?: string;',
				'}',
				''
			].join('\n')
		);
	});

	it('prints Zod, JSON Schema, Go, Python, Rust, Kotlin, Swift and C#', () => {
		const model = inferModel(sample, 'Order').model;
		const zod = printModel(model, 'zod');
		expect(zod).toContain('zip: z.string().optional(),');
		expect(zod).toContain('note: z.string().nullable(),');
		expect(zod).toContain('id: z.number().int(),');
		expect(zod.indexOf('AddressSchema = ')).toBeLessThan(zod.indexOf('OrderItemSchema = '));
		expect(zod).toContain('export const OrderSchema = z.array(OrderItemSchema);');

		const schema = JSON.parse(printModel(model, 'json-schema'));
		expect(schema).toMatchObject({ title: 'Order', type: 'array', items: { $ref: '#/$defs/OrderItem' } });
		expect(schema.$defs.OrderItem.properties.note).toEqual({ type: ['string', 'null'] });
		expect(schema.$defs.Address.required).toEqual(['city']);

		const go = printModel(model, 'go');
		expect(go).toContain('type Order []OrderItem');
		expect(go).toMatch(/ID\s+int64\s+`json:"id"`/);
		expect(go).toMatch(/Zip\s+\*string\s+`json:"zip,omitempty"`/);
		expect(go).toMatch(/FirstName\s+string\s+`json:"first-name"`/);
		// A tag is a string within a string, and one in backquotes can't have any in it.
		const odd = printModel(inferModel(JSON.stringify({ 'a\\b': 1, 'say "hi"': 1, 'c`d': 1 })).model, 'go');
		expect(odd).toContain('`json:"a\\\\b"`');
		expect(odd).toContain('`json:"say \\"hi\\""`');
		expect(odd).toContain('"json:\\"c`d\\""');

		const py = printModel(model, 'python');
		expect(py).toContain('from pydantic import BaseModel, Field, RootModel');
		expect(py).toContain('    zip: Optional[str] = None');
		expect(py).toContain('    note: Optional[str]');
		expect(py).toContain('    first_name: str = Field(alias="first-name")');
		expect(py).toContain('class Order(RootModel[list[OrderItem]]):');

		const rs = printModel(model, 'rust');
		expect(rs).toContain('pub note: Option<String>,');
		expect(rs).toContain('#[serde(rename = "first-name")]');
		expect(rs).toContain('pub type Order = Vec<OrderItem>;');

		expect(printModel(model, 'kotlin')).toContain('val zip: String? = null,');
		const swift = printModel(model, 'swift');
		expect(swift).toContain('let zip: String?');
		expect(swift).toContain('case firstName = "first-name"');
		const cs = printModel(model, 'csharp');
		expect(cs).toContain('public required long Id { get; set; }');
		expect(cs).toContain('public string? Zip { get; set; }');
	});

	it('merges JSON Lines and reuses identical shapes', () => {
		const lines = '{"a":1}\n{"a":2,"b":"x"}';
		const r = inferModel(lines, 'Event');
		expect(r.samples).toBe(2);
		expect(printModel(r.model, 'typescript')).toContain('b?: string;');
		const same = printModel(inferModel('{"billing":{"line":"x"},"shipping":{"line":"y"}}').model, 'typescript');
		expect(same).toContain('billing: Billing;');
		expect(same).toContain('shipping: Billing;');
		expect(() => inferModel('{nope')).toThrow();
	});
});

describe('formatting and minifying', () => {
	it('formats with Prettier and sql-formatter', { timeout: 30_000 }, async () => {
		expect(await formatCode('javascript', 'const a={b:1}')).toBe('const a = { b: 1 };\n');
		expect(await formatCode('typescript', 'let x:number=1')).toBe('let x: number = 1;\n');
		expect(await formatCode('css', 'a{color:red;margin:0}')).toBe('a {\n  color: red;\n  margin: 0;\n}\n');
		expect(await formatCode('json', '{"a":[1,2]}')).toBe('{ "a": [1, 2] }\n');
		expect(await formatCode('yaml', 'a:   1\nb:\n    - x')).toBe('a: 1\nb:\n  - x\n');
		expect(await formatCode('sql', 'select a,b from t where x=1')).toBe('SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  x = 1\n');
		expect(await formatCode('sql', 'select id,name from users where id=1 and active=true order by name')).toBe(
			'SELECT\n  id,\n  name\nFROM\n  users\nWHERE\n  id = 1\n  AND active = TRUE\nORDER BY\n  name\n'
		);
		await expect(formatCode('javascript', 'const = ;')).rejects.toMatchObject({ name: 'CodeError', line: 1 });
	});

	it('minifies JavaScript, CSS, JSON and SQL', { timeout: 30_000 }, async () => {
		const js = await minifyCode('javascript', 'function add(first, second) {\n  return first + second;\n}\nconsole.log(add(1, 2));\n');
		expect(js).toContain('console.log(');
		expect(js).not.toContain('first');
		expect(await minifyCode('css', 'a { color : red ; }  b{margin:0px}')).toBe('a{color:red}b{margin:0}');
		expect(await minifyCode('css', 'a { color: #ff0000; margin: 0px }')).toBe('a{color:red;margin:0}');
		expect(await minifyCode('json', '{ "a" : [ 1, 2 ] }')).toBe('{"a":[1,2]}');
		await expect(minifyCode('json', '{"a": }')).rejects.toMatchObject({ line: 1 });
		expect(minifySql("SELECT  a, b -- comment\nFROM t WHERE x = 'it''s  ok' /* c */ AND y > 2;")).toBe("SELECT a,b FROM t WHERE x = 'it''s  ok' AND y > 2;");
		await expect(minifyCode('markdown', '# x')).rejects.toThrow(/isn't supported/);
	});

	it('pretty-prints and minifies XML with clear errors', () => {
		expect(formatXml('<root><a x="1">hi</a><b/><c><d>t</d></c></root>')).toBe('<root>\n  <a x="1">hi</a>\n  <b/>\n  <c>\n    <d>t</d>\n  </c>\n</root>\n');
		expect(() => formatXml('<a><b></a>')).toThrow(/Expected <\/b> but found <\/a>/);
		expect(minifyXml('<?xml version="1.0"?>\n<a>\n  <!-- c -->\n  <b  x="1" />\n  <c> t  u </c>\n</a>')).toBe('<?xml version="1.0"?><a><b x="1"/><c> t u </c></a>');
	});

	it('checks a complete XML 1.0 document, keeping fragment formatting separate', () => {
		expect(() => checkXml(`\ufeff<?xml version="1.0" encoding="UTF-8" standalone='yes'?>\n<!--before--><कमल a="&amp;" b='>'><x/>🌺&#x1F371;<![CDATA[<x>&]]></कमल><?after ok?>`)).not.toThrow();
		expect(() => checkXml('<a/><b/>')).toThrow(/only one root/);
		expect(formatXml('<a/><b/>')).toBe('<a/>\n<b/>\n');
		for (const bad of [
			'<!--only-->', 'plain text', '<a/> tail', '<a></ a>', '<a 1="x"/>', '<a b="x"c="y"/>',
			'<a b="<"/>', '<a b/>', '<a x="1" x="2"/>', '<a>bad &</a>', '<a>&unknown;</a>', '<a>&#0;</a>',
			'<a>&#xDFFF;</a>', '<a>\udfff</a>', '<a><![CDATA[one]]>]]></a>', '<a><!--a--b--></a>',
			' <a><?xml version="1.0"?></a>', '<?XML?><a/>', '<![CDATA[x]]><a/>', '<a/ >'
		]) expect(() => checkXml(bad), bad).toThrow();
		expect(() => checkXml('<!DOCTYPE a><a/>')).toThrow(/not supported/);
		expect(() => checkXml(' '.repeat(1_000_001))).toThrow(/1,000,000/);
	});

	it('points to XML errors in the original input before whitespace or entities are processed', () => {
		for (const [input, line, column] of [
			['<root>\r\n  <a>\r\n  </root>', 3, 3],
			['<a\n  x="a  b"\n  x="c"/>', 3, 3],
			['<a x=12/>', 1, 6],
			['<a>\rabc &no;</a>', 2, 5],
			['<a x="t & b"/>', 1, 9],
			['<a>\n', 2, 1]
		] as const) expect(() => checkXml(input)).toThrow(expect.objectContaining({ name: 'CodeError', line, column }));
	});

	it('turns a narrow set of static examples into text and colour values, never live markup', () => {
		expect(staticPreview('html', '<h1>Lunch</h1>\n<p>Tea &amp; &lt;milk&gt;</p>')).toEqual([
			{ kind: 'heading', text: 'Lunch' }, { kind: 'paragraph', text: 'Tea & <milk>' }
		]);
		expect(staticPreview('css', '.card { color: #AaB; }')).toEqual([{ kind: 'swatch', label: 'color', hex: '#aaaabb' }]);
		expect(staticPreview('json', '{"label":"<b>Lunch</b>"}')).toEqual([{ kind: 'value', label: 'label', text: '"<b>Lunch</b>"' }]);
		expect(staticPreview('javascript', 'const name = "tea"')).toEqual([{ kind: 'code', text: 'const name = "tea"' }]);
		for (const html of ['<p title="tea">Tea</p>', '<p><i>Tea</i></p>', '<img src="menu.png">', '<style>p{color:red}</style>'])
			expect(() => staticPreview('html', html)).toThrow(/plain text/);
		expect(() => staticPreview('css', 'background-color: url(menu.png)')).toThrow(/simple rule/);
		expect(() => staticPreview('json', '{"label":[]}')).toThrow(/flat/);
		expect(() => staticPreview('html', '<p></p>'.repeat(81))).toThrow(/80/);
		expect(() => staticPreview('html', 'x'.repeat(16_385))).toThrow(/16,384/);
	});

	it('minifies HTML without changing what it shows', async () => {
		const html = '<!DOCTYPE html>\n<html>\n  <head>\n    <title> Hi </title>\n    <style> body { color : red ; } </style>\n  </head>\n  <body>\n    <!-- note -->\n    <p class = "a  b" >Hello   <b>world</b> !</p>\n    <pre>  keep\n   this </pre>\n  </body>\n</html>';
		expect(await minifyHtml(html)).toBe('<!DOCTYPE html><html><head><title>Hi</title><style>body{color:red}</style></head><body><p class="a  b">Hello <b>world</b> !</p><pre>  keep\n   this </pre></body></html>');
	});
});
