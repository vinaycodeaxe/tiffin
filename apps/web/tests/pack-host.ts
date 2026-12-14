import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { fileURLToPath } from 'node:url';
import manifest from '../../../packages/tools/src/ai/packs.json' with { type: 'json' };
import { packFileUrl } from '../../../packages/tools/src/lib/packs';
import { packsUrl } from '../site.config.js';
import { external } from './hosting';

/**
 * Global setup: tests of a site served on this machine (by the tests, or E2E_BASE_URL on localhost) never
 * download from the pack host (PACKS_URL on another site). Every browser goes through this proxy
 * (playwright.config.ts), which answers the pack host itself with the headers Azure Blob sends, from the copies
 * in static/models (`pnpm --filter web models`) or, for the Office engine, from the installed runtime, and
 * passes everything else through untouched. A proxy rather than page.route(): in WebKit, Playwright's routes don't see the requests a
 * service worker makes. The pack host is never contacted: a file without a local copy gets a 404, listed at
 * the end of the run. CI also points the pack host's name at the runner (.github/scripts/block-pack-host.mjs).
 */
export default async function packHost(): Promise<(() => Promise<void>) | undefined> {
	const origin = URL.canParse(packsUrl) ? new URL(packsUrl).origin : null;
	const local =
		!external || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(external).hostname);
	if (!origin || !local) return;
	const host = new URL(origin).host;
	const files = new Map(
		manifest
			.flatMap((p) => p.files)
			.map((f) => [packFileUrl({ assetUrl: (x) => x, packsUrl }, f.path), f] as const)
			.filter(([url]) => url.startsWith(`${origin}/`))
			.map(([url, f]) => [new URL(url).pathname, f])
	);
	const served = new Map<string, number>();
	const missing = new Set<string>();
	// The Office engine's chunks have no copies in static/: they're cut from the installed runtime, the very
	// bytes packs.json pins, once one is asked for. (A computed URL keeps the script out of the type check.)
	const officePack = new URL('../scripts/office-pack.mjs', import.meta.url).href;
	const { chunks } = (await import(officePack)) as {
		chunks: () => Iterable<{ path: string; data: Buffer }>;
	};
	let office: Map<string, Buffer> | undefined;
	/** A pack file's bytes on this machine, or null if there are none. */
	const content = (path: string): { size: number; send(res: ServerResponse): void } | null => {
		const copy = fileURLToPath(new URL(`../static${path}`, import.meta.url));
		if (existsSync(copy))
			return { size: statSync(copy).size, send: (res) => createReadStream(copy).pipe(res) };
		if (!path.startsWith('/models/libreoffice/')) return null;
		office ??= new Map([...chunks()].map((c) => [c.path, c.data]));
		const data = office.get(path);
		return data ? { size: data.length, send: (res) => res.end(data) } : null;
	};

	const answer = (req: IncomingMessage, res: ServerResponse) => {
		const path = new URL(req.url ?? '/', origin).pathname;
		const from = req.headers.origin;
		// CORS as the blob answers a site it allows, which is only when the request has an Origin.
		const cors: Record<string, string> = from
			? {
					'Access-Control-Allow-Origin': from,
					'Access-Control-Allow-Credentials': 'true',
					'Access-Control-Expose-Headers':
						'Content-Length,Content-Range,Content-Type,ETag,Accept-Ranges',
					Vary: 'Origin'
				}
			: {};
		if (req.method === 'OPTIONS') {
			res.writeHead(200, {
				...cors,
				'Access-Control-Allow-Methods': 'GET,HEAD',
				'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? ''
			});
			return res.end();
		}
		const file = files.get(path);
		const body = file && content(file.path);
		if (!body) {
			missing.add(path);
			res.writeHead(404, cors);
			return res.end();
		}
		const headers = {
			...cors,
			'Cache-Control': 'public, max-age=31536000, immutable',
			'Content-Type': path.endsWith('.json') ? 'application/json' : 'application/octet-stream',
			ETag: `"${file.sha256}"`
		};
		if (req.headers['if-none-match'] === headers.ETag) {
			res.writeHead(304, headers);
			return res.end();
		}
		res.writeHead(200, { ...headers, 'Content-Length': body.size });
		if (req.method === 'HEAD') return res.end();
		served.set(path, (served.get(path) ?? 0) + 1);
		body.send(res);
	};

	const tls = { ...certificate(new URL(origin).hostname), ALPNProtocols: ['http/1.1'] };
	const packServer = createServer(answer);
	const tunnels = new Set<Socket>();
	let forwarded = 0;
	let tunnelled = 0;
	// Plain http only arrives if a browser sends the local site through the proxy (it's told not to).
	const proxy = createServer((req, res) => {
		forwarded++;
		const upstream = request(req.url!, { method: req.method, headers: req.headers }, (r) => {
			res.writeHead(r.statusCode ?? 502, r.headers);
			r.pipe(res);
		});
		upstream.on('error', () => res.destroy());
		req.pipe(upstream);
	});
	proxy.on('connect', (req: IncomingMessage, socket: Socket, head: Buffer) => {
		tunnels.add(socket);
		socket.on('close', () => tunnels.delete(socket));
		socket.on('error', () => {});
		const target = new URL(`https://${req.url}`);
		if (target.host === host) {
			socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
			const secure = new TLSSocket(socket, { isServer: true, ...tls });
			secure.on('error', () => {});
			packServer.emit('connection', secure);
			return;
		}
		tunnelled++;
		const upstream = connect(
			Number(target.port) || 443,
			target.hostname.replace(/^\[|\]$/g, ''),
			() => {
				socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
				if (head.length) upstream.write(head);
				upstream.pipe(socket);
				socket.pipe(upstream);
			}
		);
		upstream.on('error', () => socket.destroy());
		socket.on('close', () => upstream.destroy());
	});
	await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
	// Read by playwright.config.ts in each worker (they start after global setup).
	process.env.E2E_PACK_PROXY = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

	return async () => {
		for (const socket of tunnels) socket.destroy();
		proxy.closeAllConnections();
		await new Promise((resolve) => proxy.close(resolve));
		const downloads = [...served.values()].reduce((a, b) => a + b, 0);
		console.log(
			`Pack host ${host}: ${downloads} downloads answered from local copies, none from the host` +
				` (also through the proxy: ${tunnelled} connections to other sites, ${forwarded} plain-http requests).`
		);
		if (missing.size)
			console.warn(
				`No local copy, answered 404 (pnpm --filter web models): ${[...missing].sort().join(', ')}`
			);
	};
}

/** A throwaway self-signed certificate for the pack host: the browsers here ignore certificate errors. */
function certificate(hostname: string): { key: Buffer; cert: Buffer } {
	const dir = mkdtempSync(join(tmpdir(), 'tiffin-e2e-pack-host-'));
	try {
		execFileSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-nodes',
				'-days',
				'7',
				'-subj',
				`/CN=${hostname}`
			].concat(['-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')]),
			{ stdio: 'pipe' }
		);
		return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
	} catch (e) {
		throw new Error("The pack host's local stand-in needs openssl for its certificate", {
			cause: e
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
