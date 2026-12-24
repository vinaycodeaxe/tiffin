import { defineConfig, devices } from '@playwright/test';
import { baseURL, external, port, server } from './tests/hosting';

// End-to-end tests run against the production build (`pnpm build` first, with the same BASE_PATH),
// served the way tests/hosting.ts describes. CI selects the server for the release being tested.
// E2E_MOBILE=1 adds phone-sized Chromium and WebKit runs; E2E_WORKERS sets the parallel workers (2).
const command = {
	cloudflare: `pnpm exec wrangler dev --local --port ${port} --inspector-port 0 --no-live-reload --log-level warn`,
	swa: `node scripts/serve.mjs --mode swa --port ${port}`,
	subpath: `node scripts/serve.mjs --mode subpath --port ${port}`,
	preview: `pnpm exec vite preview --port ${port} --strictPort`
}[server];

// Accessibility checks (axe) barely depend on the browser engine, so desktop WebKit skips them to save time:
// they run in Chromium, and in WebKit on phone-sized screens (E2E_MOBILE, the weekly run).
const A11Y = /has no detectable accessibility violations/;

// E2E_WEBKIT=smoke, for a quick local run: desktop WebKit runs only the tests tagged @smoke, plus every test in
// the files listed in E2E_WEBKIT_FILES (space-separated, e.g. the ones being changed), as the project
// webkit-changed. Chromium always runs everything, and CI all of WebKit too.
const webkitSmoke = process.env.E2E_WEBKIT === 'smoke';
const webkitFiles = (process.env.E2E_WEBKIT_FILES ?? '').split(/\s+/).filter(Boolean);

// The pack host (PACKS_URL on another site) is answered from local copies by a proxy that global setup starts
// (tests/pack-host.ts): every browser, service workers included, goes through it. Workers read its address,
// set by global setup, when they load this file. Its stand-in for the pack host has a self-signed certificate.
const packProxy = process.env.E2E_PACK_PROXY;
const proxied = (browser: 'chromium' | 'webkit') =>
	packProxy
		? {
				ignoreHTTPSErrors: true,
				launchOptions: {
					proxy: { server: packProxy, bypass: 'localhost,127.0.0.1,[::1]' },
					// Chromium applies ignoreHTTPSErrors to pages, not to their service workers.
					...(browser === 'chromium' ? { args: ['--ignore-certificate-errors'] } : {})
				}
			}
		: {};
const desktopSafari = { ...devices['Desktop Safari'], ...proxied('webkit') };

export default defineConfig({
	testDir: 'tests',
	testMatch: '**/*.e2e.ts',
	timeout: 120_000,
	expect: { timeout: 20_000 },
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	// In CI a failing test gets one more try: passing then marks it flaky (listed in the job summary
	// from results.json), failing again fails the job.
	retries: process.env.CI ? 1 : 0,
	// E2E_TIMEOUT_MINUTES (CI): stop the whole run in time to still write its report, rather than be killed
	// by the step's timeout.
	globalTimeout: (Number(process.env.E2E_TIMEOUT_MINUTES) || 0) * 60_000,
	// Two even on CI's two cores: much of a test's time is spent waiting (page loads, workers, timers).
	workers: Number(process.env.E2E_WORKERS) || 2,
	reporter: process.env.CI
		? [['github'], ['list'], ['json', { outputFile: 'test-results/results.json' }]]
		: 'list',
	globalSetup: './tests/pack-host.ts',
	use: {
		baseURL,
		// New visitors follow the device. language.e2e.ts and quality.e2e.ts test light ones.
		colorScheme: 'dark',
		trace: 'retain-on-failure',
		// E2E_CODECS stubs codec support in page and worker scripts (tests/fixtures.ts); a service worker
		// would serve those scripts past the stub.
		...(process.env.E2E_CODECS ? { serviceWorkers: 'block' as const } : {})
	},
	webServer: external
		? undefined
		: {
				command,
				url: baseURL,
				// Never test against a server another run left on this port.
				reuseExistingServer: false,
				timeout: 60_000
			},
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'], ...proxied('chromium') } },
		{
			name: 'webkit',
			use: desktopSafari,
			grepInvert: A11Y,
			...(webkitSmoke ? { grep: /@smoke/ } : {})
		},
		...(webkitSmoke && webkitFiles.length
			? [
					{
						name: 'webkit-changed',
						use: desktopSafari,
						testMatch: webkitFiles.map((file) => `**/${file.split('/').pop()}`),
						grepInvert: [A11Y, /@smoke/]
					}
				]
			: []),
		...(process.env.E2E_MOBILE
			? [
					{ name: 'mobile-chromium', use: { ...devices['Pixel 7'], ...proxied('chromium') } },
					{ name: 'mobile-webkit', use: { ...devices['iPhone 15'], ...proxied('webkit') } }
				]
			: [])
	]
});
