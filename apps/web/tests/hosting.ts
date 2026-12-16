import { fileURLToPath } from 'node:url';
import { vendorPath } from '../../../packages/tools/src/lib/vendor';
import { qaTarget } from '../scripts/qa-target.mjs';
import { basePath } from '../site.config.js';
import { vendorLayout } from '../vendor.config.js';

/**
 * How the site under test is served (E2E_SERVER):
 * - 'cloudflare': the real Workers Static Assets router via local Wrangler, for the production build;
 * - 'swa': like Azure Static Web Apps, following build/staticwebapp.config.json (default at the root);
 * - 'subpath': a static host without custom headers, under BASE_PATH (default when BASE_PATH is set);
 * - 'preview': `vite preview` with the production headers.
 * E2E_BASE_URL tests a running or deployed site instead (served like E2E_SERVER says), E2E_PORT picks
 * the local port (default 4173) so parallel runs don't share a server.
 */
export type Server = 'cloudflare' | 'swa' | 'subpath' | 'preview';

const requested = process.env.E2E_SERVER;
if (requested && !['cloudflare', 'swa', 'subpath', 'preview'].includes(requested))
	throw new Error(`E2E_SERVER must be cloudflare, swa, subpath or preview (got "${requested}")`);
export const server: Server = (requested as Server | undefined) ?? (basePath ? 'subpath' : 'swa');
if ((server === 'swa' || server === 'cloudflare') && basePath)
	throw new Error(`E2E_SERVER=${server} serves the site from the root: unset BASE_PATH`);

export const port = Number(process.env.E2E_PORT) || 4173;
export const external = process.env.E2E_BASE_URL ? qaTarget(process.env.E2E_BASE_URL) : undefined;
export const baseURL = external ?? `http://localhost:${port}${basePath}/`;

/** Whether the host sends the production security headers (CSP, COOP/COEP…) with every response. */
export const hostHeaders = server !== 'subpath';

/** Where the build under test put a vendored file: '/vendor/fonts/x.ttf' → '/vendor/fonts-1a2b3c4d/x.ttf'. */
export function vendorFile(path: string): string {
	return vendorPath(
		path,
		vendorLayout(fileURLToPath(new URL('../build/vendor', import.meta.url))).dirs
	);
}
