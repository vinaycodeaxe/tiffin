# Tiffin

[Tiffin](https://tiffin.tools/) is a free, open-source collection of [file tools](https://tiffin.tools/tools) that run in your browser. Resize photos, trim audio or convert CSV to JSON without uploading your files.

The catalogue counts tasks, not individual formats, presets or shortcuts. Search for a task like “split PDF” or “PNG to WebP” to find the tool that handles it.

[Recipes](https://tiffin.tools/recipes) combine compatible file transformations. For example, [Email-ready PDF](https://tiffin.tools/recipes/email-ready-pdf) merges PDFs, compresses the result and adds page numbers. A shared recipe link contains the steps and settings, not your files.

[Application file checker](https://tiffin.tools/tools/application-file-checker) checks photo, signature and PDF requirements. Save a blank checklist on your device or share just the rules by link or QR code. [Resume readability checker](https://tiffin.tools/tools/resume-readability-checker) shows each résumé PDF page alongside its extracted text.

Tools and AI models run on your device. Your browser saves them for offline use as you work, or you can download them in advance from [Settings](https://tiffin.tools/settings).

## Temporary studios

These interactive tools work offline after first use. They are not recipe steps. They keep inputs and results off the shelf, even if you keep the shelf between visits. Files already on your shelf stay there.

- **Privacy and integrity:** inspect file types, redact text, clean tracking links, review hidden XLSX content by count, mask CSV or JSON fields, and check backups against a SHA-256 manifest. Keep manifests private: they contain names and checksums. These checks cannot guarantee safety or anonymity.
- **Files and PDFs:** rename copies, find duplicates, review folder storage, inspect PDFs, interleave duplex scans or annotate a copy. Select folders directly in the tool to keep subfolder paths. Annotations do not redact text.
- **Images and publishing:** edit photos, compare pixels, animate stills as a GIF, preview colour-vision differences, make a code snapshot or split a thread. Use Video to GIF for a video clip.
- **Data and daily work:** validate CSV, chart a table, generate fictional records, calculate statistics, prepare an expense report or split a bill.

Download or copy what you need before clearing the tool or leaving. Saving display or export preferences is optional. Remove them in the tool or clear them together in the Privacy center.

## Develop

Use Node.js 22 or later and the version of pnpm specified in [package.json](package.json). From the repository root, run:

```sh
pnpm install
pnpm --filter web models  # Download the default AI models
pnpm dev
```

Open <http://localhost:5173> or the local URL shown in the terminal.

Use `pnpm test` for unit tests. Before opening a pull request, run `pnpm verify`. It checks types, lints the code, runs unit tests, builds the app and checks licences and bundle sizes.

For UI or engine changes, also run the browser tests against the local build from `pnpm verify` or `pnpm build`:

```sh
pnpm --filter web exec playwright install chromium webkit  # Before the first run
pnpm test:e2e
```

## Project layout

- [`apps/web`](apps/web): SvelteKit interface, offline support and browser tests.
- [`packages/core`](packages/core): Tool registry, recipe format and pipeline engine.
- [`packages/tools`](packages/tools): Tool definitions, implementations and [starter recipes](packages/tools/src/recipes.ts).

## Contributing

We welcome bug reports, documentation improvements, tests and [new tools](CONTRIBUTING.md#adding-a-tool). See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

Sign off each commit with `git commit -s` to confirm it meets the terms of the [Developer Certificate of Origin](CONTRIBUTING.md#sign-off-dco).

Report security issues privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue.

## Licence

Tiffin is licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`). For dependencies and models, see the [third-party notices](THIRD_PARTY_NOTICES.md) and [AI model licences](packages/tools/src/ai/packs.json).

### Copyleft components

[`copyleft.json`](apps/web/src/lib/copyleft.json) links to the source for the exact version of each copyleft component Tiffin uses and lists any local patches. Follow the [dependency guidelines](CONTRIBUTING.md#dependencies-engines-and-packs) when adding or updating a component.
