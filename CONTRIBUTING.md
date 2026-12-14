# Contributing to Tiffin

Thanks for helping! Tiffin's promise is simple: **files never leave the user's device**. Every change must keep that true.

## Ground rules

- **No network calls to other origins.** No analytics, CDNs, fonts or APIs. Engines and models are self-hosted under `/vendor` and `/models`. The CSP (`apps/web/security.config.js`) enforces this; end-to-end tests fail on any third-party request.
- **No hard-coded root URLs.** Tiffin can also be served under a base path (`BASE_PATH`, e.g. `/tiffin`). Link pages with `link('/tools')` or `toolHref(tool)`, and load files with `assetUrl('/vendor/…')` from `#lib/paths.js` (tools get `ctx.assetUrl`). ESLint flags `'/…'` literals in `href`, `goto()` and `fetch()`.
- **No dark patterns.** No streaks, nagging, fake urgency or hidden opt-outs. Anything "engaging" must respect Calm mode.
- **Accessible by default.** Keyboard-operable, labelled, 24 px+ targets, sufficient contrast; the axe checks must stay green.
- **Friendly errors.** Throw `ToolError(message, hint)` from runners with a message a non-technical person understands.

## Setup

```sh
pnpm install
pnpm --filter web models
pnpm dev
```

Before opening a pull request run `pnpm verify`, and for UI or engine changes also `pnpm build && pnpm test:e2e`. The suite serves the build like production (Azure Static Web Apps). Changes to links, assets, headers or the service worker should also pass under a base path on a host without custom headers:

```sh
BASE_PATH=/tiffin pnpm build && BASE_PATH=/tiffin pnpm test:e2e
```

CI runs only the tests tagged `@base` that way on every push (the whole suite weekly), so tag a test `{ tag: '@base' }` when it guards something a base path can break: a link, an asset or worker URL, the manifest, the service worker.

New file types need an entry in `contentTypes` (`apps/web/security.config.js`), or the build fails: Azure doesn't serve extensions it doesn't know. Parallel end-to-end runs on one machine need different ports: `E2E_PORT=4174 pnpm test:e2e`.

## Adding a tool

1. Describe it in the category's `meta.ts` in `packages/tools/src/<category>/` with `defineTool({...})` — id, params, accepted/produced MIME types, SEO copy.
2. Implement `run(files, params, ctx)` in a `*.run.ts` file and register it in `packages/tools/src/runners.ts` (studios with a custom UI set `kind: 'studio'` and a `ui` key instead).
3. Add focused unit tests in `packages/tools/test/` for the behaviour you add.
4. It appears automatically in the catalogue, search, Magic Drop, recipes and the sitemap.

## Sign-off (DCO)

By contributing you certify the [Developer Certificate of Origin](https://developercertificate.org/) and agree your contribution is licensed under AGPL-3.0-only. Sign each commit:

```sh
git commit -s -m "Add …"
```

## Style

Prettier and ESLint are authoritative (`pnpm format`, `pnpm lint`). TypeScript is strict with `noUncheckedIndexedAccess`. Comment only where the code needs explaining.
