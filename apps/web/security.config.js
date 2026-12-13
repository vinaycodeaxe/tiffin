// Single source of truth for Tiffin's security headers.
// Used by `vite preview` and written to build/_headers for Cloudflare.

/** Network rules for every response (documents AND workers). */
export const headerCsp = {
	'default-src': ["'none'"],
	// 'unsafe-inline' is neutralised on pages by the hash-based <meta> CSP SvelteKit adds;
	// workers have no inline scripts. WASM needs 'wasm-unsafe-eval'.
	'script-src': ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"],
	'worker-src': ["'self'", 'blob:'],
	// The core promise: the app can only talk to its own origin.
	'connect-src': ["'self'"],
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

/** Extra page-only rules (meta tag): hashed scripts + Trusted Types against DOM XSS. */
export const pageCsp = {
	'script-src': ['self', 'wasm-unsafe-eval'],
	'connect-src': ['self'],
	'object-src': ['none'],
	'base-uri': ['none'],
	'require-trusted-types-for': ['script'],
	'trusted-types': ['tiffin', 'default', 'svelte-trusted-html']
};

/** @param {Record<string, string[]>} directives */
export function serializeCsp(directives) {
	return Object.entries(directives)
		.map(([k, v]) => `${k} ${v.join(' ')}`)
		.join('; ');
}

export const securityHeaders = {
	'Content-Security-Policy': serializeCsp(headerCsp),
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp',
	'Cross-Origin-Resource-Policy': 'same-origin',
	'Referrer-Policy': 'no-referrer',
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
	'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()'
};

/** Cloudflare Pages/Workers static-assets `_headers` file. */
export function cloudflareHeaders() {
	const lines = ['/*', ...Object.entries(securityHeaders).map(([k, v]) => `  ${k}: ${v}`)];
	lines.push('', '/_app/immutable/*', '  Cache-Control: public, max-age=31536000, immutable');
	lines.push('', '/vendor/*', '  Cache-Control: public, max-age=604800');
	lines.push('', '/service-worker.js', '  Cache-Control: no-cache');
	return lines.join('\n') + '\n';
}
