#!/usr/bin/env node
// Do independent services still find what the site shows (apps/web/checks.config.js)? weekly.yml looks every result up
// again. While one is worse, an issue is open that says to take it off the site. A service that can't be asked, or that
// answers in a new form, is only a note in the log, as that says nothing about the site.
// To look now: node .github/scripts/checks.mjs
// Offline checks: node --test .github/scripts/checks.test.mjs
import { createRequire } from 'node:module';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { checks } from '../../apps/web/checks.config.js';

const HOST = 'tiffin.tools';
const PREFIX = 'Independent check got worse:';

/** From the best to the worst. T and M are SSL Labs': the certificate isn't trusted, or is another site's. */
const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'E', 'F', 'T', 'M'];

/** @param {unknown} grade */
function known(grade) {
	if (typeof grade === 'string' && GRADES.includes(grade)) return grade;
	throw new Error(`it gave the grade ${JSON.stringify(grade)}`);
}

/**
 * @typedef {object} Tools
 * @property {(url: string, init?: RequestInit) => Promise<string>} ask An answer to a program.
 * @property {(url: string, until: RegExp) => Promise<string>} read What a page says in a browser, once it says `until`.
 * @property {(ms: number) => Promise<unknown>} wait
 */

/**
 * What each service finds now, in the words of checks.config.js where it's what the site shows.
 * @type {Record<import('../../apps/web/checks.config.js').Check['id'], (tools: Tools) => Promise<string>>}
 */
export const services = {
	async mozilla({ ask }) {
		const scan = `https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${HOST}`;
		return known(JSON.parse(await ask(scan, { method: 'POST' })).grade);
	},

	/** What Google's own page asks. It isn't documented, so only the answers seen so far count. */
	async google({ ask }) {
		const status = `https://transparencyreport.google.com/transparencyreport/api/v3/safebrowsing/status?site=${HOST}`;
		const [[name, code]] = JSON.parse((await ask(status)).replace(/^\)\]\}'/, ''));
		if (name === 'sb.ssr' && code === 1) return 'safe';
		if (name === 'sb.ssr' && [2, 3, 5].includes(code)) return 'unsafe content';
		// Then its page says that there is no data, not that nothing was found.
		if (name === 'sb.ssr' && code === 6) return 'no data';
		throw new Error(`it gave the status ${code}`);
	},

	/** Tests every address of the site, which takes a minute for each. The worst grade counts. */
	async ssllabs({ ask, wait }) {
		const test = `https://api.ssllabs.com/api/v3/analyze?host=${HOST}&publish=off`;
		let report = JSON.parse(await ask(`${test}&startNew=on`));
		for (let left = 40; report.status !== 'READY'; left--) {
			if (report.status === 'ERROR') throw new Error(report.statusMessage);
			if (!left) throw new Error('it wasn’t ready after ten minutes');
			await wait(15_000);
			// One question that goes wrong doesn't end the test.
			report = await ask(test).then(JSON.parse, () => report);
		}
		const grades = report.endpoints.flatMap(({ grade }) => (grade ? [known(grade)] : []));
		if (!grades.length) throw new Error('it gave no grade');
		return GRADES[Math.max(...grades.map((grade) => GRADES.indexOf(grade)))];
	},

	/** It has no address for programs. Without `force`, its page may show a visit from hours ago. */
	async blacklight({ read }) {
		const text = await read(`https://themarkup.org/blacklight?url=${HOST}&force=true`, /\bad trackers? found on this site/i);
		const count = /(\bno|\d+)\s+ad trackers? found on this site/i.exec(text)?.[1];
		if (!count) throw new Error('its page has another form');
		return count.toLowerCase() === 'no' ? '0' : count;
	}
};

/**
 * @param {string} shown
 * @param {string} found
 */
function isWorse(shown, found) {
	if (GRADES.includes(shown)) return GRADES.indexOf(found) > GRADES.indexOf(shown);
	return shown === 'safe' ? found !== shown : Number(found) > Number(shown);
}

/**
 * Looks everything up again.
 * @param {Tools} tools
 * @param {import('../../apps/web/checks.config.js').Check[]} [list]
 */
export async function lookUp(tools, list = checks) {
	return Promise.all(
		list.map(async (check) => {
			try {
				const found = await services[check.id](tools);
				return { ...check, found, worse: isWorse(check.result, found) };
			} catch (error) {
				return { ...check, problem: error instanceof Error ? error.message : String(error) };
			}
		})
	);
}

/** @param {Awaited<ReturnType<typeof lookUp>>} results */
export const report = (results) =>
	results
		.map(({ name, result, off, found, worse, problem }) =>
			problem
				? `? ${name}: couldn't check (${problem})`
				: `${worse ? '✗' : '✓'} ${name}: ${found}${worse ? `, worse than ${result}` : ''}${off ? ' (not on the site)' : ''}`
		)
		.join('\n');

/**
 * Keeps one issue open while a result is worse than on the site. Called from actions/github-script.
 * @param {object} o
 * @param {any} o.github
 * @param {any} o.context
 * @param {Awaited<ReturnType<typeof lookUp>>} o.results
 */
export async function keepIssue({ github, context, results }) {
	const here = context.repo;
	const issues = await github.paginate(github.rest.issues.listForRepo, {
		...here,
		state: 'open',
		creator: 'github-actions[bot]',
		per_page: 100
	});
	const open = issues.find((issue) => !issue.pull_request && issue.title.startsWith(PREFIX));
	// What the open issue is about stays in it until somebody can look again.
	const about = results.filter(({ name, worse, problem }) => worse || (problem && open?.title.includes(name)));
	const comment = (body) => github.rest.issues.createComment({ ...here, issue_number: open.number, body });

	if (about.some(({ worse }) => worse)) {
		const title = `${PREFIX} ${about.map(({ name }) => name).join(', ')}`;
		const rows = about.map(
			({ name, url, result, found = 'couldn’t check this time' }) => `| [${name}](${url}) | ${result} | ${found} |`
		);
		const body = [
			`Independent services now find something worse on https://${HOST} than the site shows:`,
			['| Service | Shown | Found |', '|---|---|---|', ...rows].join('\n'),
			'**Take it off the site until it’s good again:** add `off: true` to its entry in `apps/web/checks.config.js` and ' +
				'release that. The home page, the Privacy center and the tools then leave it out.',
			'The weekly check still looks it up, and closes this issue once it’s as good as before. To look now: ' +
				'`node .github/scripts/checks.mjs`'
		].join('\n\n');
		if (!open) return void (await github.rest.issues.create({ ...here, title, body }));
		if (open.title !== title) await comment(`Now about: ${about.map(({ name }) => name).join(', ')}`);
		if (open.title !== title || open.body !== body)
			await github.rest.issues.update({ ...here, issue_number: open.number, title, body });
	} else if (open && !about.length) {
		const back = results.filter(({ off }) => off).map(({ name }) => name);
		await comment(
			'Everything is as good as before.' +
				(back.length ? ` ${back.join(', ')}: take \`off: true\` out of \`apps/web/checks.config.js\` to show it again.` : '')
		);
		await github.rest.issues.update({ ...here, issue_number: open.number, state: 'closed', state_reason: 'completed' });
	}
}

/** The real services, over the network. */
export const tools = {
	async ask(url, init) {
		const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return response.text();
	},
	async read(url, until) {
		const { chromium } = createRequire(new URL('../../apps/web/package.json', import.meta.url))('@playwright/test');
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ locale: 'en-US' });
			await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
			await page.getByText(until).first().waitFor({ timeout: 180_000 });
			return await page.locator('body').innerText();
		} finally {
			await browser.close();
		}
	},
	wait: pause
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const results = await lookUp(tools);
	console.log(report(results));
	if (results.some(({ worse }) => worse)) process.exitCode = 1;
}
