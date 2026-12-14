// Cloudflare Worker in front of the static build: serves AI models from R2 (some exceed the
// 25 MiB static-asset limit) with the same security headers as every other response.
import { securityHeaders as headersFor } from '../security.config.js';

// Model files aren't documents or workers, so the pack host (connect-src) doesn't matter here.
const securityHeaders = headersFor();

interface R2Object {
	body: ReadableStream;
	httpEtag: string;
	size: number;
}

interface Env {
	ASSETS: { fetch(request: Request): Promise<Response> };
	MODELS: { get(key: string): Promise<R2Object | null> };
}

const TYPES: Record<string, string> = {
	onnx: 'application/octet-stream',
	json: 'application/json; charset=utf-8',
	gz: 'application/gzip'
};

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		if (!url.pathname.startsWith('/models/')) return env.ASSETS.fetch(request);
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return new Response('Method not allowed', { status: 405 });

		const object = await env.MODELS.get(decodeURIComponent(url.pathname.slice(1)));
		if (!object) return new Response('Not found', { status: 404, headers: securityHeaders });

		const headers = new Headers(securityHeaders);
		headers.set(
			'Content-Type',
			TYPES[url.pathname.split('.').pop() ?? ''] ?? 'application/octet-stream'
		);
		headers.set('Content-Length', String(object.size));
		headers.set('ETag', object.httpEtag);
		// Model files are pinned by SHA-256 and never change in place.
		headers.set('Cache-Control', 'public, max-age=31536000, immutable');
		if (request.headers.get('If-None-Match') === object.httpEtag)
			return new Response(null, { status: 304, headers });
		return new Response(request.method === 'HEAD' ? null : object.body, { headers });
	}
};
