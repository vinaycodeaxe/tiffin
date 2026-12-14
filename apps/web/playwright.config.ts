import { defineConfig, devices } from '@playwright/test';
import { baseURL, external, port, server } from './tests/hosting';

// End-to-end tests run against the production build (`pnpm build` first, with the same BASE_PATH),
// served the way tests/hosting.ts describes: by default like Azure Static Web Apps (production).
// E2E_MOBILE=1 adds phone-sized Chromium and WebKit runs.
const command = {
	swa: `node scripts/serve.mjs --mode swa --port ${port}`,
	subpath: `node scripts/serve.mjs --mode subpath --port ${port}`,
	preview: `pnpm exec vite preview --port ${port} --strictPort`
}[server];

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
	workers: process.env.CI ? undefined : 2,
	reporter: process.env.CI
		? [['github'], ['list'], ['json', { outputFile: 'test-results/results.json' }]]
		: 'list',
	use: { baseURL, trace: 'retain-on-failure' },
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
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'] } },
		...(process.env.E2E_MOBILE
			? [
					{ name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
					{ name: 'mobile-webkit', use: { ...devices['iPhone 15'] } }
				]
			: [])
	]
});
