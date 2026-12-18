import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { failure, results } from './ci-results.mjs';

function passed() {
	return {
		checks: { result: 'success' },
		build: { result: 'success', outputs: { artifact: '123', sha256: 'a'.repeat(64) } },
		desktop: {
			result: 'success',
			outputs: { shard1: '123', shard2: '123', shard3: '123', shard4: '123' }
		}
	};
}

test('requires every job and four passes on the same immutable artifact', () => {
	assert.deepEqual(results(passed()), { failed: [], tests: [] });
	for (const job of ['checks', 'build', 'desktop']) {
		for (const result of ['failure', 'skipped', 'cancelled']) {
			const jobs = passed();
			jobs[job].result = result;
			assert.ok(results(jobs).failed.length, `${job}: ${result}`);
		}
	}
	const jobs = passed();
	delete jobs.desktop.outputs.shard2;
	jobs.desktop.outputs.shard4 = 'previous build';
	assert.deepEqual(results(jobs).failed, [
		'desktop 2/4: no matching result',
		'desktop 4/4: no matching result'
	]);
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
	const failure4 = JSON.stringify(failure(steps, file));
	jobs.desktop = { result: 'failure', outputs: { failure1, failure3, failure4 } };
	const { failed, tests } = results(jobs);
	assert.deepEqual(tests, ['site.ts:5 › offline (chromium)', 'site.ts:8 › offline (webkit)']);
	assert.ok(failed.some((s) => s.includes("didn't finish")));
	assert.ok(failed.includes('desktop 2/4: no matching result'));
	assert.ok(failed.includes('desktop 4/4: end-to-end tests (incomplete report)'));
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
