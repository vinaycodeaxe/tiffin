/**
 * Writes the headers as settings for a server. What an answer already has right stays as it is, the policy starts as
 * Report-Only, and comments say what each server does differently. Checked in January 2027 by running the settings on
 * nginx 1.31, Apache 2.4, Caddy 2.11, Express 5 and Cloudflare's own tool, in front of a site with bad headers.
 */
import type { Check, Report } from './check';
import { withFrames } from './csp';
import type { Loaded } from './read';

export type Server = 'nginx' | 'apache' | 'caddy' | 'iis' | 'express' | 'files' | 'vercel';
export const SERVERS: { id: Server; name: string; file: string; type: string }[] = [
	{ id: 'nginx', name: 'Nginx', file: 'security-headers.conf', type: 'text/plain' },
	{ id: 'apache', name: 'Apache', file: '.htaccess', type: 'text/plain' },
	{ id: 'caddy', name: 'Caddy', file: 'Caddyfile', type: 'text/plain' },
	{ id: 'iis', name: 'IIS', file: 'web.config', type: 'application/xml' },
	{ id: 'express', name: 'Express (Node.js)', file: 'app.js', type: 'text/javascript' },
	{ id: 'files', name: 'Cloudflare, Netlify', file: '_headers', type: 'text/plain' },
	{ id: 'vercel', name: 'Vercel', file: 'vercel.json', type: 'application/json' }
];

/**
 * Services that many sites use, and what each one's own documentation says a policy has to allow (checked in January 2027):
 * developers.google.com/tag-platform/security/guides/csp, docs.stripe.com/security/guide, developer.paypal.com,
 * developers.cloudflare.com/turnstile, developers.google.com/recaptcha/docs/faq.
 */
export const SERVICES: { id: string; name: string; sources: Record<string, string[]> }[] = [
	{ id: 'analytics', name: 'Google Analytics', sources: { 'script-src': ['https://www.googletagmanager.com'], 'img-src': ['https://www.googletagmanager.com', 'https://*.google-analytics.com'], 'connect-src': ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.google.com'] } },
	{ id: 'fonts', name: 'Google Fonts', sources: { 'style-src': ['https://fonts.googleapis.com'], 'font-src': ['https://fonts.gstatic.com'] } },
	{ id: 'maps', name: 'Google Maps', sources: { 'frame-src': ['https://www.google.com'] } },
	{ id: 'youtube', name: 'YouTube', sources: { 'frame-src': ['https://www.youtube.com', 'https://www.youtube-nocookie.com'] } },
	{ id: 'recaptcha', name: 'reCAPTCHA', sources: { 'script-src': ['https://www.google.com/recaptcha/', 'https://www.gstatic.com/recaptcha/'], 'frame-src': ['https://www.google.com/recaptcha/', 'https://recaptcha.google.com/recaptcha/'] } },
	{ id: 'turnstile', name: 'Cloudflare Turnstile', sources: { 'script-src': ['https://challenges.cloudflare.com'], 'frame-src': ['https://challenges.cloudflare.com'] } },
	{ id: 'razorpay', name: 'Razorpay', sources: { 'script-src': ['https://*.razorpay.com'], 'img-src': ['https://*.razorpay.com'], 'connect-src': ['https://*.razorpay.com'], 'frame-src': ['https://*.razorpay.com'] } },
	{ id: 'stripe', name: 'Stripe', sources: { 'script-src': ['https://js.stripe.com', 'https://*.js.stripe.com'], 'connect-src': ['https://api.stripe.com'], 'frame-src': ['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'] } },
	{ id: 'paypal', name: 'PayPal', sources: Object.fromEntries(['script-src', 'img-src', 'connect-src', 'frame-src'].map((d) => [d, ['https://*.paypal.com', 'https://*.paypalobjects.com']])) }
];

export interface Wishes {
	/** IDs from SERVICES. */
	services: string[];
	/** From a recording: what the page really loaded. */
	loaded: Loaded[];
	/** All subdomains have HTTPS, so the rule can include them. */
	subdomains: boolean;
	/** The site asks for the camera, the microphone or the location. */
	features: boolean;
	/** Only report at first. */
	reportOnly: boolean;
}

/** A policy for a site that has its scripts in files. Styles in the page are common and do little harm. */
export function buildPolicy({ services, loaded }: Pick<Wishes, 'services' | 'loaded'>): string {
	const lines: Record<string, string[]> = {
		'default-src': ["'self'"], 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'], 'font-src': ["'self'"], 'connect-src': ["'self'"], 'media-src': [], 'frame-src': [], 'worker-src': []
	};
	const add = (directive: string, source: string) => {
		const line = lines[directive];
		if (!line || line.includes(source)) return;
		// Once a directive has a line of its own, default-src no longer counts for it.
		if (!line.length) line.push("'self'");
		if (source !== "'self'") line.push(source);
	};
	for (const { directive, source } of loaded) add(directive, source);
	for (const { id, sources } of SERVICES) if (services.includes(id)) for (const [directive, list] of Object.entries(sources)) for (const source of list) add(directive, source);
	return [
		...Object.entries(lines).filter(([, list]) => list.length).map(([name, list]) => `${name} ${list.join(' ')}`),
		"object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"
	].join('; ');
}

export interface Plan {
	headers: [name: string, value: string][];
	/** Headers that the server shouldn't send. */
	remove: string[];
	/** Headers that are sent today too, perhaps by the program behind the server. Otherwise they'd come twice. */
	replace: string[];
	/** http:// doesn't lead to https:// yet. */
	redirect: boolean;
	/** The policy has a nonce, which is new for every answer. Only the program that makes the page can write it. */
	nonce: boolean;
}

/** The headers to send. Without a report, all of them. */
export function planHeaders(report: Report | null, wishes: Wishes): Plan {
	const check = (id: string): Check | undefined => report?.checks.find((c) => c.id === id);
	const headers: Plan['headers'] = [];
	const replace: string[] = [];
	const put = (id: string, name: string, value: string) => {
		const found = check(id);
		const now = found?.values[0];
		const good = found?.state === 'good' && found.name.toLowerCase() === name.toLowerCase() && now !== undefined;
		if (now !== undefined) replace.push(name);
		headers.push([name, good ? now : value]);
	};
	put('hsts', 'Strict-Transport-Security', `max-age=31536000${wishes.subdomains ? '; includeSubDomains' : ''}`);
	const policies = report?.policies ?? [];
	const nonce = policies.some((p) => p.where === 'header' && /'nonce-/i.test(p.text));
	if (!nonce && policies.length && policies.every((p) => p.where === 'header' && p.enforced) && !report!.policyNotes.some((n) => n.weight > 1 && n.directive !== 'frame-ancestors')) {
		// As one header. Most servers only keep the last of two with the same name.
		headers.push(['Content-Security-Policy', policies.map(withFrames).join(', ')]);
		replace.push('Content-Security-Policy');
	} else if (!nonce) {
		headers.push([`Content-Security-Policy${wishes.reportOnly ? '-Report-Only' : ''}`, buildPolicy(wishes)]);
		// A policy that's there stays until the new one blocks things itself.
		if (policies.some((p) => p.where === 'header' && p.enforced !== wishes.reportOnly)) replace.push(headers.at(-1)![0]);
	}
	const framed = check('framing');
	const strict = framed?.state === 'good' && framed.values.some((v) => /^(?:deny|frame-ancestors 'none')$/i.test(v));
	headers.push(['X-Frame-Options', strict ? 'DENY' : 'SAMEORIGIN']);
	if (framed?.values.some((v) => !v.startsWith('frame-ancestors'))) replace.push('X-Frame-Options');
	put('nosniff', 'X-Content-Type-Options', 'nosniff');
	put('referrer', 'Referrer-Policy', 'strict-origin-when-cross-origin');
	if (!wishes.features || check('permissions')?.state === 'good') put('permissions', 'Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	put('coop', 'Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
	const unwanted = (report?.checks ?? []).filter((c) => c.state === 'old' || c.state === 'shown').map((c) => c.name);
	return { headers, remove: unwanted.length || report ? unwanted : ['Server', 'X-Powered-By'], replace, redirect: check('redirect')?.state === 'missing', nonce };
}

const has = (list: string[], name: string) => list.some((n) => n.toLowerCase() === name);
const others = (list: string[]) => list.filter((n) => n.toLowerCase() !== 'server');
const quoted = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;
const xml = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const WRITERS: Record<Server, (plan: Plan, site: string) => string[]> = {
	nginx: ({ headers, remove, replace, redirect }, site) => [
		...(redirect ? ['# A server block of its own, for http://', 'server {', '    listen 80;', '    listen [::]:80;', `    server_name ${site};`, '    return 301 https://$host$request_uri;', '}', '', `# Inside the server block for https://${site}`] : ['# Save this as security-headers.conf beside nginx.conf, and write "include security-headers.conf;" into the server block of your site.', '# Test it with "nginx -t", then reload.']),
		'# A location with an add_header of its own drops all of these. Repeat them there,',
		'# or use "add_header_inherit merge;" (nginx 1.29.3 and later).',
		// A dollar sign would start a variable, and nginx has no way to write one in a value.
		...headers.map(([name, value]) => `add_header ${name} ${quoted(value.replaceAll('$', ''))} always;`),
		...(has(remove, 'server') ? ['server_tokens off;'] : []),
		...[...new Set([...others(remove), ...replace])].flatMap((name, i) => [...(i ? [] : ['', '# Headers from a program behind nginx, which would be sent twice']), `proxy_hide_header ${name};`, `fastcgi_hide_header ${name};`])
	],
	apache: ({ headers, remove, replace, redirect }) => [
		...(redirect ? ['<IfModule mod_rewrite.c>', '    RewriteEngine On', '    RewriteCond %{HTTPS} off', '    RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]', '</IfModule>', ''] : []),
		'# In .htaccess or in the VirtualHost of your site. Apache needs the module mod_headers (a2enmod headers).', '<IfModule mod_headers.c>',
		// Apache keeps two lists of headers, and a program such as PHP writes into the other one.
		...[...new Set([...others(remove), ...replace])].flatMap((name) => [`    Header onsuccess unset ${name}`, ...(has(remove, name.toLowerCase()) ? [`    Header always unset ${name}`] : [])]),
		// A percent sign would start a variable.
		...headers.map(([name, value]) => `    Header always set ${name} ${quoted(value).replaceAll('%', '%%')}`),
		'</IfModule>',
		...(has(remove, 'server') ? ['', '# This line only works in the main settings (httpd.conf or apache2.conf), not in .htaccess:', '# ServerTokens Prod'] : [])
	],
	caddy: ({ headers, remove }, site) => [
		`${site} {`, '    header {',
		...headers.map(([name, value]) => `        ${name} ${quoted(value)}`),
		...remove.map((name) => `        -${name}`),
		'        defer', '    }', '}'
	],
	iis: ({ headers, remove }) => [
		'<?xml version="1.0" encoding="utf-8"?>', '<configuration>', '  <system.webServer>', '    <httpProtocol>', '      <customHeaders>',
		...[...new Set([...others(remove), ...headers.map(([name]) => name)])].map((name) => `        <remove name="${xml(name)}" />`),
		...headers.map(([name, value]) => `        <add name="${xml(name)}" value="${xml(value)}" />`),
		'      </customHeaders>', '    </httpProtocol>',
		...(has(remove, 'server') ? ['    <security>', '      <!-- Windows Server 2019 and later -->', '      <requestFiltering removeServerHeader="true" />', '    </security>'] : []),
		'  </system.webServer>',
		...(has(remove, 'x-aspnet-version') ? ['  <system.web>', '    <httpRuntime enableVersionHeader="false" />', '  </system.web>'] : []),
		'</configuration>'
	],
	express: ({ headers, remove }) => [
		'// Before your routes', "app.disable('x-powered-by');", 'app.use((req, res, next) => {', '  res.set({',
		...headers.map(([name, value], i) => `    '${name}': ${JSON.stringify(value)}${i < headers.length - 1 ? ',' : ''}`),
		'  });',
		...others(remove).filter((n) => n.toLowerCase() !== 'x-powered-by').map((name) => `  res.removeHeader('${name}');`),
		'  next();', '});'
	],
	files: ({ headers }) => ['# In the folder that you publish. Counts for files, not for answers from your own functions.', '/*', ...headers.map(([name, value]) => `  ${name}: ${value}`)],
	vercel: ({ headers }) => JSON.stringify({ headers: [{ source: '/(.*)', headers: headers.map(([key, value]) => ({ key, value })) }] }, null, 2).split('\n')
};

/** Header names can come from what was pasted. Only real ones get into a configuration. */
const real = (name: string) => /^[\w-]{1,80}$/.test(name);

/** `site` is a host name. */
export function writeConfig(server: Server, plan: Plan, site = 'example.com'): string {
	const host = /^[a-z\d.-]{1,253}$/i.test(site) ? site : 'example.com';
	const clean = { ...plan, headers: plan.headers.map(([n, v]): [string, string] => [n, v.replace(/[\r\n]+/g, ' ')]), remove: plan.remove.filter(real), replace: plan.replace.filter(real) };
	return WRITERS[server](clean, host).join('\n') + '\n';
}
