import assert from 'node:assert/strict';
import test from 'node:test';
import { notify } from './indexnow.mjs';

const site = 'https://tiffin.tools';
const key = 'a'.repeat(32);
const revision = '1'.repeat(40);
const env = {
	GITHUB_EVENT_NAME: 'workflow_dispatch',
	GITHUB_REPOSITORY: 'vinaycodeaxe/tiffin',
	GITHUB_REF: 'refs/heads/main',
	GITHUB_SHA: revision,
	INDEXNOW_PUBLIC_KEY: key
};
const pages = [
	'/',
	'/tools/compress-pdf',
	'/hi/tools/compress-pdf',
	'/recipes/form-upload-photo'
];
const event = { repository: { default_branch: 'main' }, inputs: { paths: pages.join(',') } };

function fixture(override = () => undefined, listed = pages) {
	const calls = [];
	const request = async (url, options) => {
		calls.push({ url, ...options });
		assert.equal(options.redirect, 'manual');
		const custom = override(url, options);
		if (custom) return custom;
		if (url === site + '/_app/version.json')
			return Response.json({ version: revision.slice(0, 7) });
		if (url === site + '/sitemap.xml')
			return new Response(
				`<urlset>${listed.map((p) => `<url><loc>${site}${p}</loc></url>`).join('')}</urlset>`
			);
		if (url === `${site}/${key}.txt`) return new Response(key);
		if (options.method === 'HEAD')
			return new Response(null, { headers: { 'content-type': 'text/html; charset=utf-8' } });
		assert.equal(url, 'https://api.indexnow.org/indexnow');
		assert.equal(options.method, 'POST');
		return new Response();
	};
	return { calls, request, posts: () => calls.filter((c) => c.method === 'POST') };
}

test('checks only the selected pages and sends one fixed, non-redirecting request', async () => {
	const { calls, request, posts } = fixture();
	const input = {
		...event,
		inputs: {
			paths: '/, /tools/compress-pdf\r\n/hi/tools/compress-pdf,/recipes/form-upload-photo'
		}
	};
	assert.equal(await notify(input, env, request), 'IndexNow: 200 received (4 URLs).');
	const urlList = pages.map((p) => site + p);
	assert.deepEqual(
		calls.filter((c) => c.method === 'HEAD').map((c) => c.url),
		urlList
	);
	assert.equal(posts().length, 1);
	assert.deepEqual(JSON.parse(posts()[0].body), { host: 'tiffin.tools', key, urlList });
});

test('allows one 250-page batch and distinguishes pending validation from receipt', async () => {
	const many = Array.from({ length: 250 }, (_, i) => `/tools/job-${i}`);
	const { request, posts } = fixture(
		(_, { method }) => (method === 'POST' ? new Response(null, { status: 202 }) : undefined),
		many
	);
	const run = (paths) => notify({ ...event, inputs: { paths: paths.join('\n') } }, env, request);
	assert.match(await run(many), /202 pending key validation \(250 URLs\)/);
	await assert.rejects(run([...many, '/']), /1–250/);
	assert.equal(posts().length, 1);
});

test('wrong dispatch context, invalid proof and unsafe paths fail before any request', async () => {
	const { calls, request } = fixture();
	for (const changes of [
		{ GITHUB_EVENT_NAME: 'push' },
		{ GITHUB_REPOSITORY: 'fork/tiffin' },
		{ GITHUB_REF: 'refs/tags/main' },
		{ INDEXNOW_PUBLIC_KEY: '' },
		{ GITHUB_SHA: '1234567' }
	])
		await assert.rejects(notify(event, { ...env, ...changes }, request));
	await assert.rejects(notify({ ...event, repository: { default_branch: 'other' } }, env, request));
	for (const paths of [
		'',
		'/,/',
		'/tools,',
		'/settings',
		'/open',
		'/recipes/run',
		'/recipes/new',
		'https://tiffin.tools/',
		'//other.example',
		'/tools/../about',
		'/tools/%2e%2e/about',
		'/tools\\other',
		'/user@host',
		'/tools#saved',
		'/tools?file=foo',
		'/tools/',
		'/tools;echo',
		'/hi/about',
		'/hi//tools'
	])
		await assert.rejects(notify({ ...event, inputs: { paths } }, env, request), /public paths/);
	assert.equal(calls.length, 0);
});

test('a stale deployment, unlisted or redirecting page or inexact proof blocks the entire batch', async () => {
	let checks = 0;
	for (const [target, response] of [
		[
			'/_app/version.json',
			() => (++checks === 2 ? Response.json({ version: 'updated' }) : undefined)
		],
		['/sitemap.xml', () => new Response(`<loc>${site}/tools/compress-pdf-other</loc>`)],
		['/tools/compress-pdf', () => Response.redirect('https://other.example')],
		[`/${key}.txt`, () => new Response(`${key}\n`)],
		[`/${key}.txt`, () => Response.redirect('https://other.example')]
	]) {
		const { request, posts } = fixture((url) => (url === site + target ? response() : undefined));
		await assert.rejects(notify(event, env, request), /Not submitted/);
		assert.equal(posts().length, 0);
	}
});

test('IndexNow errors and redirects never log response bodies or trigger retries', async () => {
	for (const status of [307, 403, 429, 503]) {
		const { request, posts } = fixture((_, { method }) =>
			method === 'POST' ? new Response(key, { status }) : undefined
		);
		await assert.rejects(notify(event, env, request), {
			message: `IndexNow: HTTP ${status}. Submission not confirmed.`
		});
		assert.equal(posts().length, 1);
	}
});
