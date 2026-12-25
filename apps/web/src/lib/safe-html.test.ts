import { createRequire } from 'node:module';
import { beforeAll, expect, it, vi } from 'vitest';
import { elsewhere } from '@tiffin/tools/lib/email-text';
import { safeEmail, safeHtml } from './safe-html';

interface Domino {
	createWindow(html: string): Window & {
		DOMParser: unknown;
		Node: { prototype: Node };
		Element: { prototype: Element };
		DocumentFragment: { prototype: DocumentFragment };
	};
	createDocument(html: string, force: boolean): Document;
}

/**
 * The real DOMPurify, on the DOM that turndown uses outside browsers. It parses HTML by the standard, and lacks only
 * what is added here. What needs a real browser is in data-files.e2e.ts.
 */
beforeAll(() => {
	const tools = createRequire(new URL('../../../../packages/tools/package.json', import.meta.url));
	const domino = createRequire(tools.resolve('turndown'))('@mixmark-io/domino') as Domino;
	const dom = domino.createWindow('');
	dom.DOMParser = class {
		parseFromString = (html: string) => domino.createDocument(html, true);
	};
	// DOMPurify looks these up on Node. Here each kind of node, or each node, has its own.
	for (const name of ['nodeName', 'nodeType', 'ownerDocument', 'parentNode'] as const)
		Object.defineProperty(dom.Node.prototype, name, {
			get(this: Node) {
				return this[name];
			},
			set(this: Node, value: unknown) {
				Object.defineProperty(this, name, { value, writable: true });
			}
		});
	for (const { prototype } of [dom.Element, dom.DocumentFragment]) {
		prototype.append = function (...nodes) {
			for (const node of nodes) this.appendChild(node as Node);
		};
		prototype.replaceChildren = function () {
			while (this.firstChild) this.removeChild(this.firstChild);
		};
	}
	vi.stubGlobal('window', dom);
	vi.stubGlobal('Element', dom.Element);
});

async function clean(html: string) {
	const email = await safeEmail(
		html,
		(cid) => (cid === 'logo' ? 'blob:logo' : undefined),
		(link, ...said) => {
			const place = elsewhere(link, ...said);
			return place && `(goes to ${place})`;
		}
	);
	if (!email) return null;
	const page = window.document.createElement('div');
	page.append(email.fragment);
	return { ...email, page: page.innerHTML };
}
const NOTE = '<span class="link-note" role="note" dir="auto">(goes to evil.example)</span>';

it('lets nothing through that runs, sends or loads', async () => {
	const email = await clean(
		'<base href="https://evil.example/"><style>p{background:url(https://evil.example/c.png)}</style><script>run()</script>' +
			'<svg onload="run()"><a href="javascript:run()">x</a></svg><iframe srcdoc="x"></iframe><form action="https://evil.example"><input name="getAttribute"></form>' +
			'<p onclick="run()" style="position:fixed" id="app" class="card">Words</p><a href="javascript:run()">a</a><a href="//evil.example">b</a>' +
			'<img src="cid:logo"><img src="https://evil.example/p.gif" alt="Logo"><img src="x" onerror="run()">'
	);
	expect(email!.page).toBe('<p>Words</p><a>a</a><a>b</a><img src="blob:logo" alt=""><i>[Logo]</i>');
	expect(email).toMatchObject({ remote: 1, marked: 0, words: true, simpler: false });
});

it('keeps a paragraph that has comments between its words', async () => {
	// As React writes emails, and with what a comment must not bring back.
	const html =
		'<p>From: <!-- -->Asha Rao<!-- --> &lt;<!-- -->asha@example.com<!-- -->&gt;</p><p>Please call me back.<script>run()</script><!--<img src="x" onerror="run()">--></p><svg><style><!--</style><img src="x" onerror="run()">--></svg>';
	const email = await clean(html);
	for (const text of [email!.page, email!.html])
		expect(text).toBe('<p>From: Asha Rao &lt;asha@example.com&gt;</p><p>Please call me back.</p>');
	// Other pages keep DOMPurify's own rule.
	expect(await safeHtml('<p>a<!-- --> &lt;b&gt;</p>')).toBe('');
});

it('never shows words backwards', async () => {
	const email = await clean(
		'<p>&#8238;moc.lapyap</p><a href="https://evil.example/\u202emoc">\u202emoc.lapyap&#x202d;</a><img src="cid:logo" alt="&#x202e;moc.lapyap"><img alt="\u202emoc">'
	);
	expect(email!.page).toContain('<p>moc.lapyap</p>');
	expect(email!.page.replace(/href="[^"]*"/, '')).not.toMatch(/[\u202d\u202e]/);
	expect(email!.html.replace(/href="[^"]*"/, '')).not.toMatch(/[\u202d\u202e]/);
});

it('shows what is hidden only from Outlook, and no preview lines', async () => {
	const email = await clean(
		'<div style="display:none; mso-hide:all">Preview</div><div style="max-height:0; overflow:hidden; mso-hide:all">Preview</div>' +
			'<p>Press <a href="https://shop.example/reset" style="background:#000; mso-hide:all">Reset password</a></p><div style="max-height:0; opacity:0.99">Shown</div>'
	);
	for (const text of [email!.page, email!.html]) {
		expect(text).toContain('>Reset password</a>');
		expect(text).toContain('Shown');
		expect(text).not.toContain('Preview');
	}
});

it('marks a link that goes somewhere else in a way that an email can’t', async () => {
	const email = await clean(
		'<a href="https://evil.example/" aria-label="www.mybank.example">www.my\u200bbank.example</a> ' +
			'<span class="link-note" role="note" style="color:red">(goes to www.mybank.example)</span> <mark>Safe</mark>'
	);
	expect(email!.page).toContain(
		`>www.my\u200bbank.example</a> ${NOTE} <span>(goes to www.mybank.example)</span> Safe`
	);
	expect(email!.page).not.toContain('aria-');
	expect(email!.html).not.toContain('(goes to evil.example)');
	expect(email!.marked).toBe(1);
});

it('reads a link with what touches it, and the names of its pictures', async () => {
	const link = (inside: string, to = 'https://evil.example/') => `<a href="${to}">${inside}</a>`;
	for (const html of [
		`https://www.mybank.example/${link('login')}`,
		`www.mybank${'\u200b'.repeat(300)}${link('.example')}`,
		link('<img src="cid:logo" alt="www.mybank.example">'),
		link('<img src="https://x.example/1.png" alt="mybank.example">'),
		link('mybank<img src="cid:logo" alt="dot">.example')
	])
		expect((await clean(html))!.page, html).toContain(NOTE);
	const parts = await clean(link('mybank') + link('.example'));
	expect(parts!.marked).toBe(2);
	const own = 'https://shop.example/';
	const click = 'https://click.mailer.example/';
	const honest = [
		link('Visit<br>shop.example', own),
		link('<table><tr><td>Visit</td><td>shop.example</td></tr></table>', own),
		link('Read more'),
		`<p>Read our terms.${link('Learn more', click)}</p>`,
		`<p>www.shop.example</p>${link('Unsubscribe', click)}`
	];
	expect((await clean(honest.join('')))!.marked).toBe(0);
});

/** Each paragraph starts all of the open styles again: 360,000 elements out of 16 KB. */
const open = (style: (i: number) => string) =>
	Array.from({ length: 600 }, (_, i) => `<p>${style(i)}`).join('') + '<p>x'.repeat(600);

it('keeps a hostile email from filling the page', async () => {
	for (const style of [
		(i: number) => `<font size=${i}>`,
		(i: number) => `<b title=">${i}">`,
		(i: number) => `<i lang="${i}"><!--</i>-->`
	]) {
		const email = await clean(open(style));
		expect(email!.simpler).toBe(true);
		expect(email!.page.split('<p>').length).toBe(1201);
		expect(email!.page.length).toBeLessThan(60_000);
	}
	expect(await clean('<p>x'.repeat(300_000))).toBeNull();
	expect((await clean('<p><b>Bold</b> <i>as ever</i></p>'.repeat(300)))!.page).toContain(
		'<b>Bold</b>'
	);
});

it('shows a report of 6,000 rows with its styles', async () => {
	const cells = '<td align="right">1,234.50</td>'.repeat(6);
	const row = `<tr>${cells}<td><font color="red" size="2"><b>Due</b></font></td><td><b><a href="https://shop.example/1">Pay</a></b></td></tr>\n`;
	const email = await clean(`<table><tbody>${row.repeat(6000)}</tbody></table>`);
	expect(email).toMatchObject({ simpler: false, marked: 0 });
	expect(email!.page.split('<b>Due</b>')).toHaveLength(6001);
}, 60_000);

it('keeps a price that is struck out so when it leaves out text styles', async () => {
	const email = await clean(`${open((i) => `<b title=${i}>`)}<p><strike>₹999</strike> ₹499`);
	expect(email!.simpler).toBe(true);
	for (const text of [email!.page, email!.html]) expect(text).toContain('<del>₹999</del> ₹499');
});

it('gives up on tags with too many attributes, wherever they hide', async () => {
	const flood = Array.from({ length: 300 }, (_, i) => `a${i}`);
	for (const html of [
		`<p ${flood.join(' ')}>x</p>`,
		`<p ${flood.join('=">" ')}>x</p>`,
		`<title><a title="</title><p ${flood.join(' ')}>">x</p>`,
		`<!-- <a title=" --><p ${flood.join('/')}>">x</p>`,
		`<p>x</p><b ${'a="1" '.repeat(700_000)}>x</b>`
	])
		expect(await clean(html), html.slice(0, 40)).toBeNull();
	const cell = `<td ${flood.slice(0, 40).join(' ')}>A cell</td>`;
	const words = `<p>${flood.join(' ')} < "${flood.join('" = \'')}</p>`;
	expect((await clean(`<table><tr>${cell}</tr></table>${words}`))!.page).toContain('A cell');
});

it('reads links inside links only so often', async () => {
	let read = 0;
	const nested = (links: number, words: number) =>
		safeEmail(
			'<a href="https://shop.example/"><table><tr><td>'.repeat(links) + 'words '.repeat(words),
			() => undefined,
			(...said) => {
				read += said.join('').length;
				return undefined;
			}
		);
	expect(await nested(200, 20_000)).toBeNull();
	expect(read).toBeLessThan(5_000_000);
	expect(await nested(20, 1000)).not.toBeNull();
});

it('leaves nothing behind when something fails halfway', async () => {
	const fail = () => {
		throw new Error('Out of memory');
	};
	const html = '<img src="cid:logo"><a href="https://shop.example/">Shop</a><script>run()</script>';
	expect(await safeEmail(html, fail, () => undefined)).toBeNull();
	expect(await safeEmail(html, () => 'blob:logo', fail)).toBeNull();
	// Not taken for an email any more: its picture and its script are treated as on any other page.
	expect(await safeHtml('<img src="https://shop.example/1.png"><script>run()</script>')).toBe(
		'<img src="https://shop.example/1.png">'
	);
});
