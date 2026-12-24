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

/** Emails get no classes, form fields or fold-outs. A few old tags keep lines and paragraphs apart. */
const EMAIL_TAGS = [
	...TAGS.filter((tag) => !['input', 'details', 'summary'].includes(tag)),
	'address',
	'center',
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
/** Preview lines and tracking text that the sender hid. */
const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all)/i;

interface HtmlPolicy {
	createHTML(s: string): unknown;
	createScriptURL(s: string): unknown;
}

let purifier: Promise<DOMPurify> | null = null;
let policy: HtmlPolicy | null | undefined;
/** Whether the sanitising in progress keeps pictures from other sites from loading. */
let blockRemote = false;
/** What an email being sanitised needs: the pictures it brought along, and a count of the ones it didn't. */
let email: { picture: (cid: string) => string | undefined; remote: number } | null = null;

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
			// Called from the prototype: a form's own fields can stand in for its methods.
			if (
				email &&
				node instanceof Element &&
				HIDDEN.test(Element.prototype.getAttribute.call(node, 'style') ?? '')
			)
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
}

/** Links to compare with what they say: "bank.example" can lead anywhere. File names look like addresses too. */
const ADDRESS =
	/^\s*(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+(?!(?:pdf|docx?|xlsx?|pptx?|html?|png|jpe?g|gif|zip|txt|csv|ics)\b)\p{L}{2,})(?=[/:?#\s]|$)/iu;
const hostOf = (address: string) =>
	URL.canParse(address) ? new URL(address).hostname.replace(/^www\./, '') : '';
/** The same host or a part of it. evilbank.example is no part of bank.example. */
const sameSite = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/**
 * An email's HTML without scripts, styles, forms, hidden text or anything that has to be fetched. `picture` finds
 * the address of a picture inside the email, and `goesTo` words the note after a link that names another site.
 */
export async function safeEmail(
	html: string,
	picture: (cid: string) => string | undefined,
	goesTo: (host: string) => string
): Promise<SafeEmail> {
	const p = await purify();
	const mail = (email = { picture, remote: 0 });
	let fragment: DocumentFragment;
	try {
		fragment = p.sanitize(html, {
			...config(),
			ALLOWED_TAGS: EMAIL_TAGS,
			ALLOWED_ATTR: EMAIL_ATTRS,
			RETURN_DOM_FRAGMENT: true
		}) as unknown as DocumentFragment;
	} finally {
		email = null;
	}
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
	const elsewhere: [HTMLAnchorElement, string][] = [];
	for (const link of fragment.querySelectorAll('a')) {
		const to = link.getAttribute('href') ?? '';
		if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(to)) {
			for (const name of ['href', 'target', 'rel']) link.removeAttribute(name);
			continue;
		}
		link.setAttribute('title', to);
		const real = hostOf(to);
		const said = hostOf(`http://${ADDRESS.exec(link.textContent)?.[1] ?? ''}`);
		if (real && said && !sameSite(real, said)) elsewhere.push([link, real]);
	}
	const copy = fragment.ownerDocument.createElement('div');
	copy.append(fragment.cloneNode(true));
	// Copies write every address out, so only the page needs a note.
	for (const [link, host] of elsewhere) link.after(' ', make('strong', goesTo(host)));
	return { fragment, html: copy.innerHTML, remote: mail.remote };
}
