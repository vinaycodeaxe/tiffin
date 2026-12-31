import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checks } from '../../apps/web/checks.config.js';
import { keepIssue, lookUp, report } from './checks.mjs';

const ssl = (status, ...grades) =>
	JSON.stringify({ status, statusMessage: 'Unable to resolve domain name', endpoints: grades.map((grade) => ({ grade })) });
const google = (code) => `)]}'\n\n[["sb.ssr",${code},false,false,false,false,false,1798226241451,"tiffin.tools",false]]`;

/** What the services answer when all is well, in the form of 31 December 2026. SSL Labs is asked several times. */
const FINE = {
	mozilla: '{"id":1,"error":null,"grade":"A+","score":140,"tests_failed":0,"tests_passed":12}',
	google: google(1),
	ssllabs: [ssl('DNS'), ssl('IN_PROGRESS', 'A+', undefined), ssl('READY', 'A+', 'A+')],
	blacklight: 'Blacklight Inspection Result\n0\nNo ad trackers found on this site.\n0\nNo third-party cookies found.'
};

/** Looks everything up, with these answers instead of the ones above. An error is one that the network gives. */
function look(answers = {}, list = checks) {
	const all = { ...FINE, ...answers };
	const labs = [all.ssllabs].flat();
	const give = (answer) => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer));
	return lookUp(
		{
			ask: (url) => give(/mozilla/.test(url) ? all.mozilla : /google/.test(url) ? all.google : labs.length > 1 ? labs.shift() : labs[0]),
			read: async (_, until) => {
				const text = await give(all.blacklight);
				if (!until.test(text)) throw new Error('Timeout 180000ms exceeded.');
				return text;
			},
			wait: async () => {}
		},
		list
	);
}
const only = (id, results) => results.find((result) => result.id === id);

test('finds what the site shows, and says so', async () => {
	const results = await look();
	assert.deepEqual(
		results.map(({ id, found, worse }) => [id, found, worse]),
		checks.map(({ id, result }) => [id, result, false])
	);
	assert.match(report(results), /^✓ Mozilla HTTP Observatory: A\+\n✓ Google Safe Browsing: safe\n/);
});

test('sees what is worse', async () => {
	for (const [id, answer, found] of [
		['mozilla', '{"grade":"A"}', 'A'],
		['google', google(3), 'unsafe content'],
		['google', google(6), 'no data'],
		['ssllabs', ssl('READY', 'A+', 'B', undefined, 'A'), 'B'],
		['ssllabs', ssl('READY', 'T'), 'T'],
		['blacklight', '61\nAd trackers found on this site.\nThis is more than the average', '61'],
		['blacklight', '1\nAd tracker found on this site.', '1']
	]) {
		const result = only(id, await look({ [id]: answer }));
		assert.deepEqual([result.found, result.worse], [found, true], `${id}: ${answer}`);
	}
});

test('only notes what it can’t check', async () => {
	for (const [id, answer, problem] of [
		['mozilla', new Error('HTTP 503'), 'HTTP 503'],
		['mozilla', '{"grade":null,"error":"site down"}', 'it gave the grade null'],
		['google', '<!DOCTYPE html><title>Sorry…</title>', /not valid JSON/],
		['google', google(4), 'it gave the status 4'],
		['ssllabs', ssl('ERROR'), 'Unable to resolve domain name'],
		['ssllabs', ssl('IN_PROGRESS'), 'it wasn’t ready after ten minutes'],
		['ssllabs', ssl('READY', undefined), 'it gave no grade'],
		['blacklight', 'Blacklight has a new look', 'Timeout 180000ms exceeded.'],
		['blacklight', 'Were any ad trackers found on this site?', 'its page has another form']
	]) {
		const results = await look({ [id]: answer });
		const { found, worse, problem: said } = only(id, results);
		assert.deepEqual([found, worse], [undefined, undefined]);
		if (problem instanceof RegExp) assert.match(said, problem);
		else assert.equal(said, problem);
		assert.equal(results.filter((result) => result.worse === false).length, checks.length - 1);
	}
});

test('one failed question doesn’t end the test of SSL Labs', async () => {
	const results = await look({ ssllabs: [ssl('DNS'), new Error('HTTP 529'), ssl('READY', 'A+')] });
	assert.equal(only('ssllabs', results).found, 'A+');
});

/** One repository through the weeks. */
function repository() {
	const issues = [];
	const said = [];
	const find = (number) => issues.find((issue) => issue.number === number);
	const github = {
		paginate: async (_, { creator, state }) => issues.filter((issue) => issue.creator === creator && issue.state === state),
		rest: {
			issues: {
				create: async ({ title, body }) =>
					issues.push({ number: issues.length + 1, title, body, state: 'open', creator: 'github-actions[bot]' }),
				update: async ({ issue_number, owner, repo, ...change }) => Object.assign(find(issue_number), change),
				createComment: async ({ body }) => said.push(body)
			}
		}
	};
	const context = { repo: { owner: 'vinaycodeaxe', repo: 'tiffin' } };
	return { issues, said, week: async (answers, list) => keepIssue({ github, context, results: await look(answers, list) }) };
}

test('keeps one issue open while a result is worse', async () => {
	const { issues, said, week } = repository();
	issues.push({ number: 1, title: 'Independent check got worse: a joke', state: 'open', creator: 'somebody' });
	await week();
	await week({ mozilla: new Error('HTTP 503') });
	assert.equal(issues.length, 1);

	const bad = { ssllabs: ssl('READY', 'A+', 'B') };
	await week(bad);
	const issue = issues[1];
	assert.equal(issue.title, 'Independent check got worse: Qualys SSL Labs');
	assert.match(issue.body, /\| \[Qualys SSL Labs\]\(https:\/\/www\.ssllabs\.com\/\S+\) \| A\+ \| B \|/);
	assert.match(issue.body, /Take it off the site until it’s good again/);
	await week(bad);
	assert.deepEqual([issues.length, said], [2, []]);

	await week({ ...bad, google: google(2) });
	assert.equal(issue.title, 'Independent check got worse: Google Safe Browsing, Qualys SSL Labs');
	assert.deepEqual(said, ['Now about: Google Safe Browsing, Qualys SSL Labs']);

	// Nobody knows about SSL Labs this week, so it isn't well yet.
	await week({ ssllabs: new Error('HTTP 503') });
	assert.equal(issue.state, 'open');

	await week(
		{},
		checks.map((check) => (check.id === 'ssllabs' ? { ...check, off: true } : check))
	);
	assert.equal(issue.state, 'closed');
	assert.match(said.at(-1), /^Everything is as good as before\. Qualys SSL Labs: take `off: true` out/);
});
