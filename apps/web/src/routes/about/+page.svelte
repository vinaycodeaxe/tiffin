<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import copyleft from '#lib/copyleft.json';
	import { licenceParts } from '#lib/licence-ids.js';
	import { link, packsOrigin } from '#lib/paths.js';
	import { pageTitle, publicUrl, SITE } from '#lib/site.js';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const TOOL_COUNT = $derived(data.toolCount);

	/** Copyleft components that ship, with their pinned sources (README → Licences). */
	interface Copyleft {
		name: string;
		in?: string;
		pack?: string;
		license: string;
		source: string;
		build?: string;
		patches?: string[];
		note?: string;
	}
	const COPYLEFT: Copyleft[] = copyleft;

	/** "espeak-ng 1.52.0" for a GitHub URL pinned to a tag or commit, else the URL without https://. */
	function label(url: string): string {
		const u = new URL(url);
		const [, , repo, kind, ref] = u.pathname.split('/');
		if (u.host !== 'github.com' || !repo || !ref || !['tree', 'blob', 'commit'].includes(kind!))
			return u.host + u.pathname;
		return `${repo} ${/^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref}`;
	}

	/** A pinned URL, or a file in Tiffin's repository, which the build publishes under /licenses/ as deployed. */
	function sourceLink(value: string, kind: 'source' | 'build') {
		if (/^[a-z][a-z\d+.-]*:/i.test(value))
			return { href: value, text: label(value), rel: 'noopener noreferrer' };
		const name = value.split('/').pop()!;
		return { href: link(`/licenses/${kind}/${name}`), text: name, rel: undefined };
	}

	// "Open source" only while the source is published (SOURCE_URL).
	const description = `Tiffin is a free${SITE.source ? ', open-source' : ''} toolbox that runs entirely in your browser. Credits and licences for the open-source engines it's built on.`;

	const CREDITS = [
		{ name: 'pdf.js', by: 'Mozilla', license: 'Apache-2.0', use: 'Rendering and reading PDFs' },
		{
			name: 'pdf-lib (Cantoo fork)',
			by: 'Andrew Dillon & Cantoo',
			license: 'MIT',
			use: 'Editing, merging and encrypting PDFs'
		},
		{
			name: 'HarfBuzz (harfbuzzjs)',
			by: 'HarfBuzz contributors',
			license: 'Old MIT & MIT',
			use: 'Shaping India’s scripts in the PDFs Tiffin makes'
		},
		{
			name: 'Noto Sans for India’s scripts',
			by: 'The Noto Project Authors',
			license: 'OFL-1.1',
			use: 'Hindi, Bengali, Tamil and other scripts in PDFs'
		},
		{
			name: 'Arimo, Tinos, Cousine, Carlito & Caladea',
			by: 'Their project authors',
			license: 'OFL-1.1',
			use: 'Office-compatible fonts for PDFs'
		},
		{
			name: 'docx-preview',
			by: 'Volodymyr Baydalka',
			license: 'Apache-2.0',
			use: 'Word to PDF without the Office engine'
		},
		{ name: 'Tesseract.js', by: 'Naptha', license: 'Apache-2.0', use: 'Text recognition (OCR)' },
		{
			name: 'ONNX Runtime Web',
			by: 'Microsoft',
			license: 'MIT',
			use: 'Running AI models in the browser'
		},
		{ name: 'Whisper', by: 'OpenAI', license: 'MIT', use: 'Speech recognition model' },
		{ name: 'Silero VAD', by: 'Silero Team', license: 'MIT', use: 'Finding speech in recordings' },
		{
			name: 'U²-Net',
			by: 'Xuebin Qin et al.',
			license: 'Apache-2.0',
			use: 'Background removal model'
		},
		{ name: 'YuNet', by: 'OpenCV Zoo', license: 'MIT', use: 'Face detection model' },
		{
			name: 'Real-ESRGAN (general x4v3)',
			by: 'Xintao Wang et al.',
			license: 'BSD-3-Clause',
			use: 'Image upscaling model'
		},
		{
			name: 'Kokoro-82M, kokoro.js & misaki',
			by: 'hexgrad',
			license: 'Apache-2.0',
			use: 'Text-to-speech model, and preparing English and Hindi text for it'
		},
		{
			name: 'eSpeak NG',
			by: 'eSpeak NG contributors',
			license: 'GPL-3.0-or-later',
			use: 'Pronunciation for text to speech'
		},
		{
			name: 'jSquash',
			by: 'Jamie Sinclair (Squoosh codecs, Google)',
			license: 'Apache-2.0',
			use: 'JPEG, PNG, WebP and AVIF encoders'
		},
		{
			name: 'VTracer',
			by: 'Vision Cortex',
			license: 'MIT / Apache-2.0',
			use: 'Tracing pictures into SVG shapes'
		},
		{
			name: 'libheif-js',
			by: 'Strukturag & Catdad',
			license: 'LGPL-3.0',
			use: 'Opening iPhone HEIC photos'
		},
		{ name: 'SQLite WASM', by: 'SQLite project', license: 'Public domain', use: 'SQL on files' },
		{ name: 'SheetJS CE', by: 'SheetJS', license: 'Apache-2.0', use: 'Excel files' },
		{ name: 'Papa Parse', by: 'Matt Holt', license: 'MIT', use: 'CSV parsing' },
		{ name: 'fflate', by: '101arrowz', license: 'MIT', use: 'ZIP files' },
		{
			name: 'zip.js',
			by: 'Gildas Lormeau',
			license: 'BSD-3-Clause',
			use: 'Password-protected ZIP files'
		},
		{
			name: 'libarchive (archive-wasm)',
			by: 'libarchive contributors & Vítor Vasconcellos',
			license: 'BSD-2-Clause / GPL-3.0-or-later',
			use: 'Opening RAR, 7z and TAR archives'
		},
		{
			name: 'age-encryption',
			by: 'Filippo Valsorda',
			license: 'BSD-3-Clause',
			use: 'File encryption'
		},
		{
			name: 'hash-wasm',
			by: 'Dani Biró',
			license: 'MIT',
			use: 'Checksums and passphrase hashing (Argon2)'
		},
		{
			name: 'ZXing-C++ (zxing-wasm)',
			by: 'ZXing authors & Ze-Zheng Wu',
			license: 'Apache-2.0 / MIT',
			use: 'Barcode scanning'
		},
		{ name: 'node-qrcode', by: 'Ryan Day', license: 'MIT', use: 'QR code generation' },
		{ name: 'jsdiff', by: 'Kevin Decker', license: 'BSD-3-Clause', use: 'Diff checker' },
		{ name: 'Prettier', by: 'Prettier contributors', license: 'MIT', use: 'Code formatter' },
		{
			name: 'SQL Formatter',
			by: 'sql-formatter contributors',
			license: 'MIT',
			use: 'Formatting SQL'
		},
		{
			name: 'Terser',
			by: 'Mihai Bazon & Terser contributors',
			license: 'BSD-2-Clause',
			use: 'Minifying JavaScript'
		},
		{
			name: 'CSSO',
			by: 'Roman Dvornov & Sergey Kryzhanovsky',
			license: 'MIT',
			use: 'Minifying CSS'
		},
		{
			name: 'zxcvbn-ts',
			by: 'zxcvbn-ts contributors (Dropbox zxcvbn)',
			license: 'MIT',
			use: 'Password strength'
		},
		{
			name: 'Wikidata',
			by: 'Wikidata contributors',
			license: 'CC0-1.0',
			use: 'Password strength'
		},
		{
			name: 'EFF Large Wordlist',
			by: 'Electronic Frontier Foundation',
			license: 'CC-BY-3.0-US',
			use: 'Passphrases'
		},
		{
			name: 'tldts & Public Suffix List',
			by: 'Thomas Parisot, Rémi Berson & Mozilla',
			license: 'MIT / MPL-2.0',
			use: 'Phishing link checker'
		},
		{
			name: 'Unicode confusables',
			by: 'Unicode, Inc.',
			license: 'Unicode-3.0',
			use: 'Phishing link checker'
		},
		{
			name: 'CVSS v4.0 calculator',
			by: 'FIRST.Org, Inc., Red Hat & contributors',
			license: 'BSD-2-Clause',
			use: 'CVSS calculator'
		},
		{ name: 'Geist & Geist Mono', by: 'Vercel', license: 'OFL-1.1', use: 'Interface type' },
		{
			name: 'Atkinson Hyperlegible Next',
			by: 'Braille Institute',
			license: 'OFL-1.1',
			use: 'Readable font option'
		},
		{
			name: 'Kalam & Caveat',
			by: 'Indian Type Foundry & the Caveat Project Authors',
			license: 'OFL-1.1',
			use: 'Handwriting styles'
		},
		{ name: 'Lucide', by: 'Lucide contributors', license: 'ISC', use: 'Icons' },
		{ name: 'Svelte & SvelteKit', by: 'Svelte contributors', license: 'MIT', use: 'App framework' }
	];
</script>

{#snippet licence(text: string)}
	{#each licenceParts(text, data.licenceTexts) as part, i (i)}
		{#if part.id}<a href={link(`/licenses/texts/${part.id}.txt`)}>
				{part.text}
			</a>{:else}{part.text}{/if}
	{/each}
{/snippet}

<svelte:head>
	<title>{pageTitle(tr('About & licences'))}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={publicUrl('/about')} />
</svelte:head>

<div class="container page">
	<header class="head">
		<TiffinBot mood="happy" size={96} />
		<div>
			<h1>{tr('About Tiffin')}</h1>
			<p class="muted lede">
				{tr(
					"A tiffin is a stacked lunchbox: separate tins that travel together. Tiffin brings {TOOL_COUNT} small tools to your device instead of sending your files to someone else's server. You can stack compatible tools into recipes.",
					{ TOOL_COUNT }
				)}
			</p>
		</div>
	</header>

	<section class="card block">
		<h2>{tr('Principles')}</h2>
		<ul>
			<li>
				<strong>{tr('Private by construction.')}</strong>
				{tr('No uploads, no accounts, no tracking — enforced by the browser, not just promised.')}
			</li>
			<li>
				<strong>{tr('Works offline.')}</strong>
				{tr(
					'Tools are saved as you use them. You can also download code and packs in Settings → Offline.'
				)}
			</li>
			<li>
				<strong>{tr('Respectful design.')}</strong>
				{tr(
					'No streaks, nagging or dark patterns. Calm mode switches off every engagement feature.'
				)}
			</li>
			<!-- Only while the source is published (SOURCE_URL). -->
			{#if SITE.source}
				<li>
					<strong>{tr('Open source.')}</strong>
					{tr('Licensed under the')}
					<a href={link('/licenses/texts/AGPL-3.0-only.txt')}>GNU AGPL-3.0</a>.
					<a href={SITE.source} rel="noopener noreferrer">{tr('Read the code')}</a>.
				</li>
			{/if}
		</ul>
	</section>

	<section class="card block" aria-labelledby="credits-h">
		<h2 id="credits-h">{tr('Built on open source')}</h2>
		<p class="muted">{tr('Tiffin stands on the work of these projects. Thank you.')}</p>
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th scope="col">{tr('Project')}</th><th scope="col">{tr('By')}</th><th scope="col">
							{tr('Licence')}
						</th><th scope="col">
							{tr('Used for')}
						</th>
					</tr>
				</thead>
				<tbody>
					{#each CREDITS as c (c.name)}
						<tr>
							<th scope="row">{c.name}</th><td>{c.by}</td><td class="mono">
								{@render licence(c.license)}
							</td><td class="muted">
								{tr(c.use)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="muted small">
			{tr('Each licence links to its full text, and the')}
			<a href={link('/licenses/notices.txt')}>{tr('third-party notices')}</a>
			{tr('reproduce the licence files and copyright notices of everything Tiffin includes.')}
		</p>
		<p class="muted small">
			{tr(
				'Model files are downloaded from {value}, never from third parties at runtime. Each is pinned by SHA-256 hash. Translate and Summarize use the model built into Google Chrome, which Chrome downloads and manages itself.',
				{
					value: packsOrigin
						? tr("Tiffin's own model host, {value}", { value: new URL(packsOrigin).host })
						: tr("Tiffin's own server")
				}
			)}
		</p>
	</section>

	<section class="card block" aria-labelledby="sources-h">
		<h2 id="sources-h">{tr('Source code of copyleft components')}</h2>
		<p class="muted">
			{tr(
				'These components are under copyleft licences, which give you the right to their source code. Here it is, at the versions Tiffin ships{value}.',
				{
					value: COPYLEFT.some((c) => c.patches?.length)
						? tr(', with the changes Tiffin made to them')
						: ''
				}
			)}
		</p>
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th scope="col">{tr('Component')}</th><th scope="col">{tr('Licence')}</th><th
							scope="col"
						>
							{tr('Source code')}
						</th>
					</tr>
				</thead>
				<tbody>
					{#each COPYLEFT as c (`${c.name} ${c.in ?? c.pack}`)}
						{@const source = sourceLink(c.source, 'source')}
						{@const build = c.build && sourceLink(c.build, 'build')}
						<tr>
							<th scope="row">
								{c.name}
								<span class="muted small">
									{tr('in {value}', { value: c.in ?? tr('the {pack} pack', { pack: c.pack }) })}
								</span>
							</th>
							<td class="mono">{@render licence(c.license)}</td>
							<td>
								<a href={source.href} rel={source.rel}>{source.text}</a>
								{#if build}
									{tr('· built with')} <a href={build.href} rel={build.rel}>{build.text}</a>
								{/if}
								{#each c.patches ?? [] as patch (patch)}
									· <a href={link(`/licenses/patches/${patch.split('/').pop()}`)}>
										{tr("Tiffin's changes")}
									</a>
								{/each}
								{#if c.note}<br /><span class="muted small">{tr(c.note)}</span>{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
</div>

<style>
	.page {
		padding-top: var(--s-6);
		display: flex;
		flex-direction: column;
		gap: var(--s-5);
		max-width: 960px;
	}
	.head {
		display: flex;
		gap: var(--s-5);
		align-items: center;
		flex-wrap: wrap;
	}
	.head > div {
		flex: 1;
		min-width: 260px;
	}
	h1 {
		font-size: var(--fs-40);
	}
	.lede {
		margin-top: var(--s-2);
		max-width: 64ch;
	}
	.block {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		box-shadow: none;
	}
	h2 {
		font-size: var(--fs-20);
	}
	ul {
		margin: 0;
		padding-inline-start: 1.2em;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.table-wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
	}
	th,
	td {
		text-align: start;
		padding: 10px 12px 10px 0;
		border-bottom: 1px solid var(--line);
		vertical-align: top;
	}
	thead th {
		color: var(--muted);
		font-weight: 600;
		font-size: var(--fs-12);
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}
	.small {
		font-size: var(--fs-12);
	}
	/* Columns as wide as their longest word. On a phone that doesn't fit, so each row is a short paragraph there. */
	@media (min-width: 600px) {
		table {
			overflow-wrap: break-word;
		}
		td.mono a {
			white-space: nowrap;
		}
	}
	@media (max-width: 599px) {
		thead {
			display: none;
		}
		tr {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			column-gap: var(--s-3);
			padding-block: 10px;
			border-bottom: 1px solid var(--line);
		}
		th,
		td {
			padding: 0;
			border: 0;
		}
		td:last-child {
			flex-basis: 100%;
		}
	}
	/* Touch screens: 44 px targets for the licence and source links. Rows centre their cells, so a row's
	   text stays on one line with the taller links. */
	@media (pointer: coarse) {
		th,
		td {
			vertical-align: middle;
		}
		td a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
