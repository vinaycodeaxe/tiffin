import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlSession } from '../src/lib/sqlite';
import { ShopBrowser, tint, type View } from '../src/security/lab/browser';
import { readComment } from '../src/security/lab/comment';
import { levels, type Ask, type Level } from '../src/security/lab/levels';
import { plainSigns, readAddress, source, writeAddress, type Part } from '../src/security/lab/page';
import { claimsOf, readToken, signToken, withClaims } from '../src/security/lab/token';

let db: SqlSession;
beforeAll(async () => {
	db = await SqlSession.create();
});
afterAll(() => db.close());

/** The same SQLite as on the site, with fresh tables for each question. */
const ask =
	(level: Level): Ask =>
	async ({ sql, values }) => {
		for (const { table, headers, rows } of level.tables ?? []) db.load(table, rows, headers);
		return db.query(sql.join(''), 50, values).rows;
	};
const level = (id: string) => levels.find((l) => l.id === id)!;
const visit = (id: string, fixed = false) => new ShopBrowser(level(id), fixed, ask(level(id)));
const form = ({ page }: View) => page.parts.find((part) => part.is === 'form') as Extract<Part, { is: 'form' }>;
/** Everything that somebody can see on the page or in its source. */
const seen = ({ page }: View) =>
	JSON.stringify([page.parts.filter((part) => part.is !== 'memo'), page.runs]) +
	source(page)
		.map((line) => line.map(({ text }) => text).join(''))
		.join('\n');
const flags = (view: View) => seen(view).match(/flag\{[\w-]+\}/g) ?? [];

/** Does what the last hint says. */
async function solve(browser: ShopBrowser): Promise<View> {
	let view = await browser.start();
	if (browser.level.id === 'reset') for (const name of ['guest', 'meera']) view = await browser.send(form(view), { name });
	const fill = browser.level.fill(browser.shop);
	Object.assign(browser.shop.cookies, fill?.cookies);
	if (fill?.address) return browser.open(fill.address);
	if (fill?.boxes) return browser.send(form(view), fill.boxes);
	return view;
}

describe('practice lab', () => {
	it.each(levels.map((l) => [l.id, l] as const))('%s: can be solved, and not any more after the repair', async (_id, l) => {
		expect(l.hints).toHaveLength(3);
		expect(l.fixes).toHaveLength(3);
		expect(l.fixes.filter((fix) => fix.right)).toHaveLength(1);
		expect(l.before).not.toBe(l.after);
		// Code in the texts has to be filled in, and everything that could be filled in is used.
		const texts = [l.body, l.task, l.why, ...l.hints.map(({ hint }) => hint), ...l.fixes.flatMap((fix) => [fix.label, fix.why])];
		const names = new Set(texts.flatMap((text) => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!)));
		expect([...names].sort()).toEqual(Object.keys(l.code ?? {}).sort());

		const open = await solve(new ShopBrowser(l, false, ask(l)));
		expect(flags(open).length, seen(open)).toBeGreaterThan(l.id === 'comment' ? -1 : 0);
		for (const flag of flags(open)) expect(flag).toBe(l.flag);
		if (l.id === 'comment') expect(open.page.runs).toEqual([{ code: "alert('Hello')", when: 'open' }]);

		const shut = await solve(new ShopBrowser(l, true, ask(l)));
		expect(flags(shut)).toEqual([]);
		expect(shut.page.runs).toBeUndefined();
		// Ordinary visitors notice nothing of the repair.
		const start = await new ShopBrowser(l, true, ask(l)).start();
		expect(start.page.status).toBe(200);
	});

	it('hides each flag until somebody finds it', async () => {
		expect(new Set(levels.map((l) => l.flag)).size).toBe(10);
		for (const l of levels) {
			const browser = new ShopBrowser(l, false, ask(l));
			const view = await browser.start();
			const shown = JSON.stringify([view.page.parts.filter((part) => part.is !== 'memo'), browser.shop.cookies]);
			expect(shown, l.id).not.toContain('flag{');
			expect(flags(view).length, l.id).toBe(l.id === 'source' ? 1 : 0);
			expect((await browser.open('/nothing/here')).page.status).toBe(404);
		}
	});

	it('answers a question to a real database', async () => {
		const signIn = async (name: string, password = 'x', fixed = false) => {
			const browser = visit('sign-in', fixed);
			return seen(await browser.send(form(await browser.start()), { name, password }));
		};
		expect(await signIn('guest', 'guest')).toContain('Welcome, guest');
		expect(await signIn('guest', 'guest', true)).toContain('Welcome, guest');
		expect(await signIn('meera')).toContain('Wrong name or password');
		expect(await signIn("'")).toMatch(/Database error: .*unrecognized token/);
		// Gets in as the first customer, which isn't the goal yet.
		expect(await signIn("' OR 1=1 --")).toContain('Welcome, guest');
		expect(await signIn("' UNION SELECT 'meera', 'owner' --")).toContain(level('sign-in').flag);
		expect(await signIn("meera' --", 'x', true)).toContain('Wrong name or password');
		// Nothing is broken for good.
		await signIn("'; DROP TABLE accounts; --");
		expect(await signIn('ravi', 'kettle-and-cup')).toContain('Welcome, ravi');

		const search = visit('search');
		await search.start();
		const found = async (text: string) => seen(await search.open(writeAddress('/teas', { search: text })));
		expect(await found('gold')).toContain('Assam Gold');
		expect(await found('honey')).toContain('No tea has that name');
		expect(await found("' OR 1=1 --")).toContain('Smoke and Honey');
		expect(await found(level('search').code!.look!)).toContain('CREATE TABLE \\"vouchers\\" (\\"code\\" TEXT, \\"offer\\" TEXT)');
		expect(await found("' UNION SELECT code FROM vouchers --")).toContain('do not have the same number of result columns');
	});

	it('numbers reset links one after the other, and sends only yours to you', async () => {
		const browser = visit('reset');
		let view = await browser.start();
		for (const name of ['guest', 'guest', 'meera', 'nobody']) view = await browser.send(form(view), { name });
		expect(browser.shop.mails.map(({ link }) => link)).toEqual(['/reset?code=2042', '/reset?code=2041']);
		expect(seen(await browser.open('/reset?code=2041'))).toContain('New password for guest');
		expect(seen(await browser.open('/reset?code=2044'))).toContain('too old');
		expect(flags(await browser.open('/reset?code=2043'))).toContain(level('reset').flag);

		const repaired = visit('reset', true);
		await repaired.send(form(await repaired.start()), { name: 'guest' });
		expect(repaired.shop.mails[0]!.link).toMatch(/^\/reset\?code=[\da-f]{32}$/);
	});

	it('keeps a path inside the made-up folders', async () => {
		const browser = visit('file');
		await browser.start();
		const read = async (file: string) => seen(await browser.open(writeAddress('/download', { file })));
		expect(await read('hours.txt')).toContain('config/settings.txt');
		expect(await read('settings.txt')).toContain('There’s no file /shop/files/settings.txt');
		expect(await read('..')).toContain('/shop is a folder');
		expect(await read('../../../../../etc/passwd')).toContain('nobody lives on its server');
		expect(await read('../config/./settings.txt')).toContain(level('file').flag);
		expect(await read('constructor')).toContain('There’s no file');
	});

	it('takes back what somebody changed in the source, and goes back a page', async () => {
		const browser = visit('price');
		const start = await browser.start();
		expect(start.back).toBe(false);
		const paid = await browser.send(form(start), { price: '-50' });
		expect(seen(paid)).toContain('−₹50');
		expect(paid).toMatchObject({ address: '/buy', back: true });
		const again = await browser.back();
		expect(again).toMatchObject({ address: '/tea', back: false });
		expect(form(again).boxes.find(({ name }) => name === 'price')!.value).toBe('450');
		expect(seen(await browser.send(form(again), { price: 'free' }))).toContain('That isn’t a price');
		expect(seen(await browser.send(form(again), {}))).toContain('You paid');
	});
});

describe('addresses', () => {
	it('reads and writes them, with odd ones', () => {
		const typed = "100% & #1 + 'a' ../ é";
		expect(readAddress(writeAddress('/teas', { search: typed }))).toEqual({ path: '/teas', query: { search: typed } });
		expect(writeAddress('/teas', { search: "' --" })).toBe("/teas?search='+--");
		expect(readAddress('https://kettle-lane.example/invoice/?id=1042#top')).toEqual({ path: '/invoice', query: { id: '1042' } });
		expect(readAddress('staff')).toEqual({ path: '/staff', query: {} });
		expect(Object.entries(readAddress('/a?b=%zz%41%ff&c&constructor=1&__proto__=2').query)).toEqual([
			['b', '%zzA\ufffd'],
			['c', ''],
			['constructor', '1'],
			['__proto__', '2']
		]);
		expect(plainSigns('meera’ — “x”')).toBe('meera\' -- "x"');
	});
});

describe('comments', () => {
	const runs = (html: string) => readComment(html).runs;
	it('finds the code that a browser would run', () => {
		for (const html of [
			'<script>go()</script>',
			'<SCRIPT >go()</ScRiPt >',
			'hi <script type=module>go()</script> there',
			'<img src=x onerror=go()>',
			"<img src='x' OnError = 'go()'>",
			'<svg/onload=go()>',
			'<input autofocus onfocus="go()">',
			'<iframe src="javascript:go()"></iframe>',
			'<iframe srcdoc="<script>go()</script>"></iframe>',
			'<video><source onerror=go()></video>',
			'<video src=x onloadstart=go()></video>',
			'<svg><animate onbegin=go() attributeName=x dur=1s></svg>',
			'<img src=x onerror="g&#111;()">'
		])
			expect(runs(html), html).toEqual([{ code: 'go()', when: 'open' }]);
		for (const html of ['<b onclick=go()>x</b>', '<a href=" java\nscript:go()">x</a>', '<p onmouseover="go()">', '<p onpointerenter="go()">', '<input onfocus=go()>'])
			expect(runs(html), html).toEqual([{ code: 'go()', when: 'touch' }]);
		expect(runs('<script src=//a.example/x.js></script>')).toEqual([{ code: '//a.example/x.js', when: 'open' }]);
	});

	it('finds none where there is none', () => {
		for (const html of [
			'1 < 2 and <3',
			'&lt;script&gt;go()&lt;/script&gt;',
			'<!-- <script>go()</script> -->',
			'<b>script</b>',
			'< script>go()</script>',
			'<script></script>',
			'<img onerror=go()>',
			'<img onload=go()>',
			'<b once="yes">x</b>',
			'<b onmeera=go()>x</b>',
			'<img src=x onerror=',
			'<a href="https://example.com/javascript:go()">x</a>',
			''
		])
			expect(runs(html), html).toEqual([]);
		expect(readComment('<script>go()').unfinished).toBe(true);
	});

	it('shows words as the browser would', () => {
		expect(readComment('The <b>best <i>masala</b></i> in &quot;town&quot; <img src=x alt=cup>').pieces).toEqual([
			{ text: 'The ' },
			{ text: 'best ', bold: true },
			{ text: 'masala', bold: true, slanted: true },
			{ text: ' in "town" ' },
			{ text: 'cup', picture: true }
		]);
		expect(readComment('a<br>b').pieces).toEqual([{ text: 'a\nb' }]);
		// Long and odd input ends quickly.
		const odd = '<a '.repeat(20_000) + '<<<' + '&#x110000;&#0;';
		const start = performance.now();
		readComment(odd.slice(0, 5000));
		expect(performance.now() - start).toBeLessThan(500);
	});
});

describe('tokens', () => {
	it('signs as Node does, and a changed one keeps its old signature', async () => {
		const token = await signToken({ name: 'guest', role: 'customer' }, 'key');
		const [head, claims, signature] = token.split('.');
		expect(signature).toBe(createHmac('sha256', 'key').update(`${head}.${claims}`).digest('base64url'));
		expect(readToken(token)).toEqual({ head: '{"alg":"HS256","typ":"JWT"}', claims: '{"name":"guest","role":"customer"}', signature });
		const changed = withClaims(token, '{"role":"staff"}');
		expect(claimsOf(changed)).toEqual({ role: 'staff' });
		expect(changed.endsWith(`.${signature}`)).toBe(true);
		for (const broken of ['', 'a', 'a.b', 'a.b.c', '!!.!!.!!', 'e30.W10.', 'e30.bnVsbA.']) expect(claimsOf(broken), broken).toBeNull();
	});
});

describe('the question as the database reads it', () => {
	const read = (name: string) =>
		tint({ sql: ["name = '", name, "' AND x = '1'"] })
			.map(({ text, typed, kind }) => `${kind[0]}${typed ? '*' : ''}:${text}`)
			.join('|');
	it('shows where a typed quote ends the text', () => {
		expect(read('meera')).toBe("c:name = |t:'|t*:meera|t:'|c: AND x = |t:'1'");
		expect(read("meera' --")).toBe("c:name = |t:'|t*:meera'|c*: |n*:--|n:' AND x = '1'");
		expect(read("O''B")).toBe("c:name = |t:'|t*:O''B|t:'|c: AND x = |t:'1'");
		expect(read("a' /* b */ x")).toContain('n*:/* b */|c*: x');
		// A quote at the end and the shop's own one are an escaped quote, so the text goes on.
		expect(read("a'")).toBe("c:name = |t:'|t*:a'|t:' AND x = '|c:1|t:'");
		for (const name of ['', "'", "''", "'''", '--', '/*', "'--\n'"])
			expect(tint({ sql: ["name = '", name, "' AND x = '1'"] }).map(({ text }) => text).join('')).toBe(`name = '${name}' AND x = '1'`);
	});
});
