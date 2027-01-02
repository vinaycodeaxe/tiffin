/** Security tools for people who run a website or write code. */
import { defineTool } from '../lib/util';

const studio = { version: 1, category: 'security', kind: 'studio', batch: 'none', env: 'main', temporary: true, offlineReady: true } as const;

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

export const secrets = defineTool({
	...studio,
	id: 'security.secrets',
	title: 'Secret scanner',
	summary: 'Find API keys, passwords and private keys in your code before somebody else does, also in old versions.',
	keywords: ['api key leak checker', 'find api keys in code', 'secret detection', 'gitleaks', 'trufflehog', 'betterleaks', 'leaked credentials', 'hardcoded password', 'exposed token', 'private key finder', 'scan git history', 'git secrets', 'env file', 'sarif', 'aws key', 'github token'],
	icon: 'folder-key',
	accepts: ['application/zip', 'text/*', 'application/json', 'application/yaml'],
	maxFiles: 1000,
	produces: ['text/csv', 'application/json'],
	params: [],
	ui: 'secret-scanner',
	seo: {
		title: 'API key leak checker: find secrets in your code',
		answer: 'Choose the folder of your project, and every key, password and token in its files is listed with the file and the line. With a Git project, old versions are checked as well, because a key that was deleted is still in there. Nothing is uploaded.',
		steps: ['Choose the main folder of your project, a ZIP or single files, or paste some code.', 'Look at what was found. The secrets stay masked until you want to see them.', 'Cancel each key at its service and make a new one. Save the report if others need it.'],
		limits: ['It knows the key formats of about 290 services. Others are found by their name and because they look random.', 'Packages, lock files and pictures are left out. Minified code is only checked for known formats.', 'It doesn’t try whether a key still works, because that would mean using it.'],
		faq: [
			{ q: 'Is it enough to delete the key from my code?', a: 'No. Git keeps every old version, and so does everybody who has a copy. Cancel the key at its service first, then make a new one and keep it outside the code.' },
			{ q: 'How do I check the Git history?', a: 'Choose the main folder of the project, where the hidden folder .git is. All versions in all branches, tags and stashes are read from it, without the Git program. Safari doesn’t hand over hidden folders, so choose a ZIP of the folder there.' },
			{ q: 'Something harmless is listed. How do I leave it out?', a: 'Write gitleaks:allow in a comment on the same line. Gitleaks and Betterleaks know it, too.' }
		]
	}
});
