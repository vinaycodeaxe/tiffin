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

interface HtmlPolicy {
	createHTML(s: string): unknown;
	createScriptURL(s: string): unknown;
}

let purifier: Promise<DOMPurify> | null = null;
let policy: HtmlPolicy | null | undefined;
/** Whether the sanitising in progress keeps pictures from other sites from loading. */
let blockRemote = false;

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
		p.addHook('afterSanitizeAttributes', (node) => {
			if (!(node instanceof Element)) return;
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
