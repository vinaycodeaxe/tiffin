// Deployment settings, read from the environment at build time (see README → Deploy):
//   BASE_PATH   path the site is served under: '' (a domain root, the default) or e.g. '/tiffin'
//   SITE_URL    public URL including the base path, without a trailing slash (default: production)
//   SOURCE_URL  public source repository; empty hides every link to the source
//   BUY_ME_A_COFFEE_URL  optional public creator profile; a link only, never a connect-src origin
//   PACKS_URL   where large model packs are downloaded from; when it's another site (https://…), its
//               origin joins connect-src in the content security policy (connectOrigins)
// Used by vite.config.ts, playwright.config.ts and the build scripts. App code reads SITE from
// #lib/site.js and builds URLs with #lib/paths.js instead.

/**
 * @param {string | undefined} value
 * @returns {'' | `/${string}`}
 */
function normaliseBase(value = '') {
	const base = value.trim().replace(/\/+$/, '');
	if (base && !/^(\/[\w.~-]+)+$/.test(base))
		throw new Error(`BASE_PATH must look like "/tiffin" (got "${value}")`);
	return /** @type {'' | `/${string}`} */ (base);
}

/** @param {string | undefined} value */
const trimUrl = (value = '') => value.trim().replace(/\/+$/, '');

// Match the raw address, before URL parsing can discard a port, credentials or dot segments.
const sitePages = new Set([
	'about',
	'account',
	'api',
	'auth',
	'blog',
	'button',
	'checkout',
	'creators',
	'dashboard',
	'developers',
	'explore',
	'faq',
	'help',
	'home',
	'login',
	'logout',
	'membership',
	'pay',
	'payment',
	'payments',
	'posts',
	'pricing',
	'privacy',
	'register',
	'settings',
	'shop',
	'signin',
	'signup',
	'support',
	'terms',
	'widget'
]);

/** @param {string | undefined} value */
export function coffeeProfile(value = '') {
	const url = value.trim();
	if (!url) return '';
	const match = /^https:\/\/(?:www\.)?buymeacoffee\.com\/([a-z0-9][a-z0-9_-]*)\/?$/i.exec(url);
	if (!match?.[1] || sitePages.has(match[1].toLowerCase()))
		throw new Error(
			'BUY_ME_A_COFFEE_URL must be a public https://buymeacoffee.com/<creator> profile without a query or fragment'
		);
	return new URL(url).href.replace(/\/$/, '');
}

export const basePath = normaliseBase(process.env.BASE_PATH);
export const siteUrl = trimUrl(process.env.SITE_URL) || `https://tiffin.tools${basePath}`;
export const sourceUrl = trimUrl(process.env.SOURCE_URL);
export const buyMeACoffeeUrl = coffeeProfile(process.env.BUY_ME_A_COFFEE_URL);

if (new URL(siteUrl).pathname.replace(/\/+$/, '') !== basePath)
	throw new Error(`SITE_URL (${siteUrl}) must end with BASE_PATH ("${basePath}")`);
if (sourceUrl && !sourceUrl.startsWith('https://'))
	throw new Error(`SOURCE_URL must be an https:// URL (got "${sourceUrl}")`);

export const packsUrl = (process.env.PACKS_URL ?? '').trim();
const packsOrigin = URL.canParse(packsUrl) ? new URL(packsUrl) : null;
if (packsOrigin && packsOrigin.protocol !== 'https:')
	throw new Error(`PACKS_URL must be an https:// URL or a path on this site (got "${packsUrl}")`);

/** Origins besides the site's own that pages and workers may download from (CSP connect-src). */
export const connectOrigins = packsOrigin ? [packsOrigin.origin] : [];
