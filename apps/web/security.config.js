// Single source of truth for Tiffin's security headers and hosting rules.
// Used by `vite preview` and the end-to-end test servers, written to build/staticwebapp.config.json for
// Azure Static Web Apps (scripts/write-swa-config.mjs) and to build/_headers for Cloudflare, and added
// (all but COOP/COEP) by the service worker to the pages it serves on hosts that can't send headers.
// No environment access here (the service worker bundles this file): callers pass `connect`, the
// origins besides the site's own that the app may download from (connectOrigins in site.config.js).

/**
 * Network rules for every response (documents AND workers).
 * @param {string[]} [connect]
 */
export function headerCsp(connect = []) {
	return {
		'default-src': ["'none'"],
		// 'unsafe-inline' is neutralised on pages by the hash-based <meta> CSP SvelteKit adds;
		// workers have no inline scripts. WASM needs 'wasm-unsafe-eval'.
		'script-src': ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"],
		'worker-src': ["'self'", 'blob:'],
		// The core promise: the app can only talk to its own origin (and its pack host, if separate).
		'connect-src': ["'self'", ...connect],
		'img-src': ["'self'", 'data:', 'blob:'],
		'media-src': ["'self'", 'blob:'],
		'style-src': ["'self'", "'unsafe-inline'"],
		'font-src': ["'self'", 'data:'],
		'manifest-src': ["'self'"],
		'frame-src': ["'none'"],
		'object-src': ["'none'"],
		'base-uri': ["'none'"],
		'form-action': ["'none'"],
		'frame-ancestors': ["'none'"]
	};
}

/**
 * Extra page-only rules (meta tag): hashed scripts + Trusted Types against DOM XSS. A page must satisfy
 * both policies, so `connect` matches the header's. This one counts from its tag on: the script in app.html
 * comes before it.
 * @param {string[]} [connect]
 */
export function pageCsp(connect = []) {
	return {
		'script-src': ['self', 'wasm-unsafe-eval'],
		'connect-src': ['self', ...connect],
		'object-src': ['none'],
		'base-uri': ['none'],
		'require-trusted-types-for': ['script'],
		'trusted-types': ['tiffin', 'default', 'svelte-trusted-html']
	};
}

/** @param {Record<string, string[]>} directives */
export function serializeCsp(directives) {
	return Object.entries(directives)
		.map(([k, v]) => `${k} ${v.join(' ')}`)
		.join('; ');
}

/**
 * Headers for every response. COEP `require-corp` still allows CORS-mode fetches from `connect`
 * origins that answer with Access-Control-Allow-Origin.
 * @param {string[]} [connect]
 * @returns {Record<string, string>}
 */
export function securityHeaders(connect = []) {
	return {
		'Content-Security-Policy': serializeCsp(headerCsp(connect)),
		'Cross-Origin-Opener-Policy': 'same-origin',
		'Cross-Origin-Embedder-Policy': 'require-corp',
		'Cross-Origin-Resource-Policy': 'same-origin',
		'Referrer-Policy': 'no-referrer',
		// Later visits start with HTTPS instead of a redirect to it.
		'Strict-Transport-Security': 'max-age=31536000',
		'X-Content-Type-Options': 'nosniff',
		'X-Frame-Options': 'DENY',
		// Camera and microphone for scanning and recording, display capture for screen recording.
		'Permissions-Policy':
			'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()'
	};
}

/** Hashed build files never change; everything else (pages, service worker, manifest…) is revalidated. */
export const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
// Without `no-transform`: Cloudflare would send pages uncompressed, five times as large. What it could do to them
// is switched off there (wrangler.jsonc), and after every deployment the live pages are compared with the build
// (.github/scripts/live-pages.mjs).
export const CACHE_REVALIDATE = 'public, no-cache';

// The same immutable object keys on both hosts. Only the selected origin belongs in connect-src.
export const R2_PACKS = 'https://packs.tiffin.tools/';
export const AZURE_PACKS = 'https://filekitpacks.blob.core.windows.net/packs/';

/** Hosting config files in the build, never served to (or cached for) browsers. */
export const HOST_FILES = [
	'/_headers',
	'/_redirects',
	'/.assetsignore',
	'/staticwebapp.config.json'
];

/**
 * Content type for every file extension the build may contain. Azure Static Web Apps refuses to serve
 * extensions it doesn't know, so the build fails on any extension missing here (write-swa-config.mjs).
 * @type {Record<string, string>}
 */
export const contentTypes = {
	'.avif': 'image/avif',
	'.bcmap': 'application/octet-stream',
	'.bin': 'application/octet-stream',
	'.css': 'text/css',
	'.csv': 'text/csv',
	'.data': 'application/octet-stream',
	'.gif': 'image/gif',
	'.html': 'text/html',
	'.icc': 'application/vnd.iccprofile',
	'.ico': 'image/x-icon',
	'.jpeg': 'image/jpeg',
	'.jpg': 'image/jpeg',
	'.js': 'text/javascript',
	'.json': 'application/json',
	'.md': 'text/markdown; charset=utf-8',
	'.mjs': 'text/javascript',
	'.mp3': 'audio/mpeg',
	'.mp4': 'video/mp4',
	'.onnx': 'application/octet-stream',
	'.ort': 'application/octet-stream',
	'.otf': 'font/otf',
	// Our changes to copyleft components, published with their sources (README → Licences).
	'.patch': 'text/plain; charset=utf-8',
	'.pdf': 'application/pdf',
	'.pfb': 'application/octet-stream',
	'.png': 'image/png',
	// Build scripts of copyleft components, published with their sources (README → Licences).
	'.sh': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.tflite': 'application/octet-stream',
	'.traineddata': 'application/octet-stream',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain; charset=utf-8',
	'.wasm': 'application/wasm',
	'.wav': 'audio/wav',
	'.webm': 'video/webm',
	'.webmanifest': 'application/manifest+json',
	'.webp': 'image/webp',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.xml': 'application/xml',
	'.zip': 'application/zip'
};

/**
 * Azure Static Web Apps configuration (staticwebapp.config.json) for a build served from a domain root.
 * @param {{ pages: string[], extensions: string[], headers: Record<string, string> }} build
 *   `pages`: prerendered pages as URL paths ('/tools/merge-pdf' for build/tools/merge-pdf.html);
 *   `extensions`: every file extension in the build; `headers`: securityHeaders(…) for every response.
 */
export function staticWebAppConfig({ pages, extensions, headers }) {
	const unknown = extensions.filter((e) => !Object.hasOwn(contentTypes, e));
	if (unknown.length)
		throw new Error(
			`No content type for ${unknown.join(', ')}: add it to contentTypes in security.config.js`
		);
	return {
		// '/tools/' and '/tools.html' redirect to '/tools', the URL the app links to.
		trailingSlash: 'never',
		// Only the first matching rule applies to a request.
		routes: [
			{ route: '/_app/immutable/*', headers: { 'Cache-Control': CACHE_IMMUTABLE } },
			// Vendored engines, in folders named after their content (vendor.config.js): never revalidated, as
			// Azure answers revalidations with a bare 304 that WebKit refuses for worker scripts.
			{ route: '/vendor/*', headers: { 'Cache-Control': CACHE_IMMUTABLE } },
			// Azure serves a prerendered x.html at '/x' itself. Spell out only pages that are also a folder of
			// other pages ('/tools'): a rule for each page would take this file past Azure's 20 KB limit.
			...pages
				.filter((page) => pages.some((other) => other.startsWith(`${page}/`)))
				.map((page) => ({ route: page, rewrite: `${page}.html` }))
		],
		// Unknown URLs get the app's own "not on the menu" page, still with status 404.
		responseOverrides: { 404: { rewrite: '/404.html', statusCode: 404 } },
		globalHeaders: { ...headers, 'Cache-Control': CACHE_REVALIDATE },
		mimeTypes: Object.fromEntries([...extensions].sort().map((e) => [e, contentTypes[e]]))
	};
}

/**
 * Workers Static Assets `_headers` file.
 * @param {Record<string, string>} headers securityHeaders(…) for every response
 */
export function cloudflareHeaders(headers) {
	const lines = ['/*', ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`)];
	lines.push(`  Cache-Control: ${CACHE_REVALIDATE}`);
	// Matching rules are joined, not overridden. These two also apply when a file is missing, which a rule in
	// Cloudflare puts right (wrangler.jsonc).
	for (const path of ['/_app/immutable/*', '/vendor/*'])
		lines.push('', path, '  ! Cache-Control', `  Cache-Control: ${CACHE_IMMUTABLE}`);
	// Static Assets supplies ETags but no publication date for the opt-in footer.
	lines.push('', '/_app/version.json', `  Last-Modified: ${new Date().toUTCString()}`);
	return lines.join('\n') + '\n';
}
