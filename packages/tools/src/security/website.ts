/** Security tools for people who run a website or write code. */
import { defineTool } from '../lib/util';

const studio = { version: 1, category: 'security', kind: 'studio', batch: 'none', env: 'main', temporary: true, offlineReady: true, params: [] } as const;

export const headers = defineTool({
	...studio,
	id: 'security.headers',
	title: 'Security headers checker',
	summary: 'Paste what your server sends, and see which security headers are missing or weak and what to send instead.',
	keywords: ['security headers', 'http headers check', 'content security policy', 'csp evaluator', 'csp generator', 'hsts', 'strict-transport-security', 'x-frame-options', 'clickjacking', 'permissions-policy', 'referrer-policy', 'cookie flags', 'samesite', 'httponly', 'cors', 'nginx security headers', 'htaccess headers', 'curl -I'],
	icon: 'globe-lock',
	accepts: ['application/har+json', 'text/plain'],
	maxFiles: 1,
	produces: ['text/plain'],
	params: [],
	ui: 'security-headers',
	seo: {
		title: 'Security headers and Content Security Policy checker',
		answer: 'Paste the answer of your own site to see what each security header does, what is missing and what to send instead. You also get the finished settings for your server. Nothing is asked over the network, so it works for sites that only you can reach, too.',
		steps: ['Type the address of your site, copy the command and run it in a terminal.', 'Paste what it shows. A HAR recording or only a Content-Security-Policy works as well.', 'Work through the list from the top, then copy the settings for your server.'],
		limits: ['It judges only the answer that you paste. Other pages can send something else, so check one behind the sign-in, too.', 'Good headers are one layer of protection. They don’t prove that a site is safe.'],
		faq: [
			{ q: 'Why can’t I just enter an address?', a: 'A web page isn’t allowed to read the headers of another site, and Tiffin has no server that could ask for you. The command asks your site directly, so nobody else learns about it.' },
			{ q: 'Which security header should I add first?', a: 'Strict-Transport-Security, and the missing flags of the cookie that keeps people signed in. Each takes one line and protects every visitor. A Content-Security-Policy helps most against injected scripts, but it needs testing.' },
			{ q: 'Is a Content-Security-Policy with \'unsafe-inline\' any good?', a: 'Not against injected scripts, which is its main purpose. It still limits where forms and connections may go. Give your own scripts a nonce or a hash, then remove \'unsafe-inline\'.' }
		]
	}
});
