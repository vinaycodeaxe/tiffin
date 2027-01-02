# Contributing to Tiffin

Thanks for helping! Tiffin's promise is simple: **files never leave the user's device**. Every change must keep that true.

## Ground rules

- **No third-party requests.** No analytics, remote scripts, font services or APIs. Engines stay same-origin under `/vendor`. Only the declared read-only pack host may supply model and Office downloads (`packFileUrl`); the CSP and end-to-end tests enforce this.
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

Before opening a pull request run `pnpm verify`, and for UI or engine changes also `pnpm build && pnpm test:e2e`. This uses the Azure rollback simulator by default. For Workers Static Assets build with `PACKS_URL=https://packs.tiffin.tools/` and run with the same setting and `E2E_SERVER=cloudflare` ([README → Develop](README.md#develop)). Changes to links, assets, headers or the service worker should also pass under a base path on a host without custom headers:

```sh
BASE_PATH=/tiffin pnpm build && BASE_PATH=/tiffin pnpm test:e2e
```

CI runs only the tests tagged `@base` that way on every push (the whole suite weekly), so tag a test `{ tag: '@base' }` when it guards something a base path can break: a link, an asset or worker URL, the manifest, the service worker. On every push CI runs every test in desktop Chromium and WebKit (phone-sized screens weekly). End a test's title with ` @smoke` when it's a core path of its tool category, not a slow or edge case: `E2E_WEBKIT=smoke` runs only those in WebKit, for a quick local check. Engines and other files a tool loads at run time go in `static/vendor` through [`copy-vendor.mjs`](apps/web/scripts/copy-vendor.mjs), one folder per package (renamed after its content at build time, so files that import each other stay together). Name them by package through `ctx.assetUrl('/vendor/<package>/…')`, never with a URL built by hand: `assetUrl()` adds the folder's hash (`vendorPath()`), which lets the host serve them `immutable` (see README → Azure Static Web Apps on why nothing may be revalidated).

Run browser suites locally, not against production (see [README → Develop](README.md#develop)). The fixture uses the app's real default: no bulk downloads unless requested. Chromium's offline mode still serves the browser's HTTP cache, so clear it before going offline (`offline()` in [`quality.e2e.ts`](apps/web/tests/quality.e2e.ts)) to test what the service worker saved. Accessibility tests titled "… has no detectable accessibility violations" run in Chromium on desktop and in WebKit only on phones (weekly), as axe's results barely depend on the engine.

CI splits the desktop suite across twelve Playwright shards, each with two workers on the same production build. To reproduce one locally, run `pnpm test:e2e --shard=1/12` after building. Keep tests independent: put logic that doesn't need a browser (calculations, parsers, formats) in unit tests, with one end-to-end test per tool for the user's path through it.

New file types need an entry in `contentTypes` (`apps/web/security.config.js`), or the build fails: Azure doesn't serve extensions it doesn't know. Parallel end-to-end runs on one machine need different ports: `E2E_PORT=4174 pnpm test:e2e`.

## Interface languages

Use `tr('Remove {name}', { name: file.name })` from `#lib/i18n/messages.svelte.js` where Svelte renders app-owned text, including accessible names. Where a control shows a word, begin its accessible name with that same text, as in `aria-label="{tr('Clear')}: {title}"`: people who control the page by voice say what they see, and two texts are rarely translated alike. English copy is the key, so a word with two meanings gets one translation. Name the meaning instead: “Bank branch”, not “Branch”, which is also a Git term. Keep user input, file names, output data, commands, option values and route slugs out of lookups. Translate metadata at display time, not by changing the tool or recipe object. Use `uiLabel('…')` from `@tiffin/core` to mark deferred labels outside the usual metadata fields. Mark each one, even if another screen already uses the same word. Arabic, Persian and Urdu run from right to left: `tr()` keeps inserted values, and numbers with their units such as 1080 × 1920 px, in order with invisible marks, and turns arrows (→) around. A name, a size or anything else that stands in the markup without `tr()` goes into `<bdi>`, and `ltr()` from the same file does it for what code puts together. What leaves the page mustn't have the marks: `plain()` from `#lib/i18n/languages.js` takes them out of copies, titles, and texts in files. Give `Intl` and `toLocaleString()` the language from `language.intl`: Persian, Bengali and some regions have digits of their own, and everything else on the page has 0 to 9. In the packages, `formatCount()` does it.

For dynamic errors, hints and progress that can cross worker boundaries or outlive a language change, send `phrase('Page {index} of {count}', { index, count })` from `@tiffin/core`. Only nested `phrase()` values are translated; other arguments are inserted verbatim. Keep `Error.message` for diagnostics and use `messageDetail(error)` or `messageDescription(error)` (including a tool hint) for display.

Run `pnpm --filter web messages /tmp/tiffin-en.json` to generate a flat UTF-8 English inventory. Update the matching keys in `apps/web/src/lib/i18n/locales/<locale>.json`. Preserve each `{placeholder}` exactly, reordering as needed. `pnpm check` audits the templates and compares every pack's keys, values and placeholders to the extracted inventory. A pack can leave out a tool's `seo.title` unless the tool has translated URLs (below): only search engines need it, and they read the English pages. The browser's tab then shows the tool's name. English is not a runtime pack. Run `pnpm test:e2e tests/language.e2e.ts` after a build to check switching, offline use and RTL.

`pnpm build` generates value-only language files and a shared index in `apps/web/.svelte-kit/tiffin/`. Only a non-English selection loads them. Literal `tr()` calls get their slots from the Svelte syntax tree, and tool guides from `guideCopy()`; indirect labels use exact string matching. Don't pass slot numbers yourself or edit generated files. Restart `pnpm dev` after changing a dictionary.

Only the public tasks in `apps/web/src/lib/i18n/tool-pages.ts` have separate translated URLs. Keep English at `/tools/<slug>` and review the full guide and controls before adding a translated version. An explicit language URL takes precedence for that visit, not as a saved preference. The header picker changes the interface without resetting a tool.

## Adding a tool

1. Describe it in the category's `meta.ts` in `packages/tools/src/<category>/` with `defineTool({...})` — id, params, accepted/produced MIME types, SEO copy. Choose an icon that no other tool in the category uses. New Lucide names go in `apps/web/src/lib/ui/icons.ts`; the build generates one offline SVG sprite. The `title` is the H1 and makes the address, so don't change it later. Put the words that people search for in `seo.title`, up to 60 characters and unlike any other page's. The main button of a file tool shows its title, so a step that mentions it says `Press “{tool}”`: the page fills in the translated title.
2. Implement `run(files, params, ctx)` in a `*.run.ts` file and register it where the tool runs: `packages/tools/src/runners.worker.ts`, or `runners.main.ts` for tools with `env: 'main'` (studios with a custom UI set `kind: 'studio'` and a `ui` key instead).
   If just one of a worker tool's actions needs the page, for example to render a PDF, set `mainWhen: { param, equals }` and register that action in `runners.main.ts` as well.
   To offer “Try a sample”, which every tool words the same and marks with the `play` icon, set `sample: true`, or the settings to use with it, and make the files in `apps/web/src/lib/tool-ui/samples.ts`. Samples and their results stay off the shelf and out of the local stats.
3. Add focused unit tests in `packages/tools/test/` for the behaviour you add. When you give a tool a new setting, its `default` has to do what the tool did before, because saved recipes without the setting get it. If the tool's own page should start with something else, set `start`. Raise the tool's `version`.
4. Check search terms and link the task from a relevant existing tool in `apps/web/src/routes/[[lang]]/tools/[slug]/+page.server.ts`. The catalogue and sitemap include shortcuts, but only distinct tasks count. Magic Drop uses file compatibility; only transforms can be recipe steps.
5. A new tool appears on its category's page, in the A to Z list and in `/llms.txt` by itself. Large categories show their tools in groups: add its ID to the one where people would look for it (`toolGroups` in `apps/web/src/lib/categories.ts`). Until then it comes last, under “More”, and a unit test names it. To feature it, add its ID to the category's first six in `apps/web/src/lib/categories.ts`, to Home's popular tools (`FEATURED` in `apps/web/src/lib/registry.ts`) or to one of Home's goals (`apps/web/src/lib/home/goals.server.ts`).

People can wait for minutes while a tool runs, so `run()` tells them what they want to know:

- `ctx.progress(fraction, message)` says how much of the whole job is done, as a share of the time it takes. The app works out the minutes left from it, so a fraction that jumps, or waits at 99%, misleads people. If a job can take long, say what it does and where it is, each as a phrase of its own: `phrase('{what} · {where}', { what: phrase('Listening'), where: phrase('{count} of {total}', { count: '24:10', total: '1:52:52' }) })`.
- When something has to download first, report that from 0 to 1 with `'prepare'` as the third argument, but not when it comes from the cache. The job itself then starts at 0. For a model, `loadModel()` (`packages/tools/src/lib/ort.ts`) or `loadPackFiles()` (`lib/packs.ts`) does this. Both also check each file and go on after a connection that breaks.
- `ctx.log(message)` is for what people should know about the result, such as a file that was skipped. The last four show right below it, and all of them behind “Finished in …”. What people would regret to have missed, such as a signature that the result doesn't have any more, gets `true` as the second argument. Then it always shows, however much comes after it. Never use `ctx.log` for progress.
- A signature only fits the exact file that was signed. A tool that writes a changed copy of a PDF calls `flattenSignatures(doc)` before its changes, and `ctx.log(SIGNED_COPY, true)` if that returns `true`.
- `ctx.show?.(look)` gives people something real to look at: the newest words, or a small picture (at most 576 × 400) of how the result will look. Show the first picture within seconds, as people may want to stop and change something. Only show one if the result will really look like that. The app closes the pictures.
- `ctx.keep?.(state)` is for long jobs that can go on in the middle. After a refresh, Stop or a failure, the next run finds the last state in `ctx.kept`, with the same file and settings. It's plain JSON, at most a few hundred KB, so files don't fit in. Put a version into it, and start from the beginning with any other one. The result has to be as good as in one go: `transcribe.run.ts` also keeps what the speech finder remembered, so nothing is missing or said twice where it goes on.
- When it can't be done, throw `new ToolError('What went wrong.', 'What to do about it.', { cause: error })`. The browser's or an engine's own words belong in `cause`: they show only under “What happened”.

When most people want one of a few values, such as a size limit, add `quick: { label, choices: [{ label, params }] }`. One tap on a choice sets all it needs, for example the mode and the size. The choices show above the options before and after a file is added, and in the recipe builder.

When many people search for one of those values, such as “compress pdf to 100kb”, it can get a page of its own in `apps/web/src/lib/exact-sizes.server.ts`. The page opens the tool with the size set. The tool's own page, the A to Z list, the sitemap and `/llms.txt` link it by themselves. Search engines treat pages that differ only in a number as spam, so add a size only with results you measured and advice that fits no other size. Measure again after changing a compressor.

“Copy link with settings” and the browser's AI assistant (`apps/web/src/lib/assistant.ts`) pass on a file tool's choices, switches, numbers and colours. `packages/core/src/settings.ts` picks and checks them. They never pass on text, passwords, `hidden` settings or anything of a tool with `privateWorkspace`. So make a setting `hidden` when its value comes from the file, for example a crop area. When changing a setting could expose somebody, for example by leaving the location in a video, give it a `guard` that says which way is safe: `'on'`, `'off'`, `'up'` or the choices that are. Links and assistants can then only move it that way, and a shared recipe shows when it's weaker than usual.

Keep catalogue metadata out of landing-page JavaScript. Project cards in `+page.server.ts` and use `catalogue()` on demand. The full `ToolDefinition` includes the guide for prerendering; `@tiffin/tools/catalogue` provides just the runtime `ToolMeta` for search, recipes and handoffs. Run `pnpm --filter web budget:growth` to compare first loads with ten extra placeholder tools. Only the real build generates the offline pack and checks the hosting configuration. A page loads whole modules, with all that any other part of the app uses of them. So what only later steps need goes in a module of its own, like `page-ranges.ts` and `errors.ts` in `packages/core/src/`. Modules in `@tiffin/core` only define things and do nothing when they load: its `package.json` promises that to the bundler.

For each public starter in `packages/tools/src/recipes.ts`, add its searchable page title and task groups to `apps/web/src/lib/recipes/tasks.ts`. Add the summary, practical tip and related starter IDs to `apps/web/src/routes/recipes/[id]/guides.server.ts` so only that page gets the full guide. If a run can take long, also list the settings that decide whether it was worth it, for each step under `choices`. The page then offers them with the tools' own form, and links, copies and the builder take them along. Keep all this separate from the recipe itself and out of saved settings and share codes.

Use the prerendered tool or starter path for public links, never the current address or a saved recipe. For a featured sharing card, add the text in `apps/web/src/lib/previews.server.ts` and the illustration in `apps/web/scripts/make-preview.mjs`. Run `node apps/web/scripts/make-preview.mjs` and commit the generated PNG. These images are for link previews only, not page content or offline downloads.

For a memory-only studio, set `kind: 'studio'`, `temporary: true` and accurate `accepts` and file limits. Register its lazy `ui` loader in `studios/loaders.ts`. Call the `takeFiles: () => TFile[]` prop once on mount for Home/result handoffs (`blob.type` is the original declaration, `type` may be inferred). Check direct picks, pastes and drops too. Don't use `shelf.add`, automatic drafts, URL state or recipe parameters. Release inputs, results, workers and previews on reset and unmount. The source tool's existing shelf items are not removed.

A studio's code loads after its page. Until then the page keeps its room free, so that the text below doesn't jump. After adding a studio, or making its first screen taller or shorter, build, run `pnpm --filter web heights` and commit `apps/web/src/lib/studios/heights.json`. `steady.e2e.ts` fails when a tool page moves while it loads. If what a studio shows first depends on something it has to read, such as saved notes, give that promise to its `settle` prop on mount: the placeholder stays until then.

A tool's first screen comes without its engines. Load the PDF writer, fonts and other big libraries with `import()` when somebody first needs them: with a file, the first words or a download. A button that needs one works from the start and says that it's busy. On mount, `loadAhead(load)` from `#lib/ahead.js` fetches the engine once the page is quiet, but not with Data Saver or on a slow connection. For a preview further down the page, `near()` from `#lib/near.js` says when somebody gets there. A tool that starts with a PDF gets all this from `PdfDoor.svelte`: give it a line in `studios/pdf-tools.ts` too. The page asks for a studio's files by the names that `studio-code.server.ts` finds through `studios/loaders.ts`, so keep the lines there alike. `pnpm --filter web budget` fails when a tool's own code is over 70 KB, and `steady.e2e.ts` when a phone loads more than 350 KB before the tool is used.

When a studio needs work done off the page (opening large files, exports), write it as a function in `apps/web/src/lib/engine/jobs/` and call it through `StudioWorker` from `#lib/engine/studio-worker.js`. Each studio gets a worker of its own that keeps what it opened between jobs. Name an opening job with `keep`, so that it runs again after `cancel()`, which stops the worker at once. To end just one job and keep what's open, pass `signal` to `run()` and look at `ctx.signal` in the job. Call `close()` on reset and unmount. Show progress and errors with `Task` and `TaskStatus.svelte` from `studios/data/`. When code or a file that a job needs doesn't download, they offer to try again, and the job carries on from there. If only some jobs need a library, load it in a function called `rest` too: it runs after the first job, so the whole tool works offline once it has been used. Jobs run in the tool worker, so they share its spreadsheet, PDF and ZIP code; SQLite jobs run in `sql.worker.ts`.

For a transform that should skip automatic shelf saves on direct use, set `privateWorkspace: true` instead. Keep file-specific choices out of recipe links. Running a recipe still follows the normal shelf workflow.

A large result doesn't fit in memory. A tool that writes video or sound opens its output with `openOutput()` (`packages/tools/src/lib/media.ts`), any other with `fileFor()` or `fromStream()` (`lib/result-file.ts`), before the work starts and with the size it expects. Above an eighth of the memory budget, the result then goes to a file in the browser's private storage or, where that isn't possible, to Blobs in pieces. If neither can hold it, the tool says so at once. Stored files leave 2 GB of the disk free, because with less, Chrome deletes what sites have stored. For the same reason, don't write large files with `createWritable()`: when that finds the disk full, Chrome deletes everything at once. `apps/web/src/lib/storage/work-files.ts` removes each stored file once nothing on the page uses it, so whatever shows or keeps results holds them: `$effect(() => holdFiles(files))`, from `held-files.ts` next to it. Change a Blob's type with `withType()`, or it's no longer known as a stored file.

Tasks go on after a refresh. `kept-tasks.ts` next to it puts copies of their files into a database and one description of all of them into `sessionStorage`. The browser copies each file by itself (`put(file)`), because reading it in pieces takes many times longer while tasks are at work. The service worker asks for that, so the copy is finished even if the page goes. Only in Safari the page does, as it would hold up the service worker. Private tools, samples and anything with a password never go through it. A tab and its page find each other again by a lock with the tab's name, so a duplicated tab gets nothing. When a page goes, the service worker deletes its files 45 seconds later, unless the tab is back by then. What it misses goes at the next visit, or after a day if the page crashed and may still come back. Copies leave 2 GB free as well, and make way when a result needs the room.

Until a refreshed page is there, the old one works on, and in Chrome a busy worker for two more seconds after that. With two long tasks, that held up the new page for many seconds. So work that keeps several threads busy pauses as soon as the page begins to go, and goes on by itself if the page stays after all: pass `pausing` from `packages/tools/src/lib/leaving.ts` to the worker and wait for `Pause.over()` (`lib/pause.ts`) between two steps. A single run of ONNX Runtime can take seconds. With `lib/ort-direct.ts`, `Pause.mark()` ends it in the middle, and it's made again later. Never give the page a view into an engine's memory, not even of one byte. Browsers don't count memory that threads share, so hundreds of megabytes could stay long after the engine is gone.

People can have several tasks going in one tab. `apps/web/src/lib/engine/queue.ts` decides which jobs work at the same time. Small ones start at once. Big ones take turns in the order they were started: two tasks at a time on a computer with 8 cores and 8 GB, one everywhere else. For this, a tool's definition says what it takes:

- `heavy`: it can take minutes, so its job is a big one. If a few files take only seconds, set `heavyFrom` to the size, in MB, from which it takes about 20 seconds on a good computer. With less than that, the job counts as small.
- `memory`: the MB it needs whatever the size of its files, for a model or because it works on them in pieces. `memoryFactor`: how many times the size of its files comes on top. Measure both in a browser, with a small and a large file. Pictures need memory by their pixels, so a small JPEG can take a hundred times its size. A job that needs more than all small ones may have together is a big one, too.
- `packs`: what it downloads the first time. If a choice or a file can need others, list them in `morePacks`, and its card says “from 47 MB once”.

In a studio, a job that only looks at a file or makes an example is called `inspect`, `open`, `sample` or `demo` (`params.action`). Through `runWatched()` it never waits for a long task, so people can get everything ready until then.

`run()` works beside itself and beside every other tool. So keep nothing that belongs to one run in a variable of the module, and when a run is stopped, end only what that run has started. What several runs on the page download or start goes through `share()` (`packages/tools/src/lib/shared.ts`), which ends it only when nobody wants it any more. If only one task can use something at a time, such as the Office engine, add it to `ALONE` at the top of `queue.ts`.

For downloads, create `const downloads = studioDownloads()` from `#lib/studios/downloads.js` at component initialisation, call `downloads.save(file)` only on request, and call `downloads.reset()` when discarding work. The helper also revokes download URLs on unmount.

For studios that need folder paths or a complete file set, set `folderInput: true`. Home links to fresh intake instead of sending its flattened directory list. Use `DropZone`'s `ontransfer` for raw entries and the studio's `maxFiles` prop for selection limits; keep file-processing code out of metadata imports.

When there's a useful non-sensitive preference, use `#lib/ui/ToolSettings.svelte`, for example `<ToolSettings tool="data.example" label="chart style" values={{ chart }} onrestore={(s) => (chart = s.chart ?? chart)} />`. Use a fixed tool ID and only closed display/export choices from `stores/tool-settings.ts`. Never pass file-derived settings or free text. Saving is explicit, with per-tool removal and clearing in the Privacy center.

## Look and labels

Each category has one colour per theme (`--cat-<id>` in `apps/web/src/app.css`) and one icon (`categories.ts`). Set `data-cat` on an element and use the `.symbol` class for a glyph on its tint. The colour only repeats what the glyph and the name say. `categories.test.ts` and `contrast.test.ts` check the icons and both themes.

Letters in Urdu hang into the next line. Where text can wrap, write a line height as `var(--lines, 1.3)`, so Urdu gets the room it needs.

Don't repeat what is true of every tool. `PrivacyLine.svelte` says once per page that a tool runs on the device. Cards name only exceptions: a first download of 5 MB or more, worked out from `packs.json`, or a model that only Google Chrome has (`needs: ['chrome-ai']`).

A tool's screen has one order: add a file, choose options, download. Next to Download, `Results.svelte` keeps three next steps and the optional tip. A tool's `next` names the ones that come first. They needn't take every result: `handover()` in `registry.ts` gives them what belongs together, such as a video and its subtitles. Everything else goes under **More**. `RunPanel.svelte` keeps the main button in view from the first file until the result is there, so give a screen only one.

While a tool or a recipe works, everything else makes way for `lib/run/WorkCard.svelte`: how long it still takes, what it does and what comes next. A run that ends within a second shows only in its button. Nobody loses work by accident: leaving the page moves it to the background, a refresh brings it back, closing the tab asks first (`TaskGuard.svelte`), Stop asks once there is work to lose, and `RunState` keeps the files of the last finished step, so that a failed one can be tried again. Screen readers hear only the start, each step, every quarter and the end. In browser tests, `scriptTools()` from `tests/scripted-tools.ts` stands in for the tools, so that an hour passes in a moment.

What somebody starts on a tool's or recipe's page is a task (`lib/run/task.svelte.ts`, with `ToolTask` and `RecipeTask`). It belongs to Tiffin and not to the page, so it goes on when the page goes, and a page can show it again. Keep whatever a run needs or makes in the task, never in a component, and do there what follows a run: shelf, counters, a recipe's own download. `TaskPlace.svelte` shows the task that the entry in the browser's history names (`page.state.task`), so Back and Forward lead to each one. `tasks.svelte.ts` has the list behind the button in the header, and the rules for what stays in it and what would be lost. All of this loads with the first file (`runtime.ts`), not with the page. Studios have no tasks: they end with their page.

Tasks outlast a refresh, and those that were at work go on: a recipe after its last finished step, a tool where `ctx.keep` left it, or else from its beginning. For that, `lib/run/keep.ts` describes them, has their files stored (`kept-tasks.ts`, see above), and brings them back before the page shows. So what you add to a task or a run has to be plain data, with files in it at most. If its page needs it again, add it in `saved-task.ts`, or to `LASTING` in `run.svelte.ts`. Raise `FORMAT` in `keep.ts` when such data changes its meaning: descriptions by other versions are dropped then. What may happen only once, such as counting a run, belongs to its end (`follow()`), not to where the result shows. Samples, private tools and tasks with a password are never stored, so give a password's setting `secret: true`. After a crash, tasks wait for somebody to press a button, as one of them may have been the reason. When a page goes, Safari stops all reading and loading a moment earlier, so a job's error counts only if the page is still there a while later (`lib/engine/going.ts`). On its page, a result stays over a refresh until somebody has saved it, however quick it was. Opening the same address again counts as a refresh in Chrome, so a test that wants a new task comes from another page. Test all this with a window that has a profile, as in `tests/refresh.e2e.ts`: others have little or no room for files.

In a studio, give the first step's `DropZone` the variant `hero` until a file is there, then `compact`. The file button is then the page's main button, and the tool's own action takes over once it has something to work on. The title says what to add (“Add a PDF”), the hint which types and sizes fit. Don't mention dropping or pasting: `DropZone` does where there's a mouse, and elsewhere the classes `with-mouse` and `with-touch` show the right words. Show settings, formats and downloads only when there's something to save.

A new category needs its title and blurb in `packages/tools/src/index.ts`, an icon and six popular tools in `categories.ts`, a colour in both themes, a footer link in `nav.ts`, and its page's text in `apps/web/src/routes/tools/[category=category]/guides.server.ts`.

## Dependencies, engines and packs

Licences must be compatible with AGPL-3.0, and every copyleft component that ships (GPL, LGPL, MPL…), whether an npm package, code bundled inside one, a file vendored into `/vendor` or a `packs.json` pack, needs an entry in `apps/web/src/lib/copyleft.json`:

```json
{
	"name": "eSpeak NG",
	"in": "espeak-ng@1.52.0",
	"license": "GPL-3.0-or-later",
	"source": "https://github.com/espeak-ng/espeak-ng/tree/1.52.0",
	"build": "tools/espeak/build-espeak.sh",
	"patches": ["tools/espeak/espeak-ng.patch"],
	"note": "Compiled to WebAssembly with its English and Hindi data."
}
```

- `in`: the npm package and exact version that ships it: its own package, or the one that bundles it. A component built from source in this repository (like eSpeak NG, by `tools/espeak/build-espeak.sh`) is recorded under a `name@version` by `apps/web/scripts/copy-vendor.mjs`; use that. For a pack, `"pack": "<packs.json id>"` instead.
- `source`: its source code at the shipped version, as an https URL pinned to a tag, release or commit (not a branch), or a file in this repository.
- `build` (optional, the same way): how that source became the shipped files, when that isn't part of the source: an upstream build recipe or fork, or our own build script in this repository.
- `patches` (optional): our changes to it, as repository files, e.g. `patches/archive-wasm@2.1.0.patch` from `pnpm patch`. They're required for a patched copyleft package.

The build publishes the repository files that declarations point to at `/licenses/patches/`, `/licenses/source/` or `/licenses/build/` plus the file name, and the About page links them, so each is the version that was deployed. Each needs a unique name and an extension listed in `contentTypes` (`apps/web/security.config.js`).
- `note` (optional): shown on the About page.

Every licence in use needs its full text in `apps/web/licenses/texts/<SPDX id>.txt` (take it from [SPDX license-list-data](https://github.com/spdx/license-list-data/tree/main/text)). When a package ships without a licence file, or its files contain compiled code from other projects (a C library built to WebAssembly, say) whose licences it doesn't include, add those upstream licence files, pinned to the version built in, to `apps/web/licenses/notices/<package name>/` (`packs/<id>/` for a pack), each starting with the component, its version and licence, and a `Source:` URL. They're published in `/licenses/notices.txt` with the package. For code or data taken over into our own files, add `adapted/<name>.txt` there in the same form, and an entry on the About page.

Load GPL code only inside a worker of its own, with `import()`, and talk to it through `postMessage`; keep LGPL code in chunks of its own too. `pnpm build && pnpm licenses:check` enforces all of this for bundled code ([README → Copyleft components](README.md#copyleft-components)).

## Sign-off (DCO)

By contributing you certify the [Developer Certificate of Origin](https://developercertificate.org/) and agree your contribution is licensed under AGPL-3.0-only. Sign each commit:

```sh
git commit -s -m "Add …"
```

## Style

Prettier and ESLint are authoritative (`pnpm format`, `pnpm lint`). TypeScript is strict with `noUncheckedIndexedAccess`. Comment only where the code needs explaining.
