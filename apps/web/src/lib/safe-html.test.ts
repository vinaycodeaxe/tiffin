import { createRequire } from 'node:module';
import { beforeAll, expect, it, vi } from 'vitest';
import { elsewhere } from '@tiffin/tools/lib/email-text';
import { safeEmail } from './safe-html';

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
		(link, text, around) => {
			const place = elsewhere(link, text, around);
			return place && `(goes to ${place})`;
		}
	);
	if (!email) return null;
	const page = window.document.createElement('div');
	page.append(email.fragment);
	return { ...email, page: page.innerHTML };
}
const NOTE = '<span class="link-note" role="note">(goes to evil.example)</span>';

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
		link('<img src="cid:logo" alt="www.mybank.example">'),
		link('<img src="https://x.example/1.png" alt="mybank.example">')
	])
		expect((await clean(html))!.page, html).toContain(NOTE);
	const parts = await clean(link('mybank') + link('.example'));
	expect(parts!.marked).toBe(2);
	const own = 'https://shop.example/';
	const honest = [
		link('Visit<br>shop.example', own),
		link('<table><tr><td>Visit</td><td>shop.example</td></tr></table>', own),
		link('Read more')
	];
	expect((await clean(honest.join('')))!.marked).toBe(0);
});

it('keeps a hostile email from filling the page', async () => {
	// Each paragraph starts all of the open styles again: 360,000 elements out of 16 KB.
	const open = (style: (i: number) => string) =>
		Array.from({ length: 600 }, (_, i) => `<p>${style(i)}`).join('') + '<p>x'.repeat(600);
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
	expect(await clean('<p>x'.repeat(200_000))).toBeNull();
	expect((await clean('<p><b>Bold</b> <i>as ever</i></p>'.repeat(300)))!.page).toContain(
		'<b>Bold</b>'
	);
});
