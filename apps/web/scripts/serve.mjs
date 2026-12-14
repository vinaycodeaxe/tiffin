#!/usr/bin/env node
// Serves build/ for end-to-end tests and manual checks, the way the site is hosted:
//   --mode swa      Azure Static Web Apps, at the root, following build/staticwebapp.config.json: its
//                   headers, routes, content types (other file types → 404) and 404 page, and the URL
//                   handling Azure shows with trailingSlash 'never' (checked against filekit.page):
//                   a route also matches its path with a trailing slash ('/tools/' → tools.html), '/x.html'
//                   redirects to '/x', '/x' serves x.html and '/x/' redirects to '/x' when x.html exists.
//                   Like Azure, every file has the same ETag (one per deployment), and a request with a
//                   matching If-None-Match gets a bare 304: no headers but Date, not even the security ones.
//   --mode subpath  a static host without custom headers (like GitHub Pages) under BASE_PATH:
//                   '/x' → x.html, '/dir' → 301 '/dir/', and 404.html with status 404 for anything else.
// Usage: node scripts/serve.mjs --mode swa|subpath [--port 4173]
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { contentTypes } from '../security.config.js';
import { basePath } from '../site.config.js';

const { values } = parseArgs({
	options: { mode: { type: 'string', default: 'swa' }, port: { type: 'string', default: '4173' } }
});
const port = Number(values.port);
const root = fileURLToPath(new URL('../build', import.meta.url));

/** Build file for a URL path, if there is one. */
function file(path) {
	const target = normalize(join(root, path));
	if (target !== root && !target.startsWith(root + sep)) return null;
	try {
		return statSync(target).isFile() ? target : null;
	} catch {
		return null;
	}
}

/** @param {import('node:http').ServerResponse} res */
function send(res, status, path, headers, head) {
	res.writeHead(status, { ...headers, 'Content-Length': statSync(path).size });
	if (head) res.end();
	else createReadStream(path).pipe(res);
}

function swa() {
	if (basePath)
		throw new Error('Azure Static Web Apps serves the site from the root: unset BASE_PATH');
	const configFile = join(root, 'staticwebapp.config.json');
	let config;
	try {
		config = JSON.parse(readFileSync(configFile, 'utf8'));
	} catch {
		throw new Error(
			`No ${configFile}: build with \`pnpm build\` first, with the same BASE_PATH as the tests (unset for this server)`
		);
	}
	const routes = (config.routes ?? []).map((r) => {
		const star = r.route.indexOf('*');
		if (star !== -1 && star !== r.route.length - 1)
			throw new Error(`serve.mjs doesn't support the route pattern ${r.route}`);
		const prefix = star === -1 ? null : r.route.slice(0, -1);
		return {
			...r,
			test: (/** @type {string} */ p) =>
				prefix === null ? p === r.route || p === `${r.route}/` : p.startsWith(prefix)
		};
	});
	/** Global headers, with a route's headers replacing (or, when empty, removing) ones of the same name. */
	const headers = (extra = {}) => {
		const out = new Map(
			Object.entries(config.globalHeaders ?? {}).map(([k, v]) => [k.toLowerCase(), [k, v]])
		);
		for (const [k, v] of Object.entries(extra)) out.set(k.toLowerCase(), [k, v]);
		return Object.fromEntries([...out.values()].filter(([, v]) => v !== ''));
	};
	const typeOf = (path) => config.mimeTypes?.[extname(path).toLowerCase()];
	// Azure's validators: one ETag for the whole deployment, and the deployment's time.
	const version = readFileSync(join(root, '_app/version.json'));
	const etag = `"${parseInt(createHash('sha256').update(version).digest('hex').slice(0, 7), 16)}"`;
	const lastModified = statSync(join(root, '_app/version.json')).mtime.toUTCString();
	/** Azure answers a matching If-None-Match with a 304 that carries only Date. */
	const unchanged = (req, res) => {
		const tags = req.headers['if-none-match']?.split(',').map((t) => t.trim().replace(/^W\//, ''));
		if (!tags?.some((t) => t === etag || t === '*')) return false;
		res.writeHead(304).end();
		return true;
	};
	const validators = { ETag: etag, 'Last-Modified': lastModified };

	return (req, res, url, path, head) => {
		const redirect = (status, location) => {
			res.writeHead(status, { ...headers(), Location: location + url.search }).end();
		};
		const never = config.trailingSlash === 'never';
		const rule = routes.find((r) => r.test(path) && (!r.methods || r.methods.includes(req.method)));
		if (rule?.redirect) return redirect(rule.statusCode ?? 302, rule.redirect);
		if (!rule && never) {
			if (path.endsWith('.html')) return redirect(301, path.slice(0, -'.html'.length));
			if (path.length > 1 && path.endsWith('/') && file(`${path.slice(0, -1)}.html`))
				return redirect(301, path.slice(0, -1));
		}
		const target = rule?.rewrite ?? path;
		const found = target.endsWith('/')
			? file(`${target}index.html`)
			: (file(target) ?? (never ? file(`${target}.html`) : null));
		// Like Static Web Apps, never serve a file type the configuration doesn't name.
		if (found && typeOf(found)) {
			if (unchanged(req, res)) return;
			return send(
				res,
				rule?.statusCode ?? 200,
				found,
				{ ...headers(rule?.headers), 'Content-Type': typeOf(found), ...validators },
				head
			);
		}
		const notFound = config.responseOverrides?.['404'];
		const page = notFound?.rewrite && file(notFound.rewrite);
		if (notFound?.redirect) return redirect(notFound.statusCode ?? 302, notFound.redirect);
		if (page)
			return send(
				res,
				notFound.statusCode ?? 404,
				page,
				{ ...headers(), 'Content-Type': typeOf(page) },
				head
			);
		res.writeHead(404, headers()).end('Not found');
	};
}

function subpath() {
	// Roughly what GitHub Pages sends: no CSP, COOP/COEP or other security headers.
	const headers = (path) => ({
		'Content-Type': contentTypes[extname(path).toLowerCase()] ?? 'application/octet-stream',
		'Cache-Control': 'max-age=600'
	});
	const isDir = (path) => {
		try {
			return statSync(join(root, path)).isDirectory();
		} catch {
			return false;
		}
	};
	return (req, res, url, path, head) => {
		const moved = () => res.writeHead(301, { Location: `${url.pathname}/${url.search}` }).end();
		if (basePath && path === basePath) return moved();
		if (!path.startsWith(`${basePath}/`)) return void res.writeHead(404).end('Not found');
		const rel = path.slice(basePath.length);
		let found;
		if (rel.endsWith('/')) found = file(`${rel}index.html`);
		else {
			found = file(rel) ?? file(`${rel}.html`);
			if (!found && isDir(rel)) return moved();
		}
		if (found) return send(res, 200, found, headers(found), head);
		const page = file('/404.html');
		if (page) return send(res, 404, page, headers(page), head);
		res.writeHead(404).end('Not found');
	};
}

const modes = { swa, subpath };
if (!Object.hasOwn(modes, values.mode))
	throw new Error(`--mode must be one of ${Object.keys(modes).join(', ')}`);
const handle = modes[values.mode]();

createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const head = req.method === 'HEAD';
	if (req.method !== 'GET' && !head) return void res.writeHead(405).end();
	let path;
	try {
		path = decodeURIComponent(url.pathname);
	} catch {
		return void res.writeHead(400).end();
	}
	handle(req, res, url, path, head);
}).listen(port, () => console.log(`${values.mode}: http://localhost:${port}${basePath}/`));
