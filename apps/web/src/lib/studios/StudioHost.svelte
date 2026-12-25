<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Component } from 'svelte';
	import type { TFile, ToolMeta } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';

	let { tool }: { tool: ToolMeta } = $props();

	// Studios take an optional `files` prop; some take none.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	type Studio = Component<any>;
	const LOADERS: Record<string, () => Promise<{ default: Studio }>> = {
		application: () => import('./ApplicationStudio.svelte'),
		resume: () => import('./ResumeStudio.svelte'),
		regex: () => import('./RegexStudio.svelte'),
		diff: () => import('./DiffStudio.svelte'),
		codec: () => import('./CodecStudio.svelte'),
		password: () => import('./PasswordStudio.svelte'),
		'file-type': () => import('./FileInspectorStudio.svelte'),
		'text-redactor': () => import('./TextRedactorStudio.svelte'),
		'privacy-ctf': () => import('./competition/PrivacyPractice.svelte'),
		'clean-link': () => import('./LinkCleanerStudio.svelte'),
		har: () => import('./inspect/Har.svelte'),
		certificate: () => import('./inspect/Certificate.svelte'),
		'spreadsheet-privacy': () => import('./SpreadsheetPrivacyStudio.svelte'),
		'mask-data': () => import('./DataMaskerStudio.svelte'),
		'backup-integrity': () => import('./BackupStudio.svelte'),
		qr: () => import('./QrStudio.svelte'),
		'json-studio': () => import('./JsonStudio.svelte'),
		'csv-studio': () => import('./CsvStudio.svelte'),
		'table-sql': () => import('./data/TableSql.svelte'),
		'merge-sheets': () => import('./data/MergeSheets.svelte'),
		'compare-sheets': () => import('./data/CompareSheets.svelte'),
		'split-sheet': () => import('./data/SplitSheet.svelte'),
		sqlite: () => import('./data/SqliteViewer.svelte'),
		parquet: () => import('./data/ParquetViewer.svelte'),
		contacts: () => import('./data/ContactsConverter.svelte'),
		email: () => import('./EmailViewer.svelte'),
		calendar: () => import('./CalendarMaker.svelte'),
		'csv-validator': () => import('./CsvValidatorStudio.svelte'),
		'ctf-results': () => import('./competition/ResultsCards.svelte'),
		'table-chart': () => import('./TableChartStudio.svelte'),
		'sample-data': () => import('./SampleDataStudio.svelte'),
		'calc-statistics': () => import('./StatisticsStudio.svelte'),
		'expense-report': () => import('./ExpenseReportStudio.svelte'),
		'calc-bill': () => import('./BillSplitterStudio.svelte'),
		shopping: () => import('./business/Shopping.svelte'),
		pricing: () => import('./business/Pricing.svelte'),
		earnings: () => import('./business/Work.svelte'),
		sales: () => import('./business/Sales.svelte'),
		finance: () => import('./business/Finance.svelte'),
		orders: () => import('./business/Orders.svelte'),
		sql: () => import('./SqlStudio.svelte'),
		'pdf-edit-sign': () => import('./PdfEditSign.svelte'),
		'batch-rename': () => import('./BatchRename.svelte'),
		'duplicate-finder': () => import('./DuplicateFinder.svelte'),
		'folder-report': () => import('./FolderReport.svelte'),
		'pdf-inspector': () => import('./PdfInspector.svelte'),
		'pdf-layout': () => import('./PdfLayout.svelte'),
		'pdf-images': () => import('./PdfImages.svelte'),
		'pdf-reader': () => import('./PdfReader.svelte'),
		'pdf-duplex': () => import('./DuplexStudio.svelte'),
		'pdf-annotator': () => import('./PdfAnnotator.svelte'),
		'whatsapp-chat': () => import('./ChatStudio.svelte'),
		'pdf-repair': () => import('./PdfRepair.svelte'),
		'pdf-form-maker': () => import('./PdfFormMaker.svelte'),
		'pdf-letterhead': () => import('./PdfLetterhead.svelte'),
		'pdf-bookmarks': () => import('./PdfBookmarks.svelte'),
		'compare-word': () => import('./CompareWord.svelte'),
		'calc-age': () => import('./AgeStudio.svelte'),
		'calc-emi': () => import('./EmiStudio.svelte'),
		'calc-gst': () => import('./GstStudio.svelte'),
		'calc-percentage': () => import('./PercentStudio.svelte'),
		'calc-sip': () => import('./SipStudio.svelte'),
		'calc-units': () => import('./UnitStudio.svelte'),
		'calc-cgpa': () => import('./study/Cgpa.svelte'),
		'calc-attendance': () => import('./study/Attendance.svelte'),
		'calc-number-words': () => import('./study/NumberWords.svelte'),
		deposits: () => import('./study/Deposits.svelte'),
		'rent-receipt': () => import('./study/RentReceipt.svelte'),
		'typing-test': () => import('./study/Typing.svelte'),
		handwriting: () => import('./study/Handwriting.svelte'),
		'name-date': () => import('./study/NameDate.svelte'),
		'calc-duration': () => import('./maths/Duration.svelte'),
		'calc-land': () => import('./everyday/Land.svelte'),
		'calc-paint-tiles': () => import('./everyday/PaintTiles.svelte'),
		'calc-fractions': () => import('./maths/Fractions.svelte'),
		'calc-integers': () => import('./maths/Integers.svelte'),
		'calc-quadratic': () => import('./maths/Quadratic.svelte'),
		'calc-scientific': () => import('./maths/Scientific.svelte'),
		'calc-usage': () => import('./maths/Usage.svelte'),
		'calc-pace': () => import('./maths/Pace.svelte'),
		draw: () => import('./maths/Draw.svelte'),
		wheel: () => import('./maths/Wheel.svelte'),
		timer: () => import('./maths/Timer.svelte'),
		meeting: () => import('./everyday/Meeting.svelte'),
		'keyboard-test': () => import('./everyday/KeyboardTest.svelte'),
		'screen-test': () => import('./everyday/ScreenTest.svelte'),
		'email-signature': () => import('./everyday/EmailSignature.svelte'),
		totp: () => import('./TotpStudio.svelte'),
		note: () => import('./NoteStudio.svelte'),
		translate: () => import('./TranslateStudio.svelte'),
		summarize: () => import('./SummarizeStudio.svelte'),
		tts: () => import('./TtsStudio.svelte'),
		recorder: () => import('./RecorderStudio.svelte'),
		'audio-visualiser': () => import('./sound/AudioVisualiser.svelte'),
		'media-info': () => import('./sound/MediaInfo.svelte'),
		'silence-trimmer': () => import('./sound/SilenceTrimmer.svelte'),
		'audio-editor': () => import('./sound/AudioEditor.svelte'),
		metronome: () => import('./sound/Metronome.svelte'),
		'device-test': () => import('./devices/DeviceTest.svelte'),
		'video-editor': () => import('./VideoStudio.svelte'),
		'add-music': () => import('./video/AddMusic.svelte'),
		slideshow: () => import('./video/Slideshow.svelte'),
		'subtitle-editor': () => import('./video/SubtitleEditor.svelte'),
		tuner: () => import('./sound/Tuner.svelte'),
		tone: () => import('./sound/ToneGenerator.svelte'),
		teleprompter: () => import('./video/Teleprompter.svelte'),
		color: () => import('./ColorStudio.svelte'),
		creator: () => import('./CreatorStudio.svelte'),
		'print-size': () => import('./design/PrintSize.svelte'),
		'tile-splitter': () => import('./design/TileSplitter.svelte'),
		'contact-sheet': () => import('./design/ContactSheet.svelte'),
		'colour-key': () => import('./design/ColourKey.svelte'),
		'colour-picker': () => import('./design/ColourPicker.svelte'),
		'sprite-atlas': () => import('./design/SpriteAtlas.svelte'),
		'text-art': () => import('./design/TextArt.svelte'),
		'palette-builder': () => import('./design/PaletteBuilder.svelte'),
		component: () => import('./design/ComponentDesigner.svelte'),
		'fluid-scale': () => import('./design/FluidScale.svelte'),
		pattern: () => import('./design/PatternDesigner.svelte'),
		'placeholder-image': () => import('./design/PlaceholderImage.svelte'),
		'font-specimen': () => import('./design/FontSpecimen.svelte'),
		'svg-optimiser': () => import('./design/SvgOptimiser.svelte'),
		'photo-editor': () => import('./publishing/PhotoStudio.svelte'),
		'image-comparison': () => import('./publishing/ImageComparison.svelte'),
		'gif-frames': () => import('./publishing/GifFrames.svelte'),
		'image-viewer': () => import('./publishing/ImageViewer.svelte'),
		'images-to-gif': () => import('./publishing/GifStudio.svelte'),
		'colour-vision': () => import('./publishing/VisionStudio.svelte'),
		'code-snapshot': () => import('./publishing/CodeSnapshot.svelte'),
		'thread-splitter': () => import('./publishing/ThreadStudio.svelte'),
		'unicode-inspector': () => import('./publishing/UnicodeStudio.svelte'),
		'repetition-finder': () => import('./publishing/RepetitionStudio.svelte'),
		'styled-text': () => import('./publishing/StyledText.svelte'),
		'caption-formatter': () => import('./publishing/CaptionStudio.svelte'),
		'placeholder-copy': () => import('./publishing/PlaceholderStudio.svelte'),
		'text-list': () => import('./publishing/TextList.svelte'),
		notepad: () => import('./writing/Notepad.svelte'),
		grammar: () => import('./writing/Grammar.svelte'),
		timestamp: () => import('./TimestampStudio.svelte'),
		cron: () => import('./CronStudio.svelte'),
		base: () => import('./BaseStudio.svelte'),
		'json-types': () => import('./JsonTypesStudio.svelte'),
		format: () => import('./FormatStudio.svelte'),
		semver: () => import('./dev/Version.svelte'),
		'query-string': () => import('./dev/Query.svelte'),
		curl: () => import('./dev/Curl.svelte'),
		change: () => import('./dev/Change.svelte'),
		gitignore: () => import('./dev/Ignore.svelte'),
		'browser-features': () => import('./dev/Browser.svelte'),
		shortcut: () => import('./dev/Shortcut.svelte'),
		invoice: () => import('./InvoiceStudio.svelte'),
		'paper-maker': () => import('./print/PaperMaker.svelte'),
		'word-search': () => import('./print/WordSearch.svelte'),
		poster: () => import('./print/Poster.svelte'),
		certificates: () => import('./print/Certificates.svelte'),
		flashcards: () => import('./print/Flashcards.svelte'),
		markdown: () => import('./MarkdownStudio.svelte')
	};

	let Studio = $state<Studio | null>(null);
	let files = $state.raw<TFile[]>([]);
	let failed = $state(false);

	function takeFiles() {
		const picked = files;
		files = [];
		return picked;
	}

	onMount(async () => {
		files = ui.takeTemporary(tool.id);
		if (!files.length && !tool.temporary && ui.handoff.length) {
			files = shelf.get(ui.handoff);
			ui.handoff = [];
		}
		const load = tool.ui ? LOADERS[tool.ui] : undefined;
		if (!load) {
			failed = true;
			return;
		}
		try {
			Studio = (await load()).default;
		} catch {
			failed = true;
		}
	});
</script>

{#if Studio}
	<Studio
		{tool}
		{files}
		{takeFiles}
		mode={tool.mode}
		accept={tool.accepts}
		maxFiles={tool.maxFiles}
	/>
{:else if failed}
	<div class="card state" role="alert">
		<Icon name="triangle-exclamation-point" size={24} />
		<p>
			{tr("This studio couldn't load. Try again online, or download the tool code here:")}
			<a href={link('/settings')}>{tr('Settings & offline')}</a>
		</p>
	</div>
{:else}
	<div
		class="card state skeleton"
		aria-busy="true"
		aria-label={tr('Loading {title}', { title: tr(tool.title) })}
	>
		<span></span><span></span><span></span>
	</div>
{/if}

<style>
	.state {
		padding: var(--s-6);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--s-3);
		text-align: center;
		color: var(--muted);
	}
	.skeleton {
		min-height: 360px;
		align-items: stretch;
		justify-content: flex-start;
	}
	.skeleton span {
		display: block;
		height: 44px;
		border-radius: var(--r-input);
		background: linear-gradient(90deg, var(--tile) 0%, var(--tile-hover) 50%, var(--tile) 100%);
		background-size: 200% 100%;
		animation: shimmer 1.4s linear infinite;
	}
	.skeleton span:nth-child(2) {
		height: 180px;
	}
	.skeleton span:nth-child(3) {
		width: 40%;
	}
	@keyframes shimmer {
		to {
			background-position: -200% 0;
		}
	}
</style>
