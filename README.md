# Tiffin

**Your files never leave your device.** Tiffin is a free, open-source toolbox for PDFs, images, audio and data that runs entirely in the browser — plus **Recipes**: chain tools into one-click workflows and share them as a link. The link carries the steps; your files never travel.

**Live:** https://tiffin.tools

- **102 tools** — merge/compress/sign/redact/OCR/crop/compare PDFs, PDF to Word, Markdown and Excel, scan to PDF, Word/Excel/PowerPoint to PDF and Office format conversions (DOC to DOCX, ODT, CSV to Excel…), CSV to PDF, compress/convert/resize/crop images, passport and exam-form photos, signature cut-outs, watermarks and collages, pixelate areas, colour palettes and favicons, on-device background removal, face blur and AI upscaling, video compression for WhatsApp/email, video & audio conversion, trimming, joining, GIFs, stills and contact sheets, burnt-in subtitles, background-noise removal, an audio converter and ringtone maker, a screen & camera recorder, speech-to-text and text-to-speech (English and Hindi), translation and summaries (Chrome's built-in AI), CSV/JSON/Excel/SQL studios, a GST invoice and quotation maker, a Markdown editor (HTML to Markdown, export to Word/PDF), a word counter, case converter and text cleaner, calculators (age, EMI, GST, percentage, SIP, units — with lakh/crore formatting), barcodes and QR codes, 2FA codes, encrypted note links, hidden-metadata removal, RAR/7z/TAR extraction and AES-256 password-protected ZIPs, encryption, checksums, regex, diff, code formatting, JSON to types, timestamps, cron, number bases, colour contrast, encoders and more.
- **Recipes** — e.g. _merge → compress under 18 MB → number pages_ as one click, on one file or a hundred. Twenty-one starter recipes; build your own; share via `#r1.…` links (secrets are stripped and asked for at run time).
- **Private by construction** — every page ships `connect-src 'self'` (plus Tiffin's own model host, which only serves model files), so the browser itself blocks uploads to anywhere else. A live request ledger in the [Privacy center](apps/web/src/routes/privacy/+page.svelte) shows the proof.
- **Works offline** — installable PWA. A first visit saves every page (about 0.6 MiB including the site shell); a tool's code, engines and AI models are saved the first time it's used, or all at once from Settings. See [Offline](#offline).
- **Office files** — Word, Excel and PowerPoint to PDF, and DOC/XLS/PPT/ODF to and from DOCX/XLSX/PPTX, with LibreOffice compiled to WebAssembly and running on the device (a 48 MB download, once); Word also has a no-download lite engine. See [Office engine](#office-engine).
- **On-device AI** — ONNX Runtime (WebAssembly) runs Whisper, U²-Net, YuNet, Real-ESRGAN and Kokoro locally; models are self-hosted (the largest, optional ones on Tiffin's model host) and pinned by SHA-256. Translate and Summarize use the AI built into Chrome, which keeps text on the device too.
- **Respectful design** — no streaks or dark patterns; _Calm mode_ turns off every engagement feature. WCAG 2.2 AA checked with axe.

## How it works

```
apps/web            SvelteKit 3 (Svelte 5) static site + service worker (+ optional Cloudflare Worker)
packages/core       Tool contracts, registry, recipe codec, pipeline engine (framework-free, unit-tested)
packages/tools      Tool metadata and runners (pdf-lib, pdf.js, jSquash, Tesseract, ONNX Runtime, SQLite, libarchive, zip.js, Prettier …)
```

- Every page is **prerendered** to static HTML. Tools run in **Web Workers** (a pool sized to the device) or on the main thread when they need the DOM; heavy jobs are memory-gated.
- The **recipe engine** streams files through map steps item-by-item and treats reduce steps (merge, zip) as barriers; failures are collected per file.
- **Security headers** live in one place, [`apps/web/security.config.js`](apps/web/security.config.js): a strict HTTP CSP for every response, plus a hash-based `<meta>` CSP with **Trusted Types** on pages. COOP/COEP enable multi-threaded WASM. The build turns them into the host's configuration (`staticwebapp.config.json` for Azure, `_headers` for Cloudflare); where a host can't send headers, the service worker adds them — see [Deploy](#deploy).
- Engines (`/vendor/*`) are copied from `node_modules` at build time, each package into a folder named after its content (`/vendor/tesseract-1a2b3c4d/`, [`vendor.config.js`](apps/web/vendor.config.js)) that hosts serve `immutable`; code names files by package (`ctx.assetUrl('/vendor/tesseract/worker.min.js')`) and every `assetUrl()` adds the hash with `vendorPath()` from [`vendor.ts`](packages/tools/src/lib/vendor.ts); models (`/models/*`) are downloaded once by `pnpm --filter web models` and verified against [`packs.json`](packages/tools/src/ai/packs.json).
- **First loads don't grow with the catalogue.** Pages get what they show from build-time data (`+page.server.ts`, inlined in the prerendered HTML), and browser code that needs every tool — search, Magic Drop, next-step suggestions, recipes — loads the catalogue on demand with `catalogue()` from [`apps/web/src/lib/catalogue.ts`](apps/web/src/lib/catalogue.ts). Studios carry their CSS in their own lazy chunks. `budget` fails if tool metadata reaches the home, catalogue or tool pages' first load; `budget:growth` builds with ten more tools and fails if those pages grow by over 1 KB.
- **Nothing big ships twice.** Pages and each worker are bundled separately, so code both use would ship twice and download twice: in a session that uses both, and when Settings makes every tool work offline. Tool code is bundled only where the tool runs (the page loads [`runners.main.ts`](packages/tools/src/runners.main.ts), the tool worker [`runners.worker.ts`](packages/tools/src/runners.worker.ts)), workers name their assets as pages do so codecs and pdf.js's worker ship once, and libheif loads as one file both share. `budget` fails on identical files of 100 KB or more and on any package bundled into two bundles (recorded by [`scripts/bundle-graphs.mjs`](apps/web/scripts/bundle-graphs.mjs)) beyond the few both need (`DUPLICATES_ALLOWED`).
- **eSpeak NG** (pronunciation for text to speech, GPL-3.0-or-later) is built from its 1.52.0 release by [`tools/espeak/build-espeak.sh`](tools/espeak/build-espeak.sh) — pinned Emscripten, CMake and Python, with [`espeak-ng.patch`](tools/espeak/espeak-ng.patch) — into the committed `tools/espeak/dist/espeak-ng.mjs` (English and Hindi data). It runs only in its own worker, as a separate program that exchanges plain data with the app.
- The site works at a domain root or under a base path such as `/tiffin`: app code builds every URL with `link()` / `assetUrl()` from [`apps/web/src/lib/paths.ts`](apps/web/src/lib/paths.ts).

### Offline

The service worker ([`src/service-worker/index.ts`](apps/web/src/service-worker/index.ts)) keeps a first visit small, which matters on mobile data and keeps the site within the hosting plan's 100 GB of monthly bandwidth:

- **On install** it saves every prerendered page and its `__data.json`, their JS and CSS, the default fonts and small static files. [`write-offline.mjs`](apps/web/scripts/write-offline.mjs) packs the HTML and data into one `/_app/immutable/pages-<hash>.bin`. The worker checks the version and SHA-256 from `/_app/offline.json`, then restores the original bytes and security headers at their usual URLs. Browsers without gzip decompression fetch the individual pages instead. A failed update leaves the previous worker in charge. The packed install is about 0.57 MiB to download (6.5 MiB on the device); `budget` fails above 2 MiB.
- **A tool's own code** (chunks, workers and WebAssembly codecs; about 16.3 MiB to download for every tool) is saved the first time it's used. Files loaded before the worker took over are copied from the browser's HTTP cache when available.
- **Bulk downloads are opt-in.** Settings → Offline → _Get_ saves the remaining tool code. _Make all tools work offline_ also gets required packs and asks for tool code to be kept current after updates. Separately, _Download tools in the background on Wi-Fi_ is off by default, including for old browsers where `autoOffline: true` could be saved without a choice. If enabled, it runs on later visits only on reported fast Wi-Fi or Ethernet. Data Saver blocks background downloads. See [`offline.ts`](apps/web/src/lib/offline.ts).
- Build files are named by their content and kept in one cache shared by versions (`tiffin-code`), so an update downloads only what changed, and the files a new version no longer uses are deleted when it takes over. Pages and their data are kept per version. When a file is gone because the site was updated since the page loaded, the worker fetches the update so the page can offer _Refresh_, and the tool explains what happened.

### Office engine

The Office tools (`office.*`) run LibreOffice in the browser: the [`@matbee/libreoffice-converter`](https://github.com/matbeedotcom/libreoffice-document-converter) 2.7.2 build of LibreOffice core 24.8 (commit [`d1c9e0e4`](https://github.com/LibreOffice/core/tree/d1c9e0e4e1ddeb24fe8f93e56860b3765043f8b1)), a headless WebAssembly build (no Qt GUI, no poppler) published with npm provenance, and still the newest such build. LibreOffice 24.8 itself is past its end of life (June 2025), and the engine parses untrusted files: it only ever opens them inside its own worker, which can reach no server but this site and the pack host and can't run `eval`; when a newer build appears, see _Updating_ below. Tiffin hosts every byte itself:

- **What ships where.** The JavaScript glue is in the build (`/vendor/libreoffice/`, patched by [`office-glue.mjs`](apps/web/scripts/office-glue.mjs) so embind builds no code with `new Function` and runs under the CSP without `'unsafe-eval'`). `soffice.wasm` and `soffice.data` (236 MiB) are cut into 16 MiB chunks served brotli-encoded from the [model packs host](#model-packs-host): a 48 MB download, pinned per chunk by size and SHA-256 in `packs.json` (pack `office`), resumable, cached for offline use and removable in Settings. Fonts ship in the build (`/vendor/fonts/`, OFL): Noto Sans for nine Indian scripts and metric-compatible stand-ins for Arial, Times New Roman, Courier New, Calibri and Cambria; [`fonts.ts`](packages/tools/src/lib/fonts.ts) exposes them to every PDF tool (`scriptsIn`, `splitByScript`, `loadFonts`; see [Text in the PDFs Tiffin makes](#text-in-the-pdfs-tiffin-makes)).
- **How it runs.** One module worker per page ([`engine.worker.ts`](packages/tools/src/office/engine.worker.ts)) with LibreOffice's threads, so it needs a cross-origin isolated page (Azure sends COOP/COEP), threads and about 2 GB of memory. Phones, small devices and hosts without the headers get a clear reason instead; Word to PDF then uses the lite engine (docx-preview layout, drawn with the same fonts and shaping, selectable text) and Excel to PDF prints tables (CSV to PDF). LibreOfficeKit starts LibreOffice without soffice's `main()`, and the worker keeps started threads in reserve before every conversion, because a browser can't start a new worker while LibreOffice blocks the engine's thread.
- **Licences.** LibreOffice is MPL-2.0 with bundled third-party libraries under their own licences. Next to the chunks, the pack host keeps `SOURCE.txt`, LibreOffice's `COPYING.MPL` and third-party licence list, and upstream's build configuration and patch, all pinned to exact commits. The site's `/licenses/notices.txt` carries that licence list too, as text (`apps/web/licenses/notices/packs/office/`, written by `office-pack.mjs notices`). The engine's code only ever runs in its own workers.
- **Tests.** `packages/tools/test/office-engine.test.ts` runs the same runtime and patched glue in Node; `apps/web/tests/office.e2e.ts` converts generated DOCX/XLSX/PPTX in Chromium and WebKit, serving the pack chunks from the installed npm package (no download), and checks the worker's CSP.
- **Updating.** Bump `@matbee/libreoffice-converter` (exact version, in `apps/web` and `packages/tools`), update `RUNTIME` and `PACK_DIR` in [`office-pack.mjs`](apps/web/scripts/office-pack.mjs) (a new versioned directory: chunks are immutable), then `node apps/web/scripts/office-pack.mjs pin` (packs.json), `upload`, `verify` and `notices` (the licence list for the new core commit). The build fails while the pins and the installed runtime disagree, and `office-glue.mjs` fails if the patched glue changed.

### Text in the PDFs Tiffin makes

Every tool that writes text into a PDF — Fill & sign, watermarks, CSV to PDF, the calculators' and invoice PDFs, the PDF comparison report and the lite Word engine — draws it through [`pdf-text.ts`](packages/tools/src/lib/pdf-text.ts):

```ts
const fonts = await pdfTextFonts(doc, ctx, texts, { bold: true }); // every text that will be drawn
drawShapedText(page, 'प्रिया क्षत्रिय · ₹1,200', { fonts, size: 12, x, y, maxWidth: 200, align: 'right' });
fonts.measure(text, size, { bold }); fonts.wrap(text, size, width); fonts.unsupported(texts);
```

- Text the standard PDF fonts can write (Latin, WinAnsi) uses them (Helvetica & co, not embedded), so those files stay small and unchanged.
- Anything else is shaped by [HarfBuzz](https://harfbuzz.github.io/) 15.0.0 ([harfbuzzjs](https://github.com/harfbuzz/harfbuzzjs) 1.6.4, WebAssembly, 0.5 MB, vendored to `/vendor/harfbuzz/`, loaded on first use and cached for offline use) in Tiffin's own fonts, so conjuncts, reordered and split vowel signs and marks come out as browsers draw them. [`shaped-text.ts`](packages/tools/src/lib/shaped-text.ts) embeds a subset of each font as a CID font: every glyph's width is its shaped advance (mark offsets folded in), and its ToUnicode entry is the characters it stands for, so copying and searching return the text as typed. Glyphs that stand for no character (the second half of a split vowel sign, like Tamil கொ) are drawn as outlines; translucent text (watermarks) is drawn as outlines in a transparency group over the same text set invisibly, so overlapping glyphs show no seams.
- Characters no bundled font has (emoji, scripts beyond India's and Latin) are refused with a message where they'd matter (signatures, watermarks, invoices) and print as empty boxes elsewhere, still copying as themselves.
- New PDF code draws text the same way: `packages/tools/test/pdf-text-usage.test.ts` fails on pdf-lib's `drawText` or `showText` anywhere else, unless the text is a constant or a `// pdf-text: ascii-only` comment (or `latin-only`, for text checked against the standard fonts) says why it can't be anything else.
- Tests: `packages/tools/test/shaped-text.test.ts` round-trips every script through pdf.js text extraction; `apps/web/tests/shaping.e2e.ts` compares pdf.js renderings with the browser's own shaping of the same fonts in Chromium and WebKit, and fills a form in Hindi.

## Develop

Requirements: Node ≥ 22 and pnpm (see `packageManager` in `package.json`).

```sh
pnpm install
pnpm --filter web models      # download + verify AI models into apps/web/static/models (≈ 50 MB)
pnpm --filter web models tts-kokoro tts-kokoro-hindi   # optional: text to speech (93 MB, and 2 MB of Hindi voices), for its local e2e test
pnpm dev                      # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `pnpm check` | Type-check every package (svelte-check, tsc, service worker) |
| `pnpm lint` | Prettier + ESLint (type-aware, two threads) |
| `pnpm test` | Unit tests (Vitest) for core, tools and web |
| `pnpm build` | Static production build in `apps/web/build`, including `staticwebapp.config.json` |
| `pnpm --filter web budget` | First-load JS budget per page (130 KB for the home, catalogue and tool pages, 160 KB elsewhere), no tool metadata in those pages' first loads, nothing of 100 KB or more shipped twice, the Azure Static Web Apps size and file-count limits, and the 15 largest files |
| `pnpm --filter web budget:growth` | Builds twice — with ten placeholder tools and without — and fails if the home, catalogue or tool pages' first load grows by more than 1 KB (on demand; it takes two builds) |
| `pnpm licenses:check` | After `pnpm build`: fails on licences that aren't AGPL-compatible and on copyleft components that ship without a pinned source ([Copyleft components](#copyleft-components); `--notices` regenerates `THIRD_PARTY_NOTICES.md`) |
| `pnpm test:e2e` | Playwright in Chromium + WebKit against the production build (`pnpm build` first) |
| `pnpm --filter web serve --mode swa` | Serves `apps/web/build` the way Azure Static Web Apps does (port 4173) |
| `pnpm verify` | Everything above except end-to-end tests |

End-to-end tests fail on any console error, CSP/Trusted Types violation or request to another site (other than the declared model host), and cover real PDF/image/AI/archive work, recipes, sharing, offline use and accessibility (axe). Outputs are checked with independent readers written from the format specs ([`apps/web/tests/formats.ts`](apps/web/tests/formats.ts): ZIP with AES/ZipCrypto decryption, ICO, PNG, PDF text). By default they run against a server that applies the generated `staticwebapp.config.json` like Azure does (headers, redirects, content types, 404 page). The other ways to serve the build ([`apps/web/tests/hosting.ts`](apps/web/tests/hosting.ts)):

```sh
# Under a base path, on a host without custom headers (the service worker supplies them):
BASE_PATH=/tiffin pnpm build && BASE_PATH=/tiffin pnpm test:e2e
# Behind `vite preview` (the production headers, like Cloudflare):
E2E_SERVER=preview pnpm test:e2e
# Against an already running local production build:
E2E_BASE_URL=http://localhost:4173/ pnpm test:e2e
```

`E2E_PORT` picks the port (default 4173) so several runs can share a machine, `E2E_WORKERS` the number of parallel workers (default 2), `E2E_MOBILE=1` adds phone-sized Chromium and WebKit runs, and `E2E_CODECS=linux` makes the browsers report H.264 and AAC as unsupported, as on Linux without platform codecs (e.g. `E2E_CODECS=linux pnpm test:e2e media recorder`). `E2E_WEBKIT=smoke` limits desktop WebKit to the tests tagged `@smoke` (plus the files in `E2E_WEBKIT_FILES`), for a quick local run. Tests tagged `@base` guard what a base path can break (links, asset and worker URLs, the manifest, the service worker); CI runs them under `/tiffin` on every push: `BASE_PATH=/tiffin pnpm test:e2e --project=chromium --grep @base`.

`warm-cache.e2e.ts` runs each worker-based tool, reloads the page so the browser revalidates its cache, checks that it's still cross-origin isolated, and runs the tool again; it skips without `E2E_BASE_URL`, so point it at a production build served by `scripts/serve.mjs --mode swa`, which answers revalidations as Azure does. For layout, `node apps/web/scripts/visual-qa.mjs --out qa-report` defaults to `http://localhost:4173/`, opens every page in the sitemap at 390 × 844 and 1440 × 900 in Chromium and WebKit, saves screenshots and reports layout and console issues.

**Keep suites local.** A full live run can consume gigabytes. Playwright (`E2E_BASE_URL`) and visual QA (`--base`) refuse `tiffin.tools`, `filekit.page`, their subdomains and Azure Static Web Apps hosts before making a request. Only for a narrowly scoped, intentional live check, set `ALLOW_LIVE_QA=1` for that command. CI's small post-deployment checks are separate.

## Deploy

The build (`apps/web/build`) is plain static files. These settings shape it; they're read from the environment at build time by [`apps/web/site.config.js`](apps/web/site.config.js):

| Variable | Default | Purpose |
| --- | --- | --- |
| `BASE_PATH` | _(empty)_ | Path the site is served under, e.g. `/tiffin` (production: the domain root) |
| `SITE_URL` | `https://tiffin.tools` + `BASE_PATH` | Public URL including the base path: canonical links, sitemap, `robots.txt`, `security.txt` |
| `SOURCE_URL` | _(empty)_ | Public source repository; production: `https://github.com/vinaycodeaxe/tiffin`. The app then links it (footer, About, Privacy center), calls itself open source and ships `/.well-known/security.txt`, whose contacts are the repository's security advisories and `SECURITY.md`. Empty, it does none of that |
| `BUY_ME_A_COFFEE_URL` | _(empty)_ | To enable optional support, set this **Actions repository variable** to your public `https://buymeacoffee.com/<creator>` profile and rebuild. Use the profile itself, not a checkout, query or fragment. Leave it empty to hide both links. The footer and successful results (outside Calm mode) open it in a new tab without a referrer. Nothing is loaded from Buy Me a Coffee before a click. |
| `PACKS_URL` | _(empty)_ | Where optional model packs (`"optional": true` in `packs.json`) download from; production: `https://filekitpacks.blob.core.windows.net/packs/`. When it's another site (`https://…`), its origin is added to `connect-src` in both content security policies and those packs are left out of the build ([`prune-packs.mjs`](apps/web/scripts/prune-packs.mjs)). See [Model packs host](#model-packs-host) |

### Azure Static Web Apps (production)

Production uses Cloudflare in front of the Azure Static Web App `filekit` (resource group `rg-filekit`, Free plan), serving **https://tiffin.tools**. `filekit.page`, the site's first address, redirects there ([Domains](#domains-cloudflare-dns)).

**Azure doesn't revalidate properly.** Every file has the same ETag (one per deployment), and a request with a matching `If-None-Match` gets a bare `304` with no headers but `Date`: no COEP, CSP or Cache-Control. WebKit then refuses a worker script for its missing `Cross-Origin-Embedder-Policy`, and a service worker's fetch of one fails with _Load failed_, which broke OCR and text to speech in Safari for returning visitors. So nothing whose headers matter is ever revalidated: build files (`/_app/immutable/`) and vendored engines (`/vendor/`) are named after their content and served `immutable`, and the service worker fetches pages, worker scripts and other files it doesn't have with `cache: 'no-store'`, in a request made from the URL, as WebKit keeps the cache mode of a request it copies (after a reload, revalidation). Pages themselves are fine: WebKit keeps a page's headers, and its cross-origin isolation, on a bare 304. [`serve.mjs`](apps/web/scripts/serve.mjs) answers like Azure, and the end-to-end tests _a returning visitor, whose browser has the files cached_ reload with a warm cache in Chromium and WebKit, with and without the service worker.

On every push to `main` that changes more than Markdown (files in `apps/web/static` count, as they ship), [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs one job in the [Playwright container image](https://playwright.dev/docs/ci#via-containers), which comes with the browsers (keep its tag at the `@playwright/test` version; the setup step warns when they differ):

1. **Checks** — type checks, lint, unit tests and licences.
2. **Base path** — the site built under `/tiffin`, served without custom headers, and the end-to-end tests tagged `@base` (Chromium): links, asset and worker URLs, the manifest, offline use and the service worker's header fallback.
3. **Production** — the build for https://tiffin.tools, the budget, and the whole end-to-end suite (Chromium + WebKit) on a server that follows the build's `staticwebapp.config.json`.
4. **Deploy** — only if everything passed: uploads that exact build with [`Azure/static-web-apps-deploy`](https://github.com/Azure/static-web-apps-deploy), then checks that https://tiffin.tools serves the new version with its security headers and that the other host names still redirect to it with a 301, path and query kept: the app's Azure host from Azure, `www.tiffin.tools`, `filekit.page` and `www.filekit.page` from Cloudflare. A run started by hand on `main` (*Actions → CI → Run workflow*) deploys and checks the same way, for instance after a change to the domains. Azure occasionally fails an upload that went through with _Failure during content distribution_; the job then tries once more after two minutes (with a warning) before it fails. Without the `AZURE_STATIC_WEB_APPS_API_TOKEN` secret it skips with a notice instead.
5. **Report** — if a step failed, opens a _main is red: <sha>_ issue (or comments on the open one); the next run that passes closes it.

Every push runs the whole end-to-end suite in desktop Chromium and WebKit, about 21 minutes in CI (the step stops at 40). Accessibility checks run in Chromium only, as axe's results barely depend on the engine; phone-sized WebKit runs them weekly.

What pushes skip runs weekly in [`.github/workflows/weekly.yml`](.github/workflows/weekly.yml) (Mondays, or *Actions → Weekly checks → Run workflow*): the whole suite under `/tiffin` without host headers (desktop Chromium + WebKit), and the production build on phones (`E2E_MOBILE=1`). Failures open a _Weekly checks failed: <sha>_ issue, which the next passing run closes.

A test that fails gets one retry in CI: if it then passes, it's listed as flaky in the job summary and doesn't block the deploy; if it fails again, the job fails.

**Actions minutes.** The repository is public, so runs on GitHub's standard runners cost nothing, and every push runs all of WebKit again. While it was private, minutes were limited (2,000 a month on the Free plan) and each job was billed rounded up to whole minutes, so pushes ran only WebKit's `@smoke` tests. What else that shaped stays, as it keeps a push quick: a single job, phones and the base-path suite weekly, accessibility checks in desktop Chromium only, and no run for Markdown-only pushes. A push takes about 27 minutes with the deploy, most of it the end-to-end suite (320 tests in mid-December 2026).

`pnpm build` writes `build/staticwebapp.config.json` ([`scripts/write-swa-config.mjs`](apps/web/scripts/write-swa-config.mjs)) from `security.config.js`:

- **Headers** on every response: the CSP (combined with each page's hash-based `<meta>` CSP, so both apply), COOP/COEP (cross-origin isolated from the first visit), `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy`. Azure's default `Cache-Control: public, no-cache, no-transform` requires revalidation and [prevents Cloudflare from injecting an analytics beacon](https://developers.cloudflare.com/web-analytics/get-started/#sites-proxied-through-cloudflare) into HTML. `/_app/immutable/*` and `/vendor/*` override it with one-year immutable caching and remain compressible.
- **A rewrite for every prerendered page** (`/tools` → `tools.html`), `trailingSlash: never` (`/tools/` and `/tools.html` redirect to `/tools`), and the app's `404.html` with status 404 for anything else.
- **A content type for every file extension in the build.** Static Web Apps refuses extensions it doesn't know, so the build fails on an extension missing from `contentTypes` and on files without one, and the config must stay under Azure's 20 KB limit.

#### Free plan limits

| Limit | Free plan | Guard |
| --- | --- | --- |
| Size of one environment | 250 MB | `budget` fails above 230 MiB (the build is ≈ 81 MiB) |
| Files | 15,000 | `budget` fails above 14,000 (the build has ≈ 950) |
| Custom domains | 2 | `tiffin.tools` and `www.tiffin.tools`; `filekit.page` redirects from Cloudflare instead ([Domains](#domains-cloudflare-dns)) |
| Bandwidth | 100 GB a month per subscription, no overage on Free | `alert-filekit-swa-data-out` (see below) |
| `staticwebapp.config.json` | 20 KB | `write-swa-config.mjs` |

Large AI models count against the 250 MB, which is why big packs can live elsewhere (`PACKS_URL`).

#### Hosting limits & scaling

**Bandwidth is the limit that matters.** The Free plan includes 100 GB a month for the whole subscription and has no overage: once it's used up, Azure stops serving the site until the next month. (Standard includes the same 100 GB and then bills $0.20 per GB.) The pack host is billed separately, as Blob Storage egress: Azure's first 100 GB a month of internet egress, across all services, is free, then about $0.12 per GB from Central India.

Approximate browser downloads in December 2026. First-visit, tool-code and full-offline figures use a local production build with Brotli quality 4 for text and local copies of the model files. Cloudflare cache hits do not count against the Azure origin.

| What | From | Download |
| --- | --- | --- |
| A first visit (the page, then everything to browse offline) | Static Web App via Cloudflare | ≈ 0.59 MiB |
| A tool's own code, on first use | Static Web App via Cloudflare | ≈ 16.3 MiB for every tool combined; no bulk download by default |
| OCR | Static Web App | ≈ 7 MB (the engine and English model) |
| Any on-device AI tool: ONNX Runtime | Static Web App | 14.9 MB, once for all of them (WebAssembly, which Azure doesn't compress) |
| Background removal (fast), image upscaler, face blur | pack host | 4.6 MB, 4.9 MB, 0.2 MB, plus the runtime |
| Speech to text (Whisper tiny) | pack host | 43.6 MB, plus the runtime and its 0.5 MB worker |
| Text to speech (Kokoro, English voices) | pack host | 97.6 MB, plus 1.7 MB of speech engine and the runtime from the Static Web App |
| Office engine (LibreOffice) | pack host | 50.3 MB, plus 0.9 MB of glue and fonts as needed |
| Background removal (best quality, optional) | pack host | 224 MB |
| Settings → _Make all tools work offline_ | Static Web App via Cloudflare (tool code and engines) and Azure Blob (required models) | ≈ 55 MB + 53 MB respectively; optional packs excluded |

Testing counts too: the 14 December alert recorded **9.62 GB** sent by the website over 24 hours, not a visitor count or a bill. Test against [`serve.mjs`](apps/web/scripts/serve.mjs), which answers like Azure, and keep live checks to what only the live site can show.

**Alerts**, in the resource group `rg-filekit`, all emailed to the subscription's Owner role (no addresses are stored):

| Name | What | Fires |
| --- | --- | --- |
| `budget-filekit-monthly` | Cost budget for the resource group: ₹850 (about $10) a month | at 50 %, 80 % and 100 % of the actual cost |
| `alert-filekit-swa-data-out` | Metric alert on the Static Web App's `BytesSent` | above 3 GB in 24 hours (a pace of 90 GB a month), checked hourly |
| `alert-filekitpacks-egress` | Metric alert on the storage account's `Egress` | above 5 GB in 24 hours, checked hourly |

The metric alerts notify through the action group `ag-filekit-owner` (an Azure role receiver: Owner).

**Seeing usage:** in the portal, the Static Web App `filekit` → _Monitoring → Metrics_ → **BytesSent**, aggregation _Sum_, the last 30 days at one day per point (the 100 GB covers every Static Web App in the subscription); the storage account `filekitpacks` → _Monitoring → Metrics_ → **Egress**; _Cost Management → Budgets_ and _Cost analysis_ for spending; _Monitor → Alerts_ for alerts that fired. From the command line:

```sh
az monitor metrics list --interval P1D --aggregation Total --start-time 2026-12-01T00:00:00Z \
  --resource $(az staticwebapp show -n filekit -g rg-filekit --query id -o tsv) --metric BytesSent
```

**Scaling up**, either or both:

1. **The Standard plan** (about $9 a month for the app): the same 100 GB, then $0.20 per GB instead of the site going offline. `az staticwebapp update -n filekit -g rg-filekit --sku Standard`; nothing to redeploy. Raise the budget and the 3 GB alert to match.
2. **Serve more from the pack host.** Every model already comes from `filekitpacks` (Blob Storage egress: free up to 100 GB a month across Azure, then about $0.12 per GB). What's left that's big is the AI runtime in `/vendor/ort-…/`: its WebAssembly could move there too, but its thread workers have to stay on the site, as a worker script can't come from another origin.

#### Model packs host

Every model is served from the Azure Blob Storage account `filekitpacks` (container `packs`, Central India, anonymous read on blobs, HTTPS only), which CI's production build sets as `PACKS_URL`: the optional packs too big for the deployment (the Kokoro text-to-speech packs, 93 MB with the English voices and 2 MB of Hindi voices, and the Office engine), and the standard ones (Whisper tiny, U²-Net, YuNet and Real-ESRGAN, 53 MB), which keeps the Static Web App's bandwidth for the site itself. The app loads them only when a tool needs them, checks every file's size and SHA-256 against `packs.json`, and the service worker caches them for offline use. The Privacy center lists the host as Tiffin's model host, and the end-to-end guard allows exactly that origin.

- **CORS** (required under `Cross-Origin-Embedder-Policy: require-corp`): `GET`, `HEAD` and `OPTIONS` from `https://tiffin.tools`, `https://www.tiffin.tools`, `https://filekit.page`, `https://www.filekit.page`, the app's `*.azurestaticapps.net` host and `http://localhost:4173`–`4177` and `:5173`, exposing `Content-Length`, `Content-Range`, `Content-Type`, `ETag` and `Accept-Ranges`. Only `tiffin.tools` serves pages now; the `filekit.page` origins stay for copies of the app installed from there, which keep running from their service worker's cache (a service worker can't follow the redirect to update itself).
- **Uploading** an optional pack: download it with `pnpm --filter web models <pack-id>` (this verifies the pinned hashes), then upload its directory under the same path it has below `static/models/`:

  ```sh
  az storage blob upload-batch --account-name filekitpacks -d packs -s apps/web/static/models \
    --pattern 'kokoro-82m-v1.0/*' --content-cache-control 'public, max-age=31536000, immutable' --no-progress
  ```

  Files are cached as immutable, so a changed model gets a new versioned directory (and new `packs.json` entries), never an overwrite. Check each file afterwards with `curl -sI -H 'Origin: https://tiffin.tools' <url>` (status, `Content-Length`, `Access-Control-Allow-Origin`).
- **Standard models** have an `onPackHost` folder in `packs.json`, `models/<name>/<hash>/`, named after their files' content (a unit test checks it, so a changed model gets a new folder rather than replacing files browsers keep for good); `prune-packs.mjs` leaves them out of the deployment. Upload and check them with

  ```sh
  node apps/web/scripts/upload-models.mjs upload   # what's missing on the host, immutable, never overwriting; uses az
  node apps/web/scripts/upload-models.mjs verify   # downloads every file like tiffin.tools would: bytes, CORS, caching
  ```

  Speech to text loads Whisper's files through `loadPackFile()` too (transformers.js's custom cache), so they're checked against their pins like every other model.
- **CI and local tests** never download from the pack host. Every test browser goes through a proxy ([`tests/pack-host.ts`](apps/web/tests/pack-host.ts), started by Playwright's global setup, also when `E2E_BASE_URL` is a server on this machine) that answers the pack host itself with the headers Azure Blob sends: from the copies in `static/models` (`pnpm --filter web models`), and the Office engine's chunks from the installed runtime. It is a proxy rather than `page.route()` because, in WebKit, Playwright's routes don't see a service worker's requests. Files without a local copy get a 404 and are listed at the end of the run. In CI, [`block-pack-host.mjs`](.github/scripts/block-pack-host.mjs) also points the host's name at the runner, so a request that gets past the proxy fails rather than using Azure egress. Optional packs' end-to-end tests run locally when the pack is present, and on the live site.
- **The Office engine** (`libreoffice/24.8-2.7.2/`, 48 MB to download, 236 MiB decoded) is chunked and brotli-encoded by its own script, which also mirrors its sources and licences next to it:

  ```sh
  node apps/web/scripts/office-pack.mjs upload   # brotli 11, Content-Encoding: br, immutable; uses the Azure CLI (az)
  node apps/web/scripts/office-pack.mjs verify   # downloads every chunk like a browser and checks size, SHA-256, CORS, caching
  ```

  Its end-to-end tests don't need the host: they serve the chunks from the installed npm package.

#### Domains (Cloudflare DNS)

The site's address is **tiffin.tools**; **filekit.page**, its first address, redirects there. Both domains use Cloudflare DNS.

**tiffin.tools** points at the app's Azure host name (shown as **URL** on the app's *Overview* page):

| Type | Name | Content | Proxy status |
| --- | --- | --- | --- |
| `CNAME` | `@` | `<app>.azurestaticapps.net` (flattened at the apex) | Proxied |
| `TXT` | `@` | the validation code from Azure (*Custom domains → Add → TXT*) | DNS only |
| `CNAME` | `www` | `<app>.azurestaticapps.net` | Proxied |

Cloudflare uses **Full (strict)** TLS to the Azure origin. Both names remain custom domains in Azure, with `tiffin.tools` set as default. HTTP and `www.tiffin.tools` redirect at the edge to the HTTPS apex (301, path and query preserved); Azure redirects its own host. Cloudflare's Tiered Cache (Smart Topology) caches `/_app/immutable/*` and `/vendor/*` using the origin's immutable headers. Keep HTML, `/service-worker.js`, `/_app/version.json` and `/_app/offline.json` fresh so releases are picked up together.

**filekit.page** never reaches Azure: Cloudflare answers it at its edge, so its records are **proxied** (orange cloud) and point at a placeholder address:

| Type | Name | Content | Proxy status |
| --- | --- | --- | --- |
| `AAAA` | `@` | `100::` (Cloudflare's documented address for hosts that only redirect) | Proxied |
| `AAAA` | `www` | `100::` | Proxied |

A redirect rule (*Rules → Redirect Rules*, a Single Redirect) sends every request for `filekit.page` or `www.filekit.page` to `https://tiffin.tools` plus its path, as a 301 with the query string preserved. CI's live check expects exactly that: `https://filekit.page/tools?ci=1` → `301 https://tiffin.tools/tools?ci=1`.

**Why the redirect is at Cloudflare:** the Free plan allows two custom domains per app, and `tiffin.tools` and `www.tiffin.tools` take both. `filekit.page` only redirects; it needs no Azure custom domain.

#### Deployment token

The workflow authenticates with the app's deployment token, stored as the Actions secret `AZURE_STATIC_WEB_APPS_API_TOKEN`; nothing else in CI has access to Azure. To rotate it (e.g. if it may have leaked):

```sh
az staticwebapp secrets reset-api-key --name filekit --resource-group rg-filekit
az staticwebapp secrets list --name filekit --resource-group rg-filekit --query properties.apiKey -o tsv \
  | gh secret set AZURE_STATIC_WEB_APPS_API_TOKEN --repo vinaycodeaxe/tiffin
```

(or in the portal: the app's *Overview* → *Manage deployment token* → *Reset token*, then update the secret under *Settings → Secrets and variables → Actions*). The old token stops working immediately, so deploys fail until the secret is updated; re-run the last CI run's **deploy** job afterwards.

### Hosts without custom headers

Some static hosts (e.g. GitHub Pages) can't send HTTP headers. There, every page still carries the hash-based `<meta>` CSP (`connect-src`, Trusted Types) from the first visit, and from the second visit on (and in the installed app) the service worker adds the rest of `security.config.js`'s headers to the pages it serves: the header CSP, frame protection, and the referrer and permissions policies. It never changes headers a host did send. Cross-origin isolation (COOP/COEP) has to come from the host, because pages and their workers must agree on it from the first request; without it, AI and OCR run single-threaded. A first visit also isn't protected against framing. `robots.txt` and `/.well-known/security.txt` only take effect at a domain root.

### Cloudflare Workers and R2 (alternative origin)

Cloudflare serves the same build with real headers from a domain root (leave `BASE_PATH` empty), plus a tiny Worker ([`apps/web/worker/index.ts`](apps/web/worker/index.ts)) that serves `/models/*` from R2, because some model files exceed the 25 MiB static-asset limit.

```sh
cd apps/web
pnpm exec wrangler r2 bucket create tiffin-models
# upload each model file under the same key as its URL path, e.g.:
pnpm exec wrangler r2 object put tiffin-models/models/u2netp.onnx --file static/models/u2netp.onnx
SITE_URL=https://your.domain pnpm build && pnpm exec wrangler deploy
```

`build/_headers` (generated from `security.config.js`) applies the security headers to static files; the Worker applies the same headers to model responses.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: see [SECURITY.md](SECURITY.md).

## Licence

[GNU AGPL-3.0-only](LICENSE). Third-party packages are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); AI model licences are in [`packs.json`](packages/tools/src/ai/packs.json).

### Licence texts and notices

The build publishes, next to the app ([`write-licenses.mjs`](apps/web/scripts/write-licenses.mjs), before every dev or build run):

- `/licenses/texts/<SPDX id>.txt`: the full text of every licence in use, from [`apps/web/licenses/texts/`](apps/web/licenses/texts) (SPDX license-list-data v3.29.0). The About page links each licence to its text.
- `/licenses/notices.txt`: every production package with its licence and the licence files and copyright notices that come with it (LICENSE, COPYING, NOTICE… anywhere in the package), then the copyleft components' sources and the AI models. Files in `apps/web/licenses/notices/<package>/` (or `packs/<id>/`) are added to a package's entry: the upstream licence of a package that ships none, and the licences of libraries compiled into its WebAssembly (e.g. Tesseract's Leptonica, libpng and libjpeg).

`pnpm licenses:check` fails when a licence used by Tiffin, a package the build ships, a copyleft declaration or a pack has no text, when a package the build ships comes without any licence file or notices folder, and on notices folders for things that no longer ship.

### Copyleft components

Components under copyleft licences (GPL, LGPL, MPL and the like) come with the right to their source code. Each one that ships is declared in [`apps/web/src/lib/copyleft.json`](apps/web/src/lib/copyleft.json) with its source pinned to the shipped version (format: [CONTRIBUTING.md](CONTRIBUTING.md#dependencies-engines-and-packs)), and the About page links them all. `pnpm build` records what it ships ([`licenses.config.js`](apps/web/licenses.config.js), `scripts/copy-vendor.mjs`), and `pnpm licenses:check` then fails when:

- a bundled or vendored npm package, or a `packs.json` pack, under a copyleft licence has no declaration, or a declaration names a package version the build doesn't ship;
- a `source` or `build` is neither an https URL pinned to a version tag or a commit nor a file in this repository;
- a shipped copyleft package is patched (`pnpm patch`) and its declaration doesn't list the patch;
- a repository file a declaration points to (a patch, our own build script) is missing, has an extension the site can't serve, or shares its name with another. The build publishes these at `/licenses/patches/`, `/licenses/source/` and `/licenses/build/` (by file name), so each is the version deployed;
- GPL code is bundled into a chunk that pages load, or shares a chunk with Tiffin's own code. GPL components run as separate programs: in a worker of their own, loaded there with `import()`, talking to the app with `postMessage`. LGPL code must also be in chunks of its own, so it can be swapped for a modified build.

Code loaded by URL (vendored into `/vendor`, or a pack) isn't bundled, so the check can't see where it runs: load GPL code like that from a worker too.
