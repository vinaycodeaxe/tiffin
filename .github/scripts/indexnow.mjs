import { readFileSync } from 'node:fs';

const host = 'tiffin.tools';
const site = `https://${host}`;
const endpoint = 'https://api.indexnow.org/indexnow';
// Some tools have a page of their own in another language, such as /hi/tools/compress-pdf.
const publicPath =
	/^\/(?:(?:[a-z]{2}\/)?(?:tools|recipes)(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?|privacy|about)?$/;

// Only these messages may reach the log. Network errors can contain the proof URL.
class StatusError extends Error {}

export async function notify(event, env, request) {
	if (
		env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
		env.GITHUB_REPOSITORY !== 'vinaycodeaxe/tiffin' ||
		env.GITHUB_REF !== 'refs/heads/main' ||
		event.repository?.default_branch !== 'main'
	)
		throw new StatusError('Requires a manual dispatch on the default main branch.');

	const { GITHUB_SHA: sha, INDEXNOW_PUBLIC_KEY: key } = env;
	if (!/^[a-f0-9]{40}$/.test(sha) || !/^[a-f0-9]{32}$/.test(key))
		throw new StatusError('Missing or invalid revision or site proof.');
	const input = event.inputs?.paths;
	const paths =
		typeof input === 'string'
			? input
					.trim()
					.split(/,|\r?\n/)
					.map((p) => p.trim())
			: [];
	if (
		!paths.length ||
		paths.length > 250 ||
		new Set(paths).size !== paths.length ||
		paths.some((p) => !publicPath.test(p) || p === '/recipes/new' || p === '/recipes/run')
	)
		throw new StatusError('Expected 1–250 distinct root-relative public paths.');

	const read = async (path, label, method = 'GET') => {
		const res = await request(site + path, {
			method,
			redirect: 'manual',
			cache: 'no-store',
			signal: AbortSignal.timeout(15000)
		});
		if (res.status !== 200) throw new StatusError(`${label}: HTTP ${res.status}. Not submitted.`);
		return res;
	};
	const checkVersion = async () => {
		const live = await (await read('/_app/version.json', 'Deployment')).json();
		if (live?.version !== sha.slice(0, 7))
			throw new StatusError('Production revision does not match this run. Not submitted.');
	};
	await checkVersion();
	const sitemap = await (await read('/sitemap.xml', 'Sitemap')).text();
	const listed = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
	const urlList = paths.map((path) => site + path);
	if (urlList.some((url) => !listed.has(url)))
		throw new StatusError('A path is not in the production sitemap. Not submitted.');

	// Check for redirects and missing pages without downloading the documents or bursting requests.
	for (const path of paths) {
		const page = await read(path, 'Public page', 'HEAD');
		if (page.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/html')
			throw new StatusError('Expected a public HTML page. Not submitted.');
	}
	const proof = await read(`/${key}.txt`, 'Site proof');
	if (!Buffer.from(await proof.arrayBuffer()).equals(Buffer.from(key)))
		throw new StatusError('Site proof does not match. Not submitted.');
	await checkVersion();

	const res = await request(endpoint, {
		method: 'POST',
		redirect: 'manual',
		signal: AbortSignal.timeout(30000),
		headers: { 'Content-Type': 'application/json; charset=utf-8' },
		body: JSON.stringify({ host, key, urlList })
	});
	if (res.status !== 200 && res.status !== 202)
		throw new StatusError(`IndexNow: HTTP ${res.status}. Submission not confirmed.`);
	return `IndexNow: ${res.status} ${res.status === 200 ? 'received' : 'pending key validation'} (${urlList.length} URLs).`;
}

if (import.meta.main) {
	try {
		const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
		console.log(await notify(event, process.env, fetch));
	} catch (error) {
		console.error(
			error instanceof StatusError
				? error.message
				: 'Request failed or response was invalid. Submission not confirmed.'
		);
		process.exitCode = 1;
	}
}
