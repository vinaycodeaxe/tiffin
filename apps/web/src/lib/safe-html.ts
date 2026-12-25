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

/** More tags and pieces of text than this keep the page busy for seconds. A long thread has a fifth of it. */
const MAX_NODES = 100_000;
/** Characters. The longest emails people write have a tenth of it. */
const MAX_TEXT = 1_000_000;
/** How many elements a browser may make of the file, before they can be counted. */
const MAX_ELEMENTS = 500_000;
/** Styles that a browser starts again in every paragraph until they end. 20 KB of them can make a million elements. */
const RESTARTED =
	/<(\/?)(?:b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u)(?=[\s/>])([^>]*)/gi;
/** Attributes that surely end at the first ">": none is hidden in a value. */
const SIMPLE = /^(?:\s+[\w-]+(?:=(?:"[^"]*"|'[^']*'|[^\s"'=]+))?)*\s*$/;

interface HtmlPolicy {
	createHTML(s: string): unknown;
	createScriptURL(s: string): unknown;
}

let purifier: Promise<DOMPurify> | null = null;
let policy: HtmlPolicy | null | undefined;
/** Whether the sanitising in progress keeps pictures from other sites from loading. */
let blockRemote = false;
/** What an email being sanitised needs: the pictures it brought along, a count of the ones it didn't, and its size. */
let email: {
	picture: (cid: string) => string | undefined;
	remote: number;
	nodes: number;
} | null = null;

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
		p.addHook('uponSanitizeElement', (node) => {
			if (!email) return;
			if (++email.nodes > MAX_NODES) throw new Error('Too much for a page');
			if (!(node instanceof Element)) return;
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
	if (!node.hasAttribute('alt')) node.setAttribute('alt', '');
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

/** Whether a browser could make more elements of this HTML than a page can take, out of styles that never end. */
function tooManyStyles(html: string, tags: number): boolean {
	const kinds = new Set<string>();
	let odd = 0;
	for (const [tag, end, attributes] of html.matchAll(RESTARTED)) {
		if (end) continue;
		if (SIMPLE.test(attributes!)) kinds.add(tag);
		else odd++;
		// Of the same style, a browser keeps three open at most.
		if (tags * (3 * kinds.size + odd) > MAX_ELEMENTS) return true;
	}
	return false;
}

const INLINE = new Set(
	'a abbr b code del em i img ins kbd s small span strike strong sub sup tt u wbr'.split(' ')
);

/** What each link says, alone and with what touches it: people read "bank.example/" and a link "login" as one address. */
function linkTexts(fragment: DocumentFragment): Map<Element, [string, string]> {
	let all = '';
	const places: [Element, number, number][] = [];
	const read = (parent: Node) => {
		for (let node = parent.firstChild; node; node = node.nextSibling) {
			if (!(node instanceof Element)) {
				all += node.textContent ?? '';
				continue;
			}
			const apart = INLINE.has(node.localName) ? '' : '\n';
			all += apart;
			const from = all.length;
			if (node.localName === 'img') all += ` ${node.getAttribute('alt') ?? ''} `;
			read(node);
			if (node.localName === 'a') places.push([node, from, all.length]);
			all += apart;
		}
	};
	read(fragment);
	return new Map(
		places.map(([link, from, to]) => {
			const text = all.slice(from, to);
			// The name of a site has 253 characters at most.
			const before = /[\S\u2009\u200a]*$/.exec(all.slice(Math.max(0, from - 253), from))![0];
			const after = /^[\S\u2009\u200a]*/.exec(all.slice(to, to + 253))![0];
			return [link, [text, before + text + after]];
		})
	);
}

/**
 * An email's HTML without scripts, styles, forms, hidden text or anything that has to be fetched, or null when it's
 * too much for a page. `picture` finds the address of a picture inside the email. `note` words what follows a link
 * that leads to another place than it says.
 */
export async function safeEmail(
	html: string,
	picture: (cid: string) => string | undefined,
	note: (link: string, text: string, around: string) => string | undefined
): Promise<SafeEmail | null> {
	let tags = 0;
	for (let at = html.indexOf('<'); at >= 0; at = html.indexOf('<', at + 1))
		if (++tags > MAX_NODES) return null;
	const simpler = tooManyStyles(html, tags);
	const p = await purify();
	const mail = (email = { picture, remote: 0, nodes: 0 });
	let fragment: DocumentFragment;
	try {
		fragment = p.sanitize(simpler ? html.replace(RESTARTED, '<$1span$2') : html, {
			...config(),
			ALLOWED_TAGS: EMAIL_TAGS,
			ALLOWED_ATTR: EMAIL_ATTRS,
			// A screen reader would say these instead of what's on the page.
			ALLOW_ARIA_ATTR: false,
			RETURN_DOM_FRAGMENT: true
		}) as unknown as DocumentFragment;
	} catch {
		return null;
	} finally {
		email = null;
	}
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
		link.setAttribute('title', to);
		// Copies write every address out, so only the page needs a note.
		const words = note(to, ...texts.get(link)!);
		if (!words) continue;
		const mark = make('span', words);
		// An email gets neither, so it can't write a note like this itself.
		mark.setAttribute('class', 'link-note');
		mark.setAttribute('role', 'note');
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
