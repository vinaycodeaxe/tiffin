# Tiffin

**Your files never leave your device.** Tiffin is a free, open-source toolbox for PDFs, images, audio and data that runs entirely in the browser — plus **Recipes**: chain tools into one-click workflows and share them as a link. The link carries the steps; your files never travel.

**Live:** https://tiffin.tools

- **107 tools** — merge/compress/sign/redact/OCR/crop/compare PDFs, PDF to Word, Markdown and Excel, scan to PDF, Word/Excel/PowerPoint to PDF and Office format conversions (DOC to DOCX, ODT, CSV to Excel…), CSV to PDF, compress/convert/resize/crop images, passport and exam-form photos, signature cut-outs, watermarks and collages, pixelate areas, colour palettes and favicons, on-device background removal, face blur and AI upscaling, video compression for WhatsApp/email, video & audio conversion, trimming, joining, GIFs, stills and contact sheets, burnt-in subtitles, background-noise removal, an audio converter and ringtone maker, a screen & camera recorder, speech-to-text and text-to-speech (English and Hindi), translation and summaries (Chrome's built-in AI), CSV/JSON/Excel/SQL studios, a GST invoice and quotation maker, a Markdown editor (HTML to Markdown, export to Word/PDF), a word counter, case converter and text cleaner, calculators (age, EMI, GST, percentage, SIP, units — with lakh/crore formatting), barcodes and QR codes, 2FA codes, encrypted note links, hidden-metadata removal, RAR/7z/TAR extraction and AES-256 password-protected ZIPs, encryption, checksums, regex, diff, code formatting, JSON to types, timestamps, cron, number bases, colour contrast, encoders and more.
- **Create** — paste an image into [Screenshot beautifier](https://tiffin.tools/tools/screenshot-beautifier), design a post with [Social card maker](https://tiffin.tools/tools/social-card-maker), or copy CSS from [Gradient generator](https://tiffin.tools/tools/gradient-generator). Each exports the preview canvas as a PNG, up to 4,096 px per side and 8 megapixels.
- **Print** — [PDF pages per sheet](https://tiffin.tools/tools/pdf-pages-per-sheet) fits 2, 4, 6 or 9 pages on A4 or US Letter. [PDF booklet maker](https://tiffin.tools/tools/pdf-booklet-maker) pairs the outside covers first and pads the end with blanks. Print the result landscape, one PDF page per side at actual size, duplex **flip on the short edge**, without the printer's booklet mode. Keep blank sides and fold the stack in half.
- **Recipes** — e.g. _merge → compress under 18 MB → number pages_ as one click, on one file or a hundred. Twenty-one starter recipes; build your own; share via `#r1.…` links (secrets are stripped and asked for at run time).
- **Private by construction** — every page ships `connect-src 'self'` (plus Tiffin's read-only model and Office pack host), so the browser itself blocks uploads to anywhere else. A live request ledger in the [Privacy center](apps/web/src/routes/privacy/+page.svelte) shows the proof.
- **Works offline** — installable PWA. A first visit saves every page (about 0.6 MiB including the site shell); a tool's code, engines and AI models are saved the first time it's used, or all at once from Settings. See [Offline](#offline).
- **Office files** — Word, Excel and PowerPoint to PDF, and DOC/XLS/PPT/ODF to and from DOCX/XLSX/PPTX, with LibreOffice compiled to WebAssembly and running on the device (a 48 MB download, once); Word also has a no-download lite engine. See [Office engine](#office-engine).
- **On-device AI** — ONNX Runtime (WebAssembly) runs Whisper, U²-Net, YuNet, Real-ESRGAN and Kokoro locally; models are self-hosted (the largest, optional ones on Tiffin's model host) and pinned by SHA-256. Translate and Summarize use the AI built into Chrome, which keeps text on the device too.
- **Respectful design** — no streaks or dark patterns; _Calm mode_ turns off every engagement feature. WCAG 2.2 AA checked with axe.

## How it works

```
apps/web            SvelteKit 3 (Svelte 5) static site + in-browser service worker
packages/core       Tool contracts, registry, recipe codec, pipeline engine (framework-free, unit-tested)
packages/tools      Tool metadata and runners (pdf-lib, pdf.js, jSquash, Tesseract, ONNX Runtime, SQLite, libarchive, zip.js, Prettier …)
```

- Every page is **prerendered** to static HTML. Tools run in **Web Workers** (a pool sized to the device) or on the main thread when they need the DOM; heavy jobs are memory-gated.
- The **recipe engine** streams files through map steps item-by-item and treats reduce steps (merge, zip) as barriers; failures are collected per file.
- **Security headers** live in one place, [`apps/web/security.config.js`](apps/web/security.config.js): a strict HTTP CSP for every response, plus a hash-based `<meta>` CSP with **Trusted Types** on pages. COOP/COEP enable multi-threaded WASM. The build turns them into the host's configuration (`staticwebapp.config.json` for Azure, `_headers` for Cloudflare); where a host can't send headers, the service worker adds them — see [Deploy](#deploy).
- Engines (`/vendor/*`) are copied from `node_modules` at build time, each package into a folder named after its content (`/vendor/tesseract-1a2b3c4d/`, [`vendor.config.js`](apps/web/vendor.config.js)) that hosts serve `immutable`; code names files by package (`ctx.assetUrl('/vendor/tesseract/worker.min.js')`) and every `assetUrl()` adds the hash with `vendorPath()` from [`vendor.ts`](packages/tools/src/lib/vendor.ts); models (`/models/*`) are downloaded once by `pnpm --filter web models` and verified against [`packs.json`](packages/tools/src/ai/packs.json).
- **First loads don't grow with the catalogue.** Pages get what they show from build-time data (`+page.server.ts`, inlined in the prerendered HTML). A starter recipe gets just its steps and display details; running or customising it loads the catalogue on demand with `catalogue()` from [`apps/web/src/lib/catalogue.ts`](apps/web/src/lib/catalogue.ts), as do search, Magic Drop and next-step suggestions. Studios carry their CSS in their own lazy chunks. `budget` fails if tool metadata reaches the home, catalogue or tool pages' first load; `budget:growth` builds with ten more tools and fails if those pages grow by over 1 KB.
- **Public links** — _Copy tool link_ copies the canonical page only, never inputs, settings, query parameters or fragments. Home, the catalogues, tools and starter recipes have prerendered Open Graph and large Twitter cards with a shared [1200 × 630 image](apps/web/static/tiffin-preview.png). Regenerate it locally with `node apps/web/scripts/make-preview.mjs` (Playwright Chromium); it isn't part of the offline download.
- **Nothing big ships twice.** Pages and each worker are bundled separately, so code both use would ship twice and download twice: in a session that uses both, and when Settings makes every tool work offline. Tool code is bundled only where the tool runs (the page loads [`runners.main.ts`](packages/tools/src/runners.main.ts), the tool worker [`runners.worker.ts`](packages/tools/src/runners.worker.ts)), workers name their assets as pages do so codecs and pdf.js's worker ship once, and libheif loads as one file both share. `budget` fails on identical files of 100 KB or more and on any package bundled into two bundles (recorded by [`scripts/bundle-graphs.mjs`](apps/web/scripts/bundle-graphs.mjs)) beyond the few both need (`DUPLICATES_ALLOWED`).
- **eSpeak NG** (pronunciation for text to speech, GPL-3.0-or-later) is built from its 1.52.0 release by [`tools/espeak/build-espeak.sh`](tools/espeak/build-espeak.sh) — pinned Emscripten, CMake and Python, with [`espeak-ng.patch`](tools/espeak/espeak-ng.patch) — into the committed `tools/espeak/dist/espeak-ng.mjs` (English and Hindi data). It runs only in its own worker, as a separate program that exchanges plain data with the app.
- The site works at a domain root or under a base path such as `/tiffin`: app code builds every URL with `link()` / `assetUrl()` from [`apps/web/src/lib/paths.ts`](apps/web/src/lib/paths.ts).

### Offline

The service worker ([`src/service-worker/index.ts`](apps/web/src/service-worker/index.ts)) keeps a first visit small, especially on mobile data:

- **On install** it saves every prerendered page and its `__data.json`, their JS and CSS, the default fonts and small static files. [`write-offline.mjs`](apps/web/scripts/write-offline.mjs) packs the HTML and data into one `/_app/immutable/pages-<hash>.bin`. The worker checks the version and SHA-256 from `/_app/offline.json`, then restores the original bytes and security headers at their usual URLs. Browsers without gzip decompression fetch the individual pages instead. A failed update leaves the previous worker in charge. The packed install is about 0.60 MiB to download (7.0 MiB on the device); `budget` fails above 2 MiB.
- **A tool's own code** (chunks, workers and WebAssembly codecs; about 16.3 MiB to download for every tool) is saved the first time it's used. Files loaded before the worker took over are copied from the browser's HTTP cache when available.
- **Bulk downloads are opt-in.** Settings → Offline → _Get_ saves the remaining tool code. _Make all tools work offline_ also gets required packs and asks for tool code to be kept current after updates. Separately, _Download tools in the background on Wi-Fi_ is off by default, including for old browsers where `autoOffline: true` could be saved without a choice. If enabled, it runs on later visits only on reported fast Wi-Fi or Ethernet. Data Saver blocks background downloads. See [`offline.ts`](apps/web/src/lib/offline.ts).
- Build files are named by their content and kept in one cache shared by versions (`tiffin-code`), so an update downloads only what changed, and the files a new version no longer uses are deleted when it takes over. Pages and their data are kept per version. When a file is gone because the site was updated since the page loaded, the worker fetches the update so the page can offer _Refresh_, and the tool explains what happened.

### Office engine

The Office tools (`office.*`) run LibreOffice in the browser: the [`@matbee/libreoffice-converter`](https://github.com/matbeedotcom/libreoffice-document-converter) 2.7.2 build of LibreOffice core 24.8 (commit [`d1c9e0e4`](https://github.com/LibreOffice/core/tree/d1c9e0e4e1ddeb24fe8f93e56860b3765043f8b1)), a headless WebAssembly build (no Qt GUI, no poppler) published with npm provenance, and still the newest such build. LibreOffice 24.8 itself is past its end of life (June 2025), and the engine parses untrusted files: it only ever opens them inside its own worker, which can reach no server but this site and the pack host and can't run `eval`; when a newer build appears, see _Updating_ below. Tiffin hosts every byte itself:

- **What ships where.** The JavaScript glue is in the build (`/vendor/libreoffice/`, patched by [`office-glue.mjs`](apps/web/scripts/office-glue.mjs) so embind builds no code with `new Function` and runs under the CSP without `'unsafe-eval'`). `soffice.wasm` and `soffice.data` (236 MiB) are cut into 16 MiB chunks served brotli-encoded from the [model packs host](#model-packs-host): a 48 MB download, pinned per chunk by size and SHA-256 in `packs.json` (pack `office`), resumable, cached for offline use and removable in Settings. Fonts ship in the build (`/vendor/fonts/`, OFL): Noto Sans for nine Indian scripts and metric-compatible stand-ins for Arial, Times New Roman, Courier New, Calibri and Cambria; [`fonts.ts`](packages/tools/src/lib/fonts.ts) exposes them to every PDF tool (`scriptsIn`, `splitByScript`, `loadFonts`; see [Text in the PDFs Tiffin makes](#text-in-the-pdfs-tiffin-makes)).
- **How it runs.** One module worker per page ([`engine.worker.ts`](packages/tools/src/office/engine.worker.ts)) with LibreOffice's threads, so it needs a cross-origin isolated page (COOP/COEP), threads and about 2 GB of memory. Phones, small devices and hosts without the headers get a clear reason instead; Word to PDF then uses the lite engine (docx-preview layout, drawn with the same fonts and shaping, selectable text) and Excel to PDF prints tables (CSV to PDF). LibreOfficeKit starts LibreOffice without soffice's `main()`, and the worker keeps started threads in reserve before every conversion, because a browser can't start a new worker while LibreOffice blocks the engine's thread.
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
| `pnpm build` | Static build in `apps/web/build`, including `_headers`, `.assetsignore` and (at the root) `staticwebapp.config.json` |
| `pnpm --filter web budget` | First-load JS budget per page (130 KB for the home, catalogue and tool pages, 160 KB elsewhere), no tool metadata in those pages' first loads, nothing of 100 KB or more shipped twice, Workers and Azure free-plan limits, and the 15 largest files |
| `pnpm --filter web budget:growth` | Builds twice — with ten placeholder tools and without — and fails if the home, catalogue or tool pages' first load grows by more than 1 KB (on demand; it takes two builds) |
| `pnpm licenses:check` | After `pnpm build`: fails on licences that aren't AGPL-compatible and on copyleft components that ship without a pinned source ([Copyleft components](#copyleft-components); `--notices` regenerates `THIRD_PARTY_NOTICES.md`) |
| `pnpm test:e2e` | Playwright in Chromium + WebKit against the production build (`pnpm build` first) |
| `pnpm --filter web serve --mode swa` | Serves `apps/web/build` the way Azure Static Web Apps does (port 4173) |
| `pnpm verify` | Everything above except end-to-end tests |

End-to-end tests fail on any console error, CSP/Trusted Types violation or request to another site (other than the declared model host), and cover real PDF/image/AI/archive work, recipes, sharing, offline use and accessibility (axe). Outputs are checked with independent readers written from the format specs ([`apps/web/tests/formats.ts`](apps/web/tests/formats.ts): ZIP with AES/ZipCrypto decryption, ICO, PNG, PDF text). By default they run against a server that applies the generated `staticwebapp.config.json` like Azure does (headers, redirects, content types, 404 page). The other ways to serve the build ([`apps/web/tests/hosting.ts`](apps/web/tests/hosting.ts)):

```sh
# Workers Static Assets, with local pack fixtures (run `pnpm --filter web models` first):
PACKS_URL=https://packs.tiffin.tools/ pnpm build
PACKS_URL=https://packs.tiffin.tools/ E2E_SERVER=cloudflare pnpm test:e2e
# Under a base path, on a host without custom headers (the service worker supplies them):
BASE_PATH=/tiffin pnpm build && BASE_PATH=/tiffin pnpm test:e2e
# Behind `vite preview` (production security headers, not the hosting rules):
E2E_SERVER=preview pnpm test:e2e
# Against an already running local production build:
E2E_BASE_URL=http://localhost:4173/ pnpm test:e2e
```

`E2E_PORT` picks the port (default 4173) so several runs can share a machine, `E2E_WORKERS` the number of parallel workers (default 2), `E2E_MOBILE=1` adds phone-sized Chromium and WebKit runs, and `E2E_CODECS=linux` makes the browsers report H.264 and AAC as unsupported, as on Linux without platform codecs (e.g. `E2E_CODECS=linux pnpm test:e2e media recorder`). `E2E_WEBKIT=smoke` limits desktop WebKit to the tests tagged `@smoke` (plus the files in `E2E_WEBKIT_FILES`), for a quick local run. Tests tagged `@base` guard what a base path can break (links, asset and worker URLs, the manifest, the service worker); CI runs them under `/tiffin` on every push: `BASE_PATH=/tiffin pnpm test:e2e --project=chromium --grep @base`.

`warm-cache.e2e.ts` runs each worker-based tool, reloads the page so the browser revalidates its cache, checks that it's still cross-origin isolated, and runs the tool again; it skips without `E2E_BASE_URL`, so point it at a production build served by `scripts/serve.mjs --mode swa`, which answers revalidations as Azure does. For layout, `node apps/web/scripts/visual-qa.mjs --out qa-report` defaults to `http://localhost:4173/`, opens every page in the sitemap at 390 × 844 and 1440 × 900 in Chromium and WebKit, saves screenshots and reports layout and console issues.

**Keep suites local.** A full live run can consume gigabytes. Playwright (`E2E_BASE_URL`) and visual QA (`--base`) refuse `tiffin.tools`, `filekit.page`, their subdomains, `*.workers.dev`, `*.r2.dev` and Azure Static Web Apps hosts before making a request. Only for a narrowly scoped, intentional live check, set `ALLOW_LIVE_QA=1` for that command. CI's small post-deployment checks are separate.

## Deploy

The build (`apps/web/build`) is plain static files. These settings shape it; they're read from the environment at build time by [`apps/web/site.config.js`](apps/web/site.config.js):

| Variable | Default | Purpose |
| --- | --- | --- |
| `BASE_PATH` | _(empty)_ | Path the site is served under, e.g. `/tiffin` (production: the domain root) |
| `SITE_URL` | `https://tiffin.tools` + `BASE_PATH` | Public URL including the base path: canonical links, tool sharing, social cards, sitemap, `robots.txt`, `security.txt` |
| `SOURCE_URL` | _(empty)_ | Public source repository; production: `https://github.com/vinaycodeaxe/tiffin`. The app then links it (footer, About, Privacy center), calls itself open source and ships `/.well-known/security.txt`, whose contacts are the repository's security advisories and `SECURITY.md`. Empty, it does none of that |
| `BUY_ME_A_COFFEE_URL` | _(empty)_ | To enable optional support, set this **Actions repository variable** to your public `https://buymeacoffee.com/<creator>` profile and rebuild. Use the profile itself, not a checkout, query or fragment. Leave it empty to hide all links. The footer, home header beside Settings and successful results open it in a new tab without a referrer. Calm mode keeps only the footer link. Nothing is loaded from Buy Me a Coffee before a click. |
| `PACKS_URL` | _(empty)_ | Standard models (`onPackHost`), optional models and Office. Production: `https://packs.tiffin.tools/`. Only the configured origin joins `connect-src` in both policies. External packs are [pruned from the build](apps/web/scripts/prune-packs.mjs); unset, they use the site's own `/models/`. See [Model packs host](#model-packs-host). |

### Workers Static Assets

The Cloudflare release targets **https://tiffin.tools** on Workers Static Assets (Free) with the Azure origin kept for rollback. [`wrangler.jsonc`](apps/web/wrangler.jsonc) declares only static assets: no Worker script, R2 binding, custom domains or routes. Pages, service worker, OCR (including English data), ONNX Runtime, codecs, fonts and all worker scripts are same-origin. Only [model and Office downloads](#model-packs-host) go to R2. `.assetsignore` excludes local models and Azure's config.

Cloudflare serves `/tools` from `tools.html`, redirects `/tools/` and `/tools.html` to `/tools` with the query intact, and returns `404.html` with status 404 for missing files. Generated `_headers` applies the CSP and isolation headers to documents **and** workers. `public, no-cache, no-transform` keeps releases fresh and prevents HTML injection. The two hashed trees (`/_app/immutable/*` and `/vendor/*`) explicitly remove that rule before setting one year of immutable caching: Cloudflare would otherwise **combine** the conflicting values. Keep Web Analytics and script injection disabled. Static Assets supplies ETags but no release date, so the deploy script stamps `Last-Modified` on `/_app/version.json` immediately before upload. Only browsers opted in on `/#show-updated` display it, and only for the matching version (`/#hide-updated` turns it off).

From the repository root, with `BASE_PATH` unset, an authenticated maintainer can prepare the same release as CI:

```sh
export SITE_URL=https://tiffin.tools SOURCE_URL=https://github.com/vinaycodeaxe/tiffin
export PACKS_URL=https://packs.tiffin.tools/
BUY_ME_A_COFFEE_URL="$(gh variable get BUY_ME_A_COFFEE_URL -R vinaycodeaxe/tiffin)" && export BUY_ME_A_COFFEE_URL
pnpm build && pnpm --filter web budget
pnpm --filter web exec wrangler deploy --dry-run --no-autoconfig
# Local preview only:
pnpm --filter web exec wrangler dev --local --port 8787
```

**Release and rollback.** `pnpm --filter web run deploy:cloudflare` publishes the checked build to `tiffin` without managing zone routes. Before the first cutover, check the returned `workers.dev` URL (version, HTML headers and a tool page); it is **not** a separate staging environment once the apex route is attached. Attach only `tiffin.tools/*` outside CI, over the existing proxied Azure records ([Domains](#domains-cloudflare-dns)). Never use a wildcard subdomain route that would capture `packs.tiffin.tools`. To roll back, pause deploys and remove that route: the last Azure release and its original Blob URLs still work without a rebuild or DNS change. Leave both pack origins accessible to older installations.

### Continuous delivery

Use the **Actions repository variable** `DEPLOY_PROVIDER` to enable one target **after** routing is ready. No secret by itself activates deployment. An unknown provider or missing credentials for the chosen provider fails the release; there is no automatic fallback upload.

| `DEPLOY_PROVIDER` | Build and local browser tests | Deploy on a passing main run |
| --- | --- | --- |
| unset | Cloudflare + `https://packs.tiffin.tools/` | Neither host |
| `cloudflare` | Local Wrangler + `https://packs.tiffin.tools/` | Static assets only. `CLOUDFLARE_ACCOUNT_ID` (variable or secret) and `CLOUDFLARE_API_TOKEN` (secret, Workers Scripts Edit for this account). No DNS, route or R2 write access. |
| `azure` | Azure simulator + `https://filekitpacks.blob.core.windows.net/packs/` | Explicitly replace the rollback build using `AZURE_STATIC_WEB_APPS_API_TOKEN` (secret). |

**Optional IndexNow verification (Cloudflare only).** `INDEXNOW_PUBLIC_KEY` is a dedicated **public** identifier of exactly 32 lowercase hexadecimal characters. Store it as an Actions repository secret only to mask it in logs. **Never use a real credential or reuse any other key.** Immediately before upload, CI writes the identifier with no newline to `/<identifier>.txt`. Leave it unset to omit the file. It is not in the app or offline cache; CI doesn't submit URLs.

On every push to `main` that changes more than Markdown (files in `apps/web/static` count, as they ship), [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs one job in the [Playwright container image](https://playwright.dev/docs/ci#via-containers), which comes with the browsers (keep its tag at the `@playwright/test` version; the setup step warns when they differ):

1. **Checks** — type checks, lint, unit tests and licences.
2. **Base path** — the site built under `/tiffin`, served without custom headers, and the end-to-end tests tagged `@base` (Chromium): links, asset and worker URLs, the manifest, offline use and the service worker's header fallback.
3. **Production** — the build for https://tiffin.tools, the budget, and the whole end-to-end suite (Chromium + WebKit) on the selected local server.
4. **Deploy** — only if enabled and everything passed: upload the tested build and check the live version, cross-origin isolation, unmodified HTML and 301 redirects (path and query kept). *Actions → CI → Run workflow* on `main` does the same. PRs and weekly checks never deploy.
5. **Report** — if a step failed, opens a _main is red: <sha>_ issue (or comments on the open one); the next run that passes closes it.

Every push runs the whole end-to-end suite in desktop Chromium and WebKit, about 21 minutes in CI (the step stops at 40). Accessibility checks run in Chromium only, as axe's results barely depend on the engine; phone-sized WebKit runs them weekly.

What pushes skip runs weekly in [`.github/workflows/weekly.yml`](.github/workflows/weekly.yml) (Mondays, or *Actions → Weekly checks → Run workflow*): the whole suite under `/tiffin` without host headers (desktop Chromium + WebKit), and the production build on phones (`E2E_MOBILE=1`). Failures open a _Weekly checks failed: <sha>_ issue, which the next passing run closes.

A test that fails gets one retry in CI: if it then passes, it's listed as flaky in the job summary and doesn't block the deploy; if it fails again, the job fails.

**Actions minutes.** The repository is public, so runs on GitHub's standard runners cost nothing, and every push runs all of WebKit again. While it was private, minutes were limited (2,000 a month on the Free plan) and each job was billed rounded up to whole minutes, so pushes ran only WebKit's `@smoke` tests. What else that shaped stays, as it keeps a push quick: a single job, phones and the base-path suite weekly, accessibility checks in desktop Chromium only, and no run for Markdown-only pushes. A push takes about 27 minutes with the deploy, most of it the end-to-end suite (320 tests in mid-December 2026).

### Azure Static Web Apps (rollback)

The `filekit` Static Web App (`rg-filekit`, Free) stays intact during the switch. `pnpm build` still writes `build/staticwebapp.config.json` ([`scripts/write-swa-config.mjs`](apps/web/scripts/write-swa-config.mjs)) from `security.config.js`:

- **Headers** on every response: the CSP (combined with each page's hash-based `<meta>` CSP, so both apply), COOP/COEP (cross-origin isolated from the first visit), `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy`. Azure's default `Cache-Control: public, no-cache, no-transform` requires revalidation and [prevents Cloudflare from injecting an analytics beacon](https://developers.cloudflare.com/web-analytics/get-started/#sites-proxied-through-cloudflare) into HTML. `/_app/immutable/*` and `/vendor/*` override it with one-year immutable caching and remain compressible.
- **A rewrite for every prerendered page** (`/tools` → `tools.html`), `trailingSlash: never` (Azure also serves `/tools/` and redirects `/tools.html` to `/tools`), and the app's `404.html` with status 404 for anything else.
- **A content type for every file extension in the build.** Static Web Apps refuses extensions it doesn't know, so the build fails on an extension missing from `contentTypes` and on files without one, and the config must stay under Azure's 20 KB limit.

Azure uses one ETag per deployment and returns bare `304`s without COEP or CSP. WebKit can then refuse a worker script. Keep named assets immutable, and fetch missing pages and worker scripts with `cache: 'no-store'` in the service worker. [`serve.mjs`](apps/web/scripts/serve.mjs) reproduces this for returning-visitor tests.

#### Azure Free plan limits

| Limit | Free plan | Guard |
| --- | --- | --- |
| Size of one environment | 250 MB | `budget` fails above 230 MiB (the build is ≈ 81 MiB) |
| Files | 15,000 | `budget` fails above 14,000 (the build has ≈ 950) |
| Custom domains | 2 | `tiffin.tools` and `www.tiffin.tools`; `filekit.page` redirects from Cloudflare instead ([Domains](#domains-cloudflare-dns)) |
| Bandwidth | 100 GB a month per subscription, no overage on Free | `alert-filekit-swa-data-out` (see below) |
| `staticwebapp.config.json` | 20 KB | `write-swa-config.mjs` |

### Hosting costs

[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) storage and static requests are free. The Free plan allows [20,000 files up to 25 MiB each](https://developers.cloudflare.com/workers/platform/limits/#static-assets). `budget` checks the individual limit and retains the stricter Azure size and count budgets for rollback. No per-request Worker runs, including for a 404.

[R2 Standard](https://developers.cloudflare.com/r2/pricing/) has no egress charge. Its monthly free allowance is **account-wide**: 10 GB-month, 1 million Class A operations (including writes) and 10 million Class B (including reads). Usage above this is billable. Use the custom domain's cache, not `r2.dev`, to avoid origin reads on hits. Keep the same-origin runtimes and OCR data on Static Assets rather than paying for R2 operations. Azure storage and any traffic from old installs or a rollback still count there; Azure Free stops serving at 100 GB/month across the subscription.

Approximate browser downloads in December 2026, estimated from a local build with Brotli quality 4 for text. Actual compression varies by host.

| What | From | Download |
| --- | --- | --- |
| A first visit (the page, then everything to browse offline) | Static Assets | ≈ 0.60 MiB |
| A tool's own code, on first use | Static Assets | ≈ 16.3 MiB for every tool combined; no bulk download by default |
| OCR | Static Assets | ≈ 7 MB (the engine and English model) |
| Any on-device AI tool: ONNX Runtime | Static Assets | 14.9 MB uncompressed, once for all of them |
| Background removal (fast), image upscaler, face blur | pack host | 4.6 MB, 4.9 MB, 0.2 MB, plus the runtime |
| Speech to text (Whisper tiny) | pack host | 43.6 MB, plus the runtime and its 0.5 MB worker |
| Text to speech (Kokoro, English voices) | pack host | 97.6 MB, plus 1.7 MB of speech engine and the runtime from Static Assets |
| Office engine (LibreOffice) | pack host | 50.3 MB, plus 0.9 MB of glue and fonts as needed |
| Settings → _Make all tools work offline_ | Static Assets (tool code and engines) and R2 (required models) | ≈ 55 MB + 53 MB respectively; optional packs excluded |

**Azure rollback alerts**, in the resource group `rg-filekit`, all emailed to the subscription's Owner role (no addresses are stored):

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

### Model packs host

`https://packs.tiffin.tools/` is a [public custom domain](https://developers.cloudflare.com/r2/buckets/public-buckets/) on the **`tiffin-packs` R2 Standard** bucket, not a Worker. Keys are relative to the old Azure `packs` container: **no `packs/` prefix**. Keep `https://filekitpacks.blob.core.windows.net/packs/` and its CORS rules available for the Azure release and previously installed apps. On activation the service worker moves cached entries between those two URL bases without a network request, retaining checked Office chunks. It never adds the other origin to CSP.

- Standard models use `onPackHost` in `packs.json`: `models/<name>/<hash>/` plus the file's path within the model. Optional packs drop the local `/models/` prefix, e.g. `kokoro-82m-v1.0/…` and `libreoffice/24.8-2.7.2/…`. Never replace an immutable object: change the hash or versioned directory and pins together. The Office chunks are stored compressed (`Content-Encoding: br`, `Content-Type: application/octet-stream`); SHA-256 and size apply to **decoded** bytes. Its source and licence files are plain text.
- Allow anonymous **GET and HEAD** in [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/) for `https://tiffin.tools` (add the exact staging origin only if testing downloads there). Expose `Content-Length`, `Content-Range`, `Content-Type`, `ETag` and `Accept-Ranges`. Keep `COEP: require-corp` on the site. Check a response with `curl -sSI -H 'Origin: https://tiffin.tools' <url>`; without `Origin` there need not be a CORS header.
- Cache **all** file types on `packs.tiffin.tools` only, including `.onnx`, `.json` and numbered chunks. Respect the objects' `public, max-age=31536000, immutable` policy. Check CORS on a cache hit as well as a miss; purge affected objects after CORS changes. Do not enable `r2.dev` for production.

**Manual publishing only.** Use a current AWS CLI v2 (`s3api put-object --if-none-match`) with `CLOUDFLARE_ACCOUNT_ID` and bucket-scoped R2 S3 credentials in `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. These are **not** the Workers token and are not needed in Actions. [`r2.mjs`](apps/web/scripts/r2.mjs) skips existing keys and uses conditional creates to prevent overwrites, including concurrent uploads.

```sh
pnpm --filter web models
node apps/web/scripts/upload-models.mjs check      # local files only
node apps/web/scripts/upload-models.mjs upload     # standard models
pnpm --filter web models tts-kokoro tts-kokoro-hindi
node apps/web/scripts/upload-models.mjs upload tts-kokoro tts-kokoro-hindi
node apps/web/scripts/office-pack.mjs upload       # pinned Brotli chunks, sources and licences
```

`upload-models.mjs verify [url] [pack-id ...]` and `office-pack.mjs verify [url]` download the selected files and check bytes, CORS and caching. Use only for intentional pack releases, not routine site checks.

**CI and local tests** never download from the pack host. Playwright's [proxy](apps/web/tests/pack-host.ts) answers from `static/models` or the installed Office runtime, including service-worker requests invisible to `page.route()` in WebKit. Missing fixtures get a 404. [CI also blocks both pack host names](.github/scripts/block-pack-host.mjs) on the runner.

### Domains (Cloudflare DNS)

The site's address is **tiffin.tools**; **filekit.page**, its first address, redirects there. Both domains use Cloudflare DNS.

**tiffin.tools** keeps these proxied records for rollback. The separately managed `tiffin.tools/*` Worker route takes precedence while active:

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

### Hosts without custom headers

Some static hosts (e.g. GitHub Pages) can't send HTTP headers. There, every page still carries the hash-based `<meta>` CSP (`connect-src`, Trusted Types) from the first visit, and from the second visit on (and in the installed app) the service worker adds the rest of `security.config.js`'s headers to the pages it serves: the header CSP, frame protection, and the referrer and permissions policies. It never changes headers a host did send. Cross-origin isolation (COOP/COEP) has to come from the host, because pages and their workers must agree on it from the first request; without it, AI and OCR run single-threaded. A first visit also isn't protected against framing. `robots.txt` and `/.well-known/security.txt` only take effect at a domain root.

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
