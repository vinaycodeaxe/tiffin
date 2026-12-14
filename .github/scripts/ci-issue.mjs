// Keeps one open issue per kind of CI failure (e.g. "main is red:"): opens it, or comments on it,
// when a run fails, and closes it when a later run passes. Called from actions/github-script:
//   const { ciIssue, failedTests } = await import(`${process.env.GITHUB_WORKSPACE}/.github/scripts/ci-issue.mjs`);
//   await ciIssue({ github, context, prefix: 'main is red:', failed: ['e2e'], tests: failedTests(report), intro: '…', outro: '…' });
import { existsSync, readFileSync } from 'node:fs';

/**
 * End-to-end tests that failed, even on their retry, in Playwright JSON reports.
 * @param {...string} files report paths; missing ones are skipped
 * @returns {string[]} "file:line › title (project)"
 */
export function failedTests(...files) {
	const failed = new Set();
	const walk = (suite) => {
		for (const spec of suite.specs ?? [])
			for (const test of spec.tests ?? [])
				if (test.status === 'unexpected')
					failed.add(`${spec.file}:${spec.line} › ${spec.title} (${test.projectName})`);
		for (const child of suite.suites ?? []) walk(child);
	};
	for (const file of files)
		if (existsSync(file)) for (const suite of JSON.parse(readFileSync(file, 'utf8')).suites ?? []) walk(suite);
	return [...failed].sort();
}

/**
 * @param {object} o
 * @param {any} o.github Octokit from actions/github-script
 * @param {any} o.context the workflow run's context
 * @param {string} o.prefix issue title prefix; the title is `${prefix} ${short sha}`
 * @param {string[]} o.failed what failed (steps or jobs); empty when the run passed
 * @param {string[]} [o.tests] the end-to-end tests that failed (failedTests())
 * @param {string} o.intro first paragraph of a new issue (the commit is appended)
 * @param {string} o.outro last paragraph of a new issue
 */
export async function ciIssue({ github, context, prefix, failed, tests = [], intro, outro }) {
	const { owner, repo } = context.repo;
	const run = `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`;
	const sha = context.sha.slice(0, 7);
	const subject = (context.payload.head_commit?.message ?? '').split('\n')[0];
	const commit = `\`${sha}\`${subject ? ` (${subject})` : ''}`;

	const issues = await github.paginate(github.rest.issues.listForRepo, {
		owner,
		repo,
		state: 'open',
		per_page: 100
	});
	const open = issues.find((i) => !i.pull_request && i.title.startsWith(prefix));
	const shown = tests.slice(0, 15).map((t) => `  - \`${t}\``);
	if (tests.length > shown.length) shown.push(`  - … and ${tests.length - shown.length} more (see the run)`);
	const details =
		`- Failed: ${failed.join(', ')}\n` +
		(shown.length ? `- Failing tests:\n${shown.join('\n')}\n` : '') +
		`- Run: ${run}`;

	if (failed.length && open) {
		await github.rest.issues.createComment({
			owner,
			repo,
			issue_number: open.number,
			body: `Still failing at ${commit}.\n\n${details}`
		});
	} else if (failed.length) {
		const { data } = await github.rest.issues.create({
			owner,
			repo,
			title: `${prefix} ${sha}`,
			body: `${intro} ${commit}.\n\n${details}\n\n${outro}`
		});
		console.log(`Opened ${data.html_url}`);
	} else if (open) {
		await github.rest.issues.createComment({
			owner,
			repo,
			issue_number: open.number,
			body: `Passing again at ${commit}: ${run}`
		});
		await github.rest.issues.update({
			owner,
			repo,
			issue_number: open.number,
			state: 'closed',
			state_reason: 'completed'
		});
		console.log(`Closed #${open.number}`);
	}
}
