import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { failure, results, SHARDS } from './ci-results.mjs';

function passed() {
	return {
		checks: { result: 'success' },
		build: { result: 'success', outputs: { artifact: '123', sha256: 'a'.repeat(64) } },
		desktop: {
			result: 'success',
			outputs: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`shard${i + 1}`, '123']))
		}
	};
}

test('requires every job and twelve passes on the same immutable artifact', () => {
	assert.deepEqual(results(passed()), { failed: [], tests: [] });
	for (const job of ['checks', 'build', 'desktop']) {
		for (const result of ['failure', 'skipped', 'cancelled']) {
			const jobs = passed();
			jobs[job].result = result;
			assert.ok(results(jobs).failed.length, `${job}: ${result}`);
		}
	}
	// Each shard counts, even if the matrix as a whole reported success.
	for (let i = 1; i <= 12; i++) {
		const verdict = (outputs, result = 'success') => {
			const jobs = passed();
			Object.assign(jobs.desktop.outputs, outputs);
			jobs.desktop.result = result;
			return results(jobs).failed;
		};
		const unmatched = [`desktop ${i}/12: no matching result`];
		assert.deepEqual(verdict({ [`shard${i}`]: undefined }), unmatched);
		assert.deepEqual(verdict({ [`shard${i}`]: 'previous build' }), unmatched);
		const failed = { [`failure${i}`]: '{"failed":["end-to-end tests"]}' };
		const reported = `desktop ${i}/12: end-to-end tests`;
		assert.deepEqual(verdict(failed, 'failure'), [reported, 'desktop: failure']);
		assert.deepEqual(verdict({ ...failed, [`shard${i}`]: undefined }), [reported]);
		// GitHub keeps the first try's failure among the outputs when only that shard runs again and passes.
		assert.deepEqual(verdict(failed), []);
	}
});

test('the workflow runs and reports exactly the shards required here', () => {
	const workflow = readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8');
	const shards = Array.from({ length: SHARDS }, (_, i) => i + 1);
	assert.ok(workflow.includes(`        shard: [${shards.join(', ')}]\n`), 'matrix');
	// An output wired to another shard's would let one pass count twice.
	for (const [output, step] of Object.entries({ shard: 'e2e', failure: 'failure' }))
		assert.deepEqual(
			workflow.match(new RegExp(`^ +${output}\\d+: .*$`, 'gm')).map((line) => line.trim()),
			shards.map((i) => `${output}${i}: \${{ steps.${step}.outputs.${output}${i} }}`)
		);
});

test('keeps unexpected test names from every failed runner despite partial or absent reports', (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'ci-results-'));
	t.after(() => rmSync(dir, { recursive: true }));
	const file = join(dir, 'results.json');
	const steps = { e2e: { outcome: 'failure', conclusion: 'failure' } };
	function report(projectName, line) {
		const tests = [{ projectName, status: 'unexpected' }, { projectName: 'retry', status: 'flaky' }];
		const specs = [{ title: 'offline', file: 'site.ts', line, tests }];
		writeFileSync(file, JSON.stringify({ suites: [{ suites: [{ specs }] }] }));
		return JSON.stringify(failure(steps, file));
	}
	const jobs = passed();
	jobs.checks = { result: 'failure', outputs: { failure: JSON.stringify(failure(steps, file)) } };
	const failure1 = report('chromium', 5);
	const failure3 = report('webkit', 8);
	writeFileSync(file, '{"suites":[');
	const failure8 = JSON.stringify(failure(steps, file));
	jobs.desktop = { result: 'failure', outputs: { failure1, failure3, failure8 } };
	const { failed, tests } = results(jobs);
	assert.deepEqual(tests, ['site.ts:5 › offline (chromium)', 'site.ts:8 › offline (webkit)']);
	assert.ok(failed.some((s) => s.includes("didn't finish")));
	assert.ok(failed.includes('desktop 2/12: no matching result'));
	assert.ok(failed.includes('desktop 8/12: end-to-end tests (incomplete report)'));
});

test('main allows only an unrequested deployment to be skipped and honours Azure retry conclusions', () => {
	const jobs = { ...passed(), ci: { result: 'success', outputs: {} }, deploy: { result: 'skipped' } };
	assert.deepEqual(results(jobs).failed, []);
	jobs.ci.outputs.provider = 'azure';
	assert.deepEqual(results(jobs).failed, ['deployment: skipped']);
	const steps = {
		deploy: { outcome: 'failure', conclusion: 'success' },
		'deploy-again': { outcome: 'success', conclusion: 'success' },
		live: { outcome: 'failure', conclusion: 'failure' }
	};
	jobs.deploy = { result: 'failure', outputs: { failure: JSON.stringify(failure(steps)) } };
	assert.deepEqual(results(jobs).failed, ['deployment: live check']);
	jobs.deploy = { result: 'success' };
	assert.deepEqual(results(jobs).failed, []);
});
