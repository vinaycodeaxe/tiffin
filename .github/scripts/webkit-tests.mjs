#!/usr/bin/env node
// Picks what desktop WebKit runs in CI (playwright.config.ts, E2E_WEBKIT): the tests tagged @smoke, plus every
// end-to-end test file changed since the last commit on main whose CI passed (or, failing that, the push's
// previous commit). A change to shared test code or to the Playwright config means all of WebKit, as every
// test file imports them. Writes the step outputs mode=smoke|full and files=<space-separated paths>.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';

const env = process.env;

/** @param {'smoke' | 'full'} mode @param {string[]} files @param {string} why */
function done(mode, files, why) {
	if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `mode=${mode}\nfiles=${files.join(' ')}\n`);
	const what =
		mode === 'full'
			? 'all of WebKit'
			: `WebKit: the @smoke tests${files.length ? ` and ${files.join(', ')}` : ''}`;
	const line = `${what} (${why}); Chromium: everything.`;
	if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `End-to-end: ${line}\n`);
	console.log(line);
	process.exit(0);
}

const git = (/** @type {string[]} */ ...args) =>
	execFileSync('git', ['-c', 'safe.directory=*', ...args], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	}).trim();

const hasCommit = (/** @type {string} */ sha) => {
	try {
		git('cat-file', '-e', `${sha}^{commit}`);
		return true;
	} catch {
		return false;
	}
};

/** The head commit of the last push to main whose CI passed. */
async function lastGreen() {
	const url = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1`;
	const res = await fetch(url, {
		headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' }
	});
	if (!res.ok) throw new Error(`${res.status} from the Actions API`);
	return (await res.json()).workflow_runs?.[0]?.head_sha;
}

try {
	let base = await lastGreen().catch((e) => console.log(`No last green commit: ${e.message}`));
	let since = 'since the last commit on main that passed CI';
	if (!base) {
		base = env.BEFORE;
		since = 'since the previous commit';
	}
	if (!base || /^0+$/.test(base)) done('full', [], 'no earlier commit to compare with');
	// CI checks out just the pushed commit, so fetch the one to compare with. Only ever with --depth in a
	// clone that's already shallow: in a full clone (a local run) --depth would make the repository shallow,
	// cutting the history every worktree sharing its .git sees.
	if (!hasCommit(base)) {
		const shallow = git('rev-parse', '--is-shallow-repository') === 'true';
		git('fetch', '--quiet', '--no-tags', ...(shallow ? ['--depth=1'] : []), 'origin', base);
	}
	const changed = git(
		'diff',
		'--name-only',
		base,
		'HEAD',
		'--',
		'apps/web/tests',
		'apps/web/playwright.config.ts'
	)
		.split('\n')
		.filter(Boolean);
	const shared = changed.filter((f) => !f.endsWith('.e2e.ts') && /\.[cm]?[jt]s$/.test(f));
	if (shared.length) done('full', [], `${shared.join(', ')} changed ${since}`);
	const files = changed.filter((f) => f.endsWith('.e2e.ts') && existsSync(f));
	done('smoke', files, `${files.length ? 'changed' : 'no test files changed'} ${since}, ${base.slice(0, 7)}`);
} catch (e) {
	done('full', [], `couldn't tell what changed: ${e instanceof Error ? e.message : e}`);
}
