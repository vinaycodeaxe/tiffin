/**
 * Sanitised HTML for content people bring in (Markdown previews, pasted or opened web pages), with DOMPurify
 * (loaded on demand). Pages enforce Trusted Types, and DOMPurify must parse strings to clean them: the "tiffin"
 * policy it uses for that is created here and never leaves this module, so nothing else can use it to bypass
 * Trusted Types, and everything that reaches a page through it has been sanitised.
 */
import { uiLabel } from '@tiffin/core';
import type { DOMPurify } from 'dompurify';

const TAGS = [
	'a',
	'abbr',
	'b',
	'blockquote',
	'br',
	'caption',
	'code',
	'col',
	'colgroup',
	'dd',
	'del',
	'details',
	'div',
	'dl',
	'dt',
	'em',
	'figcaption',
	'figure',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'hr',
	'i',
	'img',
	'input',
	'ins',
	'kbd',
	'li',
	'mark',
	'ol',
	'p',
	'pre',
	's',
	'span',
	'strong',
	'sub',
	'summary',
	'sup',
	'table',
	'tbody',
	'td',
	'tfoot',
	'th',
	'thead',
	'tr',
	'u',
	'ul'
];
const ATTRS = [
	'href',
	'src',
	'alt',
	'title',
	'colspan',
	'rowspan',
	'align',
	'start',
	'type',
	'checked',
	'disabled',
	'class',
	'open'
];

/**
 * Emails get no classes, form fields or fold-outs, and no highlighting: nothing in one may look like the app's own
 * note after a link. A few more tags keep lines and paragraphs apart.
 */
const EMAIL_TAGS = [
	...TAGS.filter((tag) => !['input', 'details', 'summary', 'mark'].includes(tag)),
	'address',
	'article',
	'center',
	'footer',
	'header',
	'section',
	'small',
	'strike',
	'tt',
	'wbr'
];
const EMAIL_ATTRS = [
	'href',
	'src',
	'alt',
	'colspan',
	'rowspan',
	'align',
	'start',
	'type',
	'dir',
	'lang'
];
/**
 * Preview lines and tracking text that the sender hid. Without its styles, all of it would be in plain sight.
 * "mso-hide" isn't a sign of it: that hides from Outlook only, and is on the buttons everyone else gets.
 */
const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;
/** The other usual way to hide a preview line: a box without height that nothing sticks out of. */
const FLAT = [
	/(?:^|;)\s*max-height\s*:\s*0(?:px)?\s*(?:!|;|$)/i,
	/(?:^|;)\s*overflow\s*:\s*hidden/i
];

/** Letters after one of these marks are shown backwards: "moc.lapyap" as another address. */
const straight = (text: string) => text.replace(/[\u202d\u202e]/g, '');

/** More tags than this keep the page busy for many seconds. A report of 6,000 rows and 8 columns has less than half. */
const MAX_TAGS = 250_000;
/** Elements and pieces of text that a browser makes of them, and all their attributes. */
const MAX_NODES = 500_000;
/** Attributes of one tag. The time they take grows with the square of their number. */
const MAX_ATTRIBUTES = 250;
/** Characters. The longest emails people write have a tenth of it. */
const MAX_TEXT = 1_000_000;
/** What is in a dropped tag is moved out piece by piece, and some browsers count from the first to find each one. */
const MAX_STEPS = 4e9;
/** Styles that a browser starts again in every paragraph until they end. 20 KB of them can make a million elements. */
const STYLES = 'b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u';
const RESTARTED = new RegExp(`<(/?)(${STYLES})(?=[\\s/>])`, 'gi');
const STYLE = new RegExp(`^(?:${STYLES})$`, 'i');
/** Tags that start no paragraph, and those that never hold anything. "o:p" is Outlook's. */
const INLINE_TAG = new RegExp(`^(?:${STYLES}|a|span|o:p)$`, 'i');
const EMPTY_TAG = /^(?:br|img|wbr)$/i;
/** A tag, or the "<" of anything else. */
const TAG = /<(?:(\/?)([a-z][^ \t\n\f\r/>]*)([^>]*))?/gi;
/** Attributes that surely end at the first ">": none is hidden in a value. */
const SIMPLE = /^(?:[ \t\n\f\r]+[\w:-]+(?:=(?:"[^"]*"|'[^']*'|[^\s"'=]+))?)*[ \t\n\f\r]*\/?$/;

interface HtmlPolicy {
	createHTML(s: string): unknown;
	createScriptURL(s: string): unknown;
}

let purifier: Promise<DOMPurify> | null = null;
let policy: HtmlPolicy | null | undefined;
/** Whether the sanitising in progress keeps pictures from other sites from loading. */
let blockRemote = false;
/** What an email being sanitised needs: the pictures it brought along, a count of the ones it didn't, and the work so far. */
let email: {
	picture: (cid: string) => string | undefined;
	remote: number;
	nodes: number;
	steps: number;
} | null = null;

const tooMuch = () => new Error('Too much for a page');

function htmlPolicy(): HtmlPolicy | null {
	if (policy !== undefined) return policy;
	const tt = (
		globalThis as { trustedTypes?: { createPolicy(name: string, rules: object): HtmlPolicy } }
	).trustedTypes;
	policy = tt
		? tt.createPolicy('tiffin', {
				createHTML: (s: string) => s,
				createScriptURL: () => {
					throw new TypeError('Scripts are never loaded from sanitised content.');
				}
			})
		: null;
	return policy;
}

function purify(): Promise<DOMPurify> {
	purifier ??= import('dompurify').then(({ default: createDOMPurify }) => {
		const p = createDOMPurify(window);
		p.addHook('uponSanitizeElement', (node, { tagName, allowedTags }) => {
			if (!email) return;
			if (!allowedTags[tagName] && tagName !== 'body') email.steps += node.childNodes.length ** 2;
			if (++email.nodes > MAX_NODES || email.steps > MAX_STEPS) throw tooMuch();
			if (!(node instanceof Element)) {
				node.nodeValue = straight(node.nodeValue ?? '');
				return;
			}
			// Comments go in any case. Around one, DOMPurify takes words like "<asha@example.com>" for a tag that got
			// past it, and drops the whole paragraph.
			for (const child of Array.from(node.childNodes))
				if (child.nodeType === 8) node.removeChild(child);
			// Called from the prototype: a form's own fields can stand in for its methods.
			const style = Element.prototype.getAttribute.call(node, 'style') ?? '';
			if (HIDDEN.test(style) || (node.nodeName === 'DIV' && FLAT.every((sign) => sign.test(style))))
				Element.prototype.replaceChildren.call(node);
		});
		p.addHook('afterSanitizeAttributes', (node) => {
			if (!(node instanceof Element)) return;
			if (email && node.nodeName === 'IMG') return emailPicture(node, email);
			// Task-list checkboxes are the only inputs shown.
			if (node.nodeName === 'INPUT') {
				if (node.getAttribute('type') !== 'checkbox') node.setAttribute('hidden', '');
				else
					node.setAttribute('aria-label', node.hasAttribute('checked') ? 'Done' : uiLabel('To do'));
			}
			if (node.nodeName === 'A' && node.hasAttribute('href')) {
				node.setAttribute('target', '_blank');
				node.setAttribute('rel', 'noopener noreferrer');
			}
			if (
				node.nodeName === 'IMG' &&
				blockRemote &&
				!/^(data:image\/|blob:)/i.test(node.getAttribute('src') ?? '')
			) {
				node.removeAttribute('src');
				node.setAttribute(
					'title',
					uiLabel('Pictures from other sites aren’t loaded, so nothing is sent to them.')
				);
				node.setAttribute('class', 'remote-picture');
			}
		});
		return p;
	});
	// A failed download can be tried again.
	purifier.catch(() => (purifier = null));
	return purifier;
}

/** Shows a picture that came with the email, or embedded in it. Any other would have to be fetched. */
function emailPicture(node: Element, { picture }: NonNullable<typeof email>): void {
	const source = node.getAttribute('src') ?? '';
	node.setAttribute('alt', straight(node.getAttribute('alt') ?? ''));
	if (/^data:image\//i.test(source)) return;
	const cid = /^cid:(.+)$/i.exec(source)?.[1];
	let own: string | undefined;
	try {
		own = cid && picture(decodeURIComponent(cid));
	} catch {
		own = picture(cid!);
	}
	if (own) return node.setAttribute('src', own);
	if (/^(?:https?:)?\/\//i.test(source)) email!.remote++;
	node.removeAttribute('src');
}

/** Loads what cleaning needs ahead of the first HTML. */
export const prepareSafeHtml = (): void => void purify().catch(() => undefined);

const config = () => ({
	ALLOWED_TAGS: TAGS,
	ALLOWED_ATTR: ATTRS,
	ALLOW_DATA_ATTR: false,
	...(htmlPolicy() ? { TRUSTED_TYPES_POLICY: htmlPolicy() as never } : {})
});

async function sanitize(
	html: string,
	trusted: boolean,
	remote: 'keep' | 'block'
): Promise<unknown> {
	const p = await purify();
	blockRemote = remote === 'block';
	try {
		return p.sanitize(html, { ...config(), RETURN_TRUSTED_TYPE: trusted });
	} finally {
		blockRemote = false;
	}
}

/** Sanitised HTML as text, for files people save. Pictures from other sites keep their addresses. */
export async function safeHtml(html: string): Promise<string> {
	return String(await sanitize(html, false, 'keep'));
}

/**
 * Sanitised HTML for `{@html}`: a TrustedHTML where the browser enforces Trusted Types (Svelte assigns it as
 * is), typed as a string for Svelte. Pictures from other sites are left out, so showing it never contacts them.
 */
export async function trustedHtml(html: string): Promise<string> {
	return (await sanitize(html, true, 'block')) as string;
}

/** Sanitised HTML parsed into nodes, for code that walks a DOM (such as HTML → Markdown). */
export async function safeFragment(html: string): Promise<DocumentFragment> {
	const p = await purify();
	return p.sanitize(html, {
		...config(),
		RETURN_DOM_FRAGMENT: true
	}) as unknown as DocumentFragment;
}

export interface SafeEmail {
	/** For the page. */
	fragment: DocumentFragment;
	/** The same as text, without the notes after links, to make copies from. */
	html: string;
	/** Pictures left out because they're on another site, which would learn that the email was opened. */
	remote: number;
	/** Links with a note, because they lead to another place than they say. */
	marked: number;
	/** Whether it says anything besides the names of pictures. */
	words: boolean;
	/** Left without bold, italics and the like, because there was too much of it. */
	simpler: boolean;
}

/**
 * Whether tags have more attributes than a page can take. What looks like a value or a comment here may be a tag to a
 * browser, so this counts for every "<". It goes from the end and keeps how many attributes would still follow in
 * each state a browser can be in: in the name of a tag, before an attribute, in its name, after it, after its "=", or
 * in a value without quotes, in "…" or in '…'.
 */
function tooManyAttributes(html: string): boolean {
	let all = 0;
	let [tag, before, name, after, equals, bare, double, single] = [0, 0, 0, 0, 0, 0, 0, 0];
	for (let i = html.length - 1; i >= 0; i--) {
		const char = html[i]!;
		const started = name + 1;
		switch (char) {
			case '>':
				tag = before = name = after = equals = bare = 0;
				break;
			case ' ':
			case '\n':
			case '\r':
			case '\t':
			case '\f':
				tag = bare = before;
				name = after;
				break;
			case '/':
				tag = name = after = before;
				equals = bare;
				break;
			case '=':
				name = after = equals;
				equals = bare;
				before = started;
				break;
			case '"':
				equals = double;
				double = before;
				before = after = started;
				break;
			case "'":
				equals = single;
				single = before;
				before = after = started;
				break;
			default:
				equals = bare;
				before = after = started;
				if (char !== '<' || !/[a-z/]/i.test(html[i + 1] ?? '')) break;
				if (html[i + 1] !== '/') all += tag;
				if (tag > MAX_ATTRIBUTES || all > MAX_NODES) return true;
		}
	}
	return false;
}

/** Whether a browser could make more elements of this HTML than a page can take, out of styles that never end. */
function tooManyStyles(html: string, tags: number): boolean {
	const kinds = new Map<string, number>();
	let again = 0;
	/** Tags that hold nothing but words and each other so far. One that ends like that isn't started again. */
	let open: { name: string; tag: string }[] = [];
	let linked = false;
	for (const [tag, end, word = '', attributes = ''] of html.matchAll(TAG)) {
		const simple = attributes.length < 2000 && SIMPLE.test(attributes);
		if (simple && EMPTY_TAG.test(word)) continue;
		const name = INLINE_TAG.test(word) ? word.toLowerCase() : '';
		const link = name === 'a';
		if (simple && name && end && open.at(-1)?.name === name) {
			open.pop();
			if (link) linked = false;
			continue;
		}
		// A link inside another one ends that one, and starts what was open in it again.
		const plain = simple && !(link && linked);
		if (link && !end) linked = true;
		if (plain && name && !end) {
			open.push({ name, tag });
			continue;
		}
		if (!simple && !end && STYLE.test(name)) again++;
		for (const style of open) {
			const times = kinds.get(style.tag) ?? 0;
			// Of the same style, a browser keeps three at most.
			if (times === 3 || !STYLE.test(style.name)) continue;
			kinds.set(style.tag, times + 1);
			again++;
		}
		open = [];
		if (tags * again > MAX_NODES) return true;
	}
	return false;
}

const INLINE = new Set(
	'a abbr b code del em i img ins kbd s small span strike strong sub sup tt u wbr'.split(' ')
);

/** What nobody sees. A run of it beside a link would keep the words before it out of reach. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}]|(?!\s)\p{Cc}/gu;
/** All but the narrow ones, which can hide inside an address. */
const SPACE = /[^\S\u2000-\u200a\u202f\u205f]/g;

type LinkText = [text: string, before: string, after: string, pictures: string];

/** What each link says, and what touches it: people read "bank.example/" and a link "login" as one address. */
function linkTexts(fragment: DocumentFragment): Map<Element, LinkText> {
	const parts: string[] = [];
	let length = 0;
	const add = (text: string) => {
		parts.push(text);
		length += text.length;
	};
	/** What pictures are called, apart from the words: a tiny one inside an address would break it up unseen. */
	const pictures: string[] = [];
	const places: [link: Element, from: number, to: number, first: number, last: number][] = [];
	const read = (parent: Node) => {
		for (let node = parent.firstChild; node; node = node.nextSibling) {
			if (!(node instanceof Element)) {
				add((node.textContent ?? '').replace(UNSEEN, '').replace(SPACE, ' '));
				continue;
			}
			const apart = INLINE.has(node.localName) ? '' : ' ';
			add(apart);
			const [from, first] = [length, pictures.length];
			if (node.localName === 'img') pictures.push(node.getAttribute('alt') ?? '');
			read(node);
			if (node.localName === 'a') places.push([node, from, length, first, pictures.length]);
			add(apart);
		}
	};
	read(fragment);
	const all = parts.join('');
	let total = 0;
	return new Map(
		places.map(([link, from, to, first, last]) => {
			// The name of a site has 253 characters at most.
			const before = all.slice(Math.max(0, from - 253), from);
			const after = all.slice(to, to + 253);
			const text: LinkText = [
				all.slice(from, to),
				before.slice(before.lastIndexOf(' ') + 1),
				after.split(' ', 1)[0]!,
				pictures.slice(first, last).join(' ')
			];
			// What links inside other links say is read again for each one around them. Addresses are read faster.
			total += text.join('').length + (link.getAttribute('href') ?? '').length / 4;
			if (total > 2 * MAX_TEXT) throw tooMuch();
			return [link, text];
		})
	);
}

/**
 * An email's HTML without scripts, styles, forms, hidden text or anything that has to be fetched, or null when it's
 * too much for a page or can't be cleaned. `picture` finds the address of a picture inside the email. `note` words
 * what follows a link that leads to another place than it says.
 */
export async function safeEmail(
	html: string,
	picture: (cid: string) => string | undefined,
	note: (link: string, ...said: LinkText) => string | undefined
): Promise<SafeEmail | null> {
	const p = await purify();
	try {
		return cleaned(p, html, picture, note);
	} catch {
		return null;
	} finally {
		email = null;
		// DOMPurify keeps what it left out until it's used again.
		p.removed = [];
	}
}

function cleaned(
	p: DOMPurify,
	...[html, picture, note]: Parameters<typeof safeEmail>
): SafeEmail | null {
	let tags = 0;
	for (let at = html.indexOf('<'); at >= 0; at = html.indexOf('<', at + 1))
		if (++tags > MAX_TAGS) return null;
	if (tooManyAttributes(html)) return null;
	const simpler = tooManyStyles(html, tags);
	// Browsers don't start <del> again, and a price that was struck out still has to look like it.
	const plainer = (_: string, end: string, name: string) =>
		`<${end}${/^s(?:trike)?$/i.test(name) ? 'del' : 'span'}`;
	const mail = (email = { picture, remote: 0, nodes: 0, steps: 0 });
	const fragment = p.sanitize(simpler ? html.replace(RESTARTED, plainer) : html, {
		...config(),
		ALLOWED_TAGS: EMAIL_TAGS,
		ALLOWED_ATTR: EMAIL_ATTRS,
		// A screen reader would say these instead of what's on the page.
		ALLOW_ARIA_ATTR: false,
		RETURN_DOM_FRAGMENT: true
	}) as unknown as DocumentFragment;
	const said = fragment.textContent;
	if (said.length > MAX_TEXT) return null;
	const copy = fragment.ownerDocument.createElement('div');
	copy.append(fragment.cloneNode(true));

	const make = (tag: string, text: string) => {
		const node = fragment.ownerDocument.createElement(tag);
		node.textContent = text;
		return node;
	};
	for (const image of fragment.querySelectorAll('img:not([src])')) {
		const alt = image.getAttribute('alt')?.trim();
		if (alt) image.replaceWith(make('i', `[${alt}]`));
		else image.remove();
	}
	const texts = linkTexts(fragment);
	let marked = 0;
	for (const link of fragment.querySelectorAll('a')) {
		const to = link.getAttribute('href') ?? '';
		if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(to)) {
			for (const name of ['href', 'target', 'rel']) link.removeAttribute(name);
			continue;
		}
		link.setAttribute('title', straight(to));
		// Copies write every address out, so only the page needs a note.
		const words = note(to, ...texts.get(link)!);
		if (!words) continue;
		const mark = make('span', words);
		// An email gets neither, so it can't write a note like this itself.
		mark.setAttribute('class', 'link-note');
		mark.setAttribute('role', 'note');
		// It's in the language of the page, not of the email.
		mark.setAttribute('dir', 'auto');
		link.after(' ', mark);
		marked++;
	}
	return {
		fragment,
		html: copy.innerHTML,
		remote: mail.remote,
		marked,
		words: /[^\s\p{Cf}\p{M}]/u.test(said),
		simpler
	};
}
