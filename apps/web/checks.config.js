// Single list of what independent services find when they test https://tiffin.tools. The Privacy center shows it, the home
// page three of them, and every tool links to it. These are plain links: the site itself never asks the services.
// Once a week .github/scripts/checks.mjs looks the results up again, and opens an issue if one is worse than what's here.
// No environment access and nothing from Node here: the app bundles this file.

/**
 * @typedef {object} Check
 * @property {'mozilla' | 'google' | 'blacklight' | 'ssllabs'} id
 * @property {string} name The service, the same in every language.
 * @property {string} url Where everyone can see the current result.
 * @property {string} result What the site shows: a grade, 'safe', or the number of ad trackers.
 * @property {true} [off] Not on the site, because the result has got worse. It's still looked up every week.
 */

/** @type {Check[]} */
export const checks = [
	{
		id: 'mozilla',
		name: 'Mozilla HTTP Observatory',
		url: 'https://developer.mozilla.org/en-US/observatory/analyze?host=tiffin.tools',
		result: 'A+'
	},
	{
		id: 'google',
		name: 'Google Safe Browsing',
		url: 'https://transparencyreport.google.com/safe-browsing/search?url=tiffin.tools',
		result: 'safe'
	},
	{
		id: 'blacklight',
		name: 'The Markup, Blacklight',
		url: 'https://themarkup.org/blacklight?url=tiffin.tools',
		result: '0'
	},
	{
		id: 'ssllabs',
		name: 'Qualys SSL Labs',
		url: 'https://www.ssllabs.com/ssltest/analyze.html?d=tiffin.tools',
		result: 'A+'
	}
];

/**
 * What a site can show. A copy at another address has no results of its own.
 * @param {string} siteUrl
 */
export const checksOf = (siteUrl) =>
	siteUrl === 'https://tiffin.tools' ? checks.filter(({ off }) => !off) : [];
