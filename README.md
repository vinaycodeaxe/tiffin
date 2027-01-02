# Tiffin

[Tiffin](https://tiffin.tools/) is a free, open-source collection of [file tools](https://tiffin.tools/tools) that run in your browser. Resize photos, trim audio or convert CSV to JSON without uploading your files.

The catalogue has 281 tasks: 83 file transformations and 198 interactive studios. Formats, presets and shortcuts don't count as extra tools. Search for a task like “split PDF” or “PNG to WebP” to find the tool that handles it.

Use **Search** (Ctrl/⌘ K) or [All tools](https://tiffin.tools/tools) to describe a job such as “photo under 100 KB” or “clean CSV to JSON”. Each category has a page of its own, such as [PDF tools](https://tiffin.tools/tools/pdf). **Recipes** also lets you filter by task and search starter or saved recipes by name or step. Search runs locally without saving queries. When you drop files on Home, the suggested tasks use the file types and count, not the names or contents.

[Recipes](https://tiffin.tools/recipes) combine compatible file transformations. For example, [Email-ready PDF](https://tiffin.tools/recipes/email-ready-pdf) merges PDFs, compresses the result and adds page numbers. In **New recipe**, search for the first step before naming the recipe. **Add a step** searches compatible tools by default. The builder shows input and possible output types without running the tools. A shared recipe link contains the steps and settings, not your files.

While a tool or recipe works, Tiffin shows how long it still takes. You can use other tabs meanwhile: the tab's title says how far it is, and on a computer your browser can tell you when it's done. If a step of a recipe fails, you can try just that step again or save what's finished.

**Copy link with settings** in a file tool's menu makes a link that opens the tool the way you set it, such as [Compress image at 50 KB](https://tiffin.tools/tools/compress-image#mode=target&targetKB=50). The limits that online forms ask for most have pages of their own, from [Compress image to 20 KB](https://tiffin.tools/tools/compress-image-to-20kb) to [Compress PDF to 500 KB](https://tiffin.tools/tools/compress-pdf-to-500kb). Files and typed text are not in the link, and the settings after the `#` never reach the server. In a browser with an AI assistant, the assistant can find a tool and open it with settings. Tiffin gives it no access to your files.

[Application file checker](https://tiffin.tools/tools/application-file-checker) checks photo, signature and PDF requirements. Save a blank checklist on your device or share just the rules by link or QR code. [Resume readability checker](https://tiffin.tools/tools/resume-readability-checker) shows each résumé PDF page alongside its extracted text.

Tools and AI models run on your device. By default, your browser saves them as you use them. In [Settings → Offline](https://tiffin.tools/settings), browser storage shows space the site already uses, not download size. The combined download includes the remaining tool code plus required engines, fonts and AI models. Optional packs such as Office, extra voices and the English grammar checker download separately.

Use the language button in the header to choose from 23 interface languages. You can still search in English. The first non-English choice downloads a shared index and just that language from this site. Saved languages work offline. Switching changes the interface, not your files, text, recipe links or exports.

Tiffin follows your device's light or dark setting. The sun or moon button switches between the two; on phones the choice is in Settings, where **Auto** follows the device again. Tiffin starts in English and remembers your choices in this browser. **Erase everything** in the Privacy center restores the defaults.

## Temporary studios

These interactive tools work offline after first use. They are not recipe steps. They keep inputs and results off the shelf, even if you keep the shelf between visits. Files already on your shelf stay there.

- **Privacy and integrity:** inspect file types, redact text, clean tracking links, review hidden XLSX content by count, mask CSV or JSON fields, clean network recordings, read SSL certificates, and check backups against a SHA-256 manifest. Keep manifests private: they contain names and checksums. These checks cannot guarantee safety or anonymity.
- **Inside files:** see, search and change the bytes of a file of any size in the hex editor, save pictures or archives that are hidden in it, and compare two files byte by byte. Hide a text in a picture, or look for what somebody hid in one. Write YARA rules and run them on files, a folder or a ZIP. See what kind of hash something is, and whether it still keeps passwords well.
- **Networks and servers:** open network recordings (.pcap), Windows event logs (.evtx), logs of web servers and SSH, and scans by Nmap. Each starts with what's worth a look, and says what it means and what to do. They only read files you already have: they never record, scan or contact anything.
- **Before you open it:** check a link, an Android app, a document with macros, a PDF or the headers of an email for signs of fraud. Each sign comes with what it means and what to do. None of these checks can say that something is safe.
- **Websites and code:** check security headers, look for forgotten keys in a folder and its Git history, make certificates, SSH keys and password hashes, read and check JSON Web Tokens, and work out file permissions, subnets or CVSS scores.
- **Ciphers and lessons:** recognise and undo ciphers and encodings, translate Morse code as text or sound, and follow RSA step by step. See how long a password would hold, or what your browser tells every website.
- **Files and PDFs:** rename copies, find duplicates, review folder storage, inspect or present PDFs, fit pages to paper, extract embedded pictures, interleave duplex scans, annotate a copy or turn an exported WhatsApp chat into a PDF. Select folders directly in the tool to keep subfolder paths. Annotations do not redact text.
- **Building and mending documents:** repair a damaged PDF, add fillable fields, put pages on a letterhead or edit bookmarks. Compare two Word documents word by word and save a report. A repaired PDF holds only what was still in the file, and the page says what is missing.
- **Forms that become documents:** make a resume or CV, or a marriage biodata in English or Hindi. Choose a design, check each page as you type and save a PDF or an editable Word file; a biodata also saves as a picture. Nothing is kept unless you save your work as a file or turn on a draft, which you can erase in the Privacy center.
- **Printing and classroom:** make graph, ruled or music paper and handwriting guides, hide your words in a word search, spread a picture over several sheets as a poster, or fill certificates from a list. Study flashcards and print them double-sided. A deck stays in the browser only if you save it, and you can erase it in the Privacy center.
- **Images and design:** browse and edit photos, pick exact colours, compare pixels, animate stills or inspect GIF frames, plan prints, split tiles and make contact sheets, sprite atlases or text art. Try colour keys, palettes, textures, SVG optimisation, local fonts and responsive CSS.
- **Audio and video:** test a microphone, camera and speakers, inspect streams and spectrograms, trim pauses, edit sound, tune an instrument, play test tones or practise with a metronome. Add music to a video, turn photos into a slideshow or edit subtitles beside the picture. Read a script from the teleprompter. Reframe or retime a clip, or use Screen recording redactor to cover areas and mute selected times. Review the exported clip before saving.
- **Text and development:** inspect Unicode, find repeated phrases, format captions, split threads, extract lists, check English grammar or make code snapshots. Turn cURL commands into code, check version ranges, prepare query strings and change descriptions, build ignore files or preview browser features and shortcuts.
- **Spreadsheets and data files:** merge, compare or split Excel, ODS and CSV tables, open SQLite databases and Parquet files without changing them, convert contacts between vCard and tables, read saved .eml and .msg emails with remote pictures blocked, and make or check .ics calendar files. Codes keep their leading zeros and long numbers keep every digit.
- **Data and daily work:** validate and edit tables, export SQL text, chart data, generate fictional records, calculate statistics, prepare an expense report or split a bill. CTF results cards export only the ranks, team aliases and scores you review and approve.
- **Maths and time:** calculate fractions, integer properties, roots and scientific expressions. Draw names or numbers, spin a weighted wheel, time laps, add durations, plan splits or meetings across time zones, or estimate fuel and electricity costs.
- **Home and devices:** convert Indian land units by state, estimate paint or tiles, test a keyboard or screen, or make an email signature.
- **Business and finance:** compare unit prices, margins, break-even points, pay and freelance rates. Estimate campaign results, revenue, returns, savings and purchasing power, or prepare a purchase order or packing list.
- **Study and forms:** time your typing in English or Hindi, turn text into handwriting-style pages, work out CGPA or attendance, add a name and date strip to a photo, make rent receipts, write numbers in words or plan a fixed or recurring deposit. You enter the grade scale, percentage rule and interest rate.

For a practice challenge, search **Audio visualiser** in Tools and choose **Try a puzzle**. Unicode inspector and GIF frame explorer also have puzzles. Privacy mini-CTF uses fictional screenshots and tables and exports only your score.

The **Web security practice lab** is a short course for beginners: ten real mistakes in a made-up online shop, to find, understand and repair. Its pages are drawn from data and never become HTML, nothing that's typed runs, and only its database is real (SQLite on the device). Each level is in `packages/tools/src/security/lab/levels.ts`, with what solves it, and a test proves that the same trick fails after the repair. Progress stays in the tab unless you keep it, and then you can erase it in the Privacy center.

Download or copy what you need before clearing the tool or leaving. Saving display or export preferences is optional. Remove them in the tool or clear them together in the Privacy center.

## Choosing a private workspace

In **Screenshot beautifier**, choose **Private review & markup**, or choose **Private screenshot review** before adding files in Pixelate or blur areas. Add solid covers manually or approve individual suggestions from English OCR. Suggestions need the **Text recognition (OCR)** pack saved in Settings and can miss details. Check the reopened, flattened PNG before downloading it.

Direct runs of Extract ZIP, Organize pages, Split PDF, PDF to PowerPoint, Compress Office files, Watermark & page numbers, PDF to images and PDF to text skip automatic shelf saves. Recipe runs still use the shelf, and saved recipes stay in this browser.

The **Standard documents** workspace in Invoice generator saves drafts and business details locally. Choose **Hourly invoice** or **Credit note** before entering temporary work.

**Private notepad** keeps its notes in this browser until you delete them there or in the Privacy center. Clearing browsing data deletes them too, so export a backup of anything you need.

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
