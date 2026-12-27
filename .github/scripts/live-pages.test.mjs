import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { brotliCompressSync } from 'node:zlib';
import { livePages } from './live-pages.mjs';

const HEADERS = {
	'Cache-Control': 'public, no-cache',
	'Cross-Origin-Embedder-Policy': 'require-corp',
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Strict-Transport-Security': 'max-age=31536000'
};
const FILES = {
	'index.html': '<!doctype html><title>Home</title><p>नमस्ते</p>',
	'tools.html': '<!doctype html><title>Tools</title>',
	'tools/merge-pdf.html': '<!doctype html><title>Merge PDF</title>',
	'404.html': '<!doctype html><title>Page not found</title>',
	'_app/version.json': '{"version":"new"}',
	'_app/immutable/start.js': '// a script\n'.repeat(100),
	'vendor/engine-1a2b3c4d/worker.js': '// a worker\n'.repeat(100)
};
const YEAR = 'public, max-age=31536000, immutable';

/**
 * Checks a site that serves the build, except where `answer` changes that.
 * @param {(path: string, times: number, page: { body: string, headers: Record<string, string>, packed: boolean }) => void} answer
 */
async function check(answer, minutes = 0) {
	const build = mkdtempSync(join(tmpdir(), 'live-pages-'));
	for (const [name, text] of Object.entries(FILES)) {
		mkdirSync(dirname(join(build, name)), { recursive: true });
		writeFileSync(join(build, name), text);
	}
	/** @type {Map<string, number>} */
	const times = new Map();
	const server = createServer((req, res) => {
		const path = new URL(req.url ?? '', 'http://x').pathname;
		const file = path === '/' ? 'index.html' : /\.js(on)?$/.test(path) ? path : `${path}.html`;
		const found = existsSync(join(build, file));
		const kept = found && /^\/(_app\/immutable|vendor)\//.test(path);
		times.set(path, (times.get(path) ?? 0) + 1);
		const page = {
			body: readFileSync(join(build, found ? file : '404.html'), 'utf8'),
			headers: { ...HEADERS, ...(kept && { 'Cache-Control': YEAR }) },
			packed: true
		};
		answer(path, times.get(path) ?? 0, page);
		if (page.packed) page.headers['Content-Encoding'] = 'br';
		res.writeHead(found ? 200 : 404, page.headers);
		res.end(page.packed ? brotliCompressSync(page.body) : page.body);
	});
	await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
	const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
	try {
		const result = await livePages({ site: `http://127.0.0.1:${port}`, build, minutes, pause: 20 });
		return { ...result, times };
	} finally {
		server.close();
		server.closeAllConnections();
		rmSync(build, { recursive: true });
	}
}

test('every page of the build is compared, unpacked', async () => {
	const { answers, wrong, times } = await check(() => {});
	assert.deepEqual(wrong, []);
	assert.equal(answers, 8);
	assert.deepEqual([...times.keys()].sort(), [
		'/',
		'/_app/immutable/no-such-file.js',
		'/_app/immutable/start.js',
		'/_app/version.json',
		'/no-such-page',
		'/tools',
		'/tools/merge-pdf',
		'/vendor/engine-1a2b3c4d/worker.js',
		'/vendor/no-such-file.js'
	]);
});

test('names the page something was added to, and shows it', async () => {
	const { wrong } = await check((path, _, page) => {
		if (path === '/tools/merge-pdf')
			page.body += '<script src="https://stats.example/x.js"></script>';
	});
	assert.equal(wrong.length, 1);
	assert.match(wrong[0], /^\/tools\/merge-pdf: differs .*stats\.example/);
});

test('a page that is cut short differs too', async () => {
	const { wrong } = await check((path, _, page) => {
		if (path === '/') page.body = page.body.slice(0, 20);
	});
	assert.match(wrong[0], /^\/: differs from the build at byte 20: "" instead of/);
});

test('pages have to arrive compressed and isolated', async () => {
	const { wrong } = await check((path, _, page) => {
		if (path === '/tools') page.packed = false;
		if (path === '/') delete page.headers['Cross-Origin-Embedder-Policy'];
	});
	assert.deepEqual(wrong.sort(), [
		'/: cross-origin-embedder-policy: missing',
		'/tools: content-encoding: missing'
	]);
});

test('browsers may keep files, but not the answer that one is missing', async () => {
	const { wrong } = await check((path, _, page) => {
		if (!path.startsWith('/vendor/')) return;
		page.headers['Cache-Control'] = path.endsWith('no-such-file.js') ? YEAR : 'no-cache';
	});
	assert.deepEqual(wrong.sort(), [
		'/vendor/engine-1a2b3c4d/worker.js: cache-control: no-cache',
		`/vendor/no-such-file.js: cache-control: ${YEAR}`
	]);
});

test('waits for servers that still have the version before, and asks only for what was wrong', async () => {
	const { wrong, times } = await check((path, asked, page) => {
		if (path === '/_app/version.json' && asked < 3) page.body = '{"version":"old"}';
		if (path === '/tools' && asked < 3) page.body = 'the page before';
	}, 1);
	assert.deepEqual(wrong, []);
	assert.equal(times.get('/tools'), 3);
	assert.equal(times.get('/tools/merge-pdf'), 1);
});

test('says so when the new version never comes', async () => {
	const { wrong } = await check((path, _, page) => {
		if (path === '/_app/version.json') page.body = '{"version":"old"}';
	});
	assert.deepEqual(wrong, ['the site serves {"version":"old"} instead of {"version":"new"}']);
});
