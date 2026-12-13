# Tiffin

**Your files never leave your device.** Tiffin is a free, open-source toolbox for PDFs, images, audio and data that runs entirely in the browser — plus **Recipes**: chain tools into one-click workflows and share them as a link. The link carries the steps; your files never travel.

- **37 tools** — merge/compress/sign/redact/OCR PDFs, compress/convert/resize images, on-device background removal and face blur, speech-to-text, CSV/JSON/Excel/SQL studios, encryption, checksums, ZIP, QR codes, regex, diff, encoders and more.
- **Recipes** — e.g. _merge → compress under 18 MB → number pages_ as one click, on one file or a hundred. Ten starter recipes; build your own; share via `#r1.…` links (secrets are stripped and asked for at run time).
- **Private by construction** — every page ships `connect-src 'self'`, so the browser itself blocks uploads to anywhere else. A live request ledger in the [Privacy center](apps/web/src/routes/privacy/+page.svelte) shows the proof.
- **Works offline** — installable PWA with a service worker; engines and AI models are cached on first use or on demand.
- **On-device AI** — ONNX Runtime (WebAssembly), Whisper, U²-Net and YuNet run locally; models are self-hosted and pinned by SHA-256.
- **Respectful design** — no streaks or dark patterns; _Calm mode_ turns off every engagement feature. WCAG 2.2 AA checked with axe.

## How it works

```
apps/web            SvelteKit 3 (Svelte 5) static site + service worker + Cloudflare Worker
packages/core       Tool contracts, registry, recipe codec, pipeline engine (framework-free, unit-tested)
packages/tools      Tool metadata and runners (pdf-lib, pdf.js, jSquash, Tesseract, ONNX Runtime, SQLite …)
```

- Every page is **prerendered** to static HTML. Tools run in **Web Workers** (a pool sized to the device) or on the main thread when they need the DOM; heavy jobs are memory-gated.
- The **recipe engine** streams files through map steps item-by-item and treats reduce steps (merge, zip) as barriers; failures are collected per file.
- **Security headers** live in one place, [`apps/web/security.config.js`](apps/web/security.config.js): a strict HTTP CSP for every response, plus a hash-based `<meta>` CSP with **Trusted Types** on pages. COOP/COEP enable multi-threaded WASM.
- Engines (`/vendor/*`) are copied from `node_modules` at build time; models (`/models/*`) are downloaded once by `pnpm --filter web models` and verified against [`packs.json`](packages/tools/src/ai/packs.json).

## Develop

Requirements: Node ≥ 22 and pnpm (see `packageManager` in `package.json`).

```sh
pnpm install
pnpm --filter web models      # download + verify AI models into apps/web/static/models (≈ 45 MB)
pnpm dev                      # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `pnpm check` | Type-check every package (svelte-check, tsc, service worker) |
| `pnpm lint` | Prettier + ESLint (type-aware) |
| `pnpm test` | Unit tests (Vitest) for core, tools and web |
| `pnpm build` | Static production build in `apps/web/build` |
| `pnpm --filter web budget` | First-load JS budget per page and 25 MiB file limit |
| `pnpm licenses:check` | Fails on licences that aren't AGPL-compatible (`--notices` regenerates `THIRD_PARTY_NOTICES.md`) |
| `pnpm test:e2e` | Playwright in Chromium + WebKit against the production build (`pnpm build` first) |
| `pnpm verify` | Everything above except end-to-end tests |

End-to-end tests fail on any console error, CSP/Trusted Types violation or third-party request, and cover real PDF/image/AI work, recipes, sharing, offline use and accessibility (axe).

## Deploy (Cloudflare)

The site is static files plus a tiny Worker ([`apps/web/worker/index.ts`](apps/web/worker/index.ts)) that serves `/models/*` from R2, because some model files exceed the 25 MiB static-asset limit.

```sh
cd apps/web
pnpm exec wrangler r2 bucket create tiffin-models
# upload each model file under the same key as its URL path, e.g.:
pnpm exec wrangler r2 object put tiffin-models/models/u2netp.onnx --file static/models/u2netp.onnx
pnpm build && pnpm exec wrangler deploy
```

`build/_headers` (generated from `security.config.js`) applies the security headers to static files; the Worker applies the same headers to model responses.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: see [SECURITY.md](SECURITY.md).

## Licence

[GNU AGPL-3.0-only](LICENSE). Third-party packages are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); AI model licences are in [`packs.json`](packages/tools/src/ai/packs.json).
