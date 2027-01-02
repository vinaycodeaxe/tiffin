// The CI gate and the main incident use the same verdict. Only failing jobs send test names;
// a missing report (or an entire missing job output) must never turn a failure into a pass.
import { appendFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { failedTests } from './ci-issue.mjs';

/** The desktop shards in ci.yml's matrix, each with its own shard<n> and failure<n> output there. */
export const SHARDS = 12;

export function failure(steps, report) {
	const names = {
		check: 'type check',
		unit: 'unit tests',
		'subpath-build': 'build under /tiffin',
		e2e: 'end-to-end tests',
		live: 'live check'
	};
	let tests = [];
	if (steps.e2e?.outcome === 'failure') {
		if (!existsSync(report)) names.e2e += " (didn't finish)";
		else {
			try {
				tests = failedTests(report);
			} catch (error) {
				if (!(error instanceof SyntaxError)) throw error;
				names.e2e += ' (incomplete report)';
			}
		}
	}
	// An initial Azure failure followed by a successful retry is not a failed release.
	const failed = Object.keys(steps)
		.filter((id) => steps[id].conclusion === 'failure')
		.map((id) => names[id] ?? id);
	return { failed, tests };
}

export function results({ checks, build, desktop, ci, deploy }) {
	const failed = [];
	const tests = new Set();
	function add(label, status, detail) {
		const report = detail ? JSON.parse(detail) : undefined;
		failed.push(`${label}: ${report?.failed.join(', ') || status}`);
		for (const test of report?.tests ?? []) tests.add(test);
	}

	if (checks.result !== 'success') add('checks / base path', checks.result, checks.outputs?.failure);
	if (build.result !== 'success') add('build', build.result, build.outputs?.failure);
	else {
		const { artifact, sha256 } = build.outputs ?? {};
		if (!artifact || !sha256) failed.push('missing build artifact or checksum');
		// Matrix result alone cannot attest that every shard passed on this artifact. After "Re-run failed jobs", the
		// merged outputs still hold the failure of a shard's first try, although it has passed by now.
		for (let i = 1; i <= SHARDS; i++) {
			const detail = desktop.outputs?.[`failure${i}`];
			if (desktop.outputs?.[`shard${i}`] !== artifact || (detail && desktop.result !== 'success'))
				add(`desktop ${i}/${SHARDS}`, 'no matching result', detail);
		}
	}
	if (desktop.result !== 'success') failed.push(`desktop: ${desktop.result}`);

	// The issue job also sees the gate and the optional deployment. Only an unrequested
	// deployment may be skipped on a green main.
	if (ci && ci.result !== 'success' && !failed.length) failed.push(`ci: ${ci.result}`);
	if (deploy && deploy.result !== 'success' && (deploy.result !== 'skipped' || ci.outputs?.provider))
		add('deployment', deploy.result, deploy.outputs?.failure);
	return { failed, tests: [...tests].sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { GITHUB_OUTPUT, SHARD = '', STEPS, JOBS } = process.env;
	if (process.argv[2] === 'failure') {
		const report = failure(JSON.parse(STEPS), 'apps/web/test-results/results.json');
		appendFileSync(GITHUB_OUTPUT, `failure${SHARD}=${JSON.stringify(report)}\n`);
	} else if (process.argv[2] === 'check') {
		const { failed, tests } = results(JSON.parse(JOBS));
		if (failed.length) {
			console.error([...failed, ...tests].join('\n'));
			process.exitCode = 1;
		}
	} else throw new Error('Expected failure or check');
}
