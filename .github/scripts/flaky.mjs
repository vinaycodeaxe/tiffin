#!/usr/bin/env node
// Lists end-to-end tests that passed only on their retry in the job summary, with a warning.
// Usage: node .github/scripts/flaky.mjs <Playwright JSON report> <label>
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const [file, label] = process.argv.slice(2);
if (!file || !existsSync(file)) process.exit(0);

const flaky = new Set();
const walk = (suite) => {
	for (const spec of suite.specs ?? [])
		for (const test of spec.tests ?? [])
			if (test.status === 'flaky')
				flaky.add(`- ${spec.file}:${spec.line} › ${spec.title} (${test.projectName})`);
	for (const child of suite.suites ?? []) walk(child);
};
for (const suite of JSON.parse(readFileSync(file, 'utf8')).suites ?? []) walk(suite);

if (flaky.size) {
	const list = [...flaky].sort().join('\n');
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(
			process.env.GITHUB_STEP_SUMMARY,
			`### Flaky tests (${label}): passed only on retry\n\n${list}\n\n`
		);
	console.log(list);
	console.log(
		`::warning title=Flaky tests::${flaky.size} test(s) passed only on retry (${label}), listed in the job summary`
	);
}
