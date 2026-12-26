<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { ToolError, type TFile, type UiMessage } from '@tiffin/core';

	import {
		checkFont,
		fontBytes,
		specimenLines,
		specimenWidth
	} from '@tiffin/tools/lib/font-specimen';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import { firstButton, focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { context, problem, type Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';
	import BitmapPreview from './BitmapPreview.svelte';

	let { takeFiles, accept }: Intake = $props();
	const samples = [
		{ label: 'Latin', text: 'The quick brown fox jumps over the lazy dog.\nAa Bb Cc · 0123456789' },
		{ label: 'Devanagari', text: 'नमस्ते दुनिया। सुबह की पहली किरण।\nक ख ग · ०१२३४५६७८९' },
		{ label: 'Bengali', text: 'নমস্কার। আজ আকাশ নীল।\nক খ গ · ০১২৩৪৫৬৭৮৯' },
		{ label: 'Tamil', text: 'வணக்கம் உலகம். இனிய காலை.' },
		{ label: 'Arabic', text: 'مرحباً بالعالم، صباح الخير\nأ ب ت · ٠١٢٣٤٥٦٧٨٩' },
		{ label: 'Greek', text: 'Καλημέρα κόσμε · Αα Ββ Γγ' }
	];
	let fonts = $state.raw<FontFace[]>([]);
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let text = $state(samples[0]!.text);
	let size = $state(44);
	let rtl = $state(false);
	let serial = 0;
	let scripts = $state<HTMLElement>();

	function clear() {
		job?.abort();
		job = undefined;
		for (const face of fonts) document.fonts.delete(face);
		fonts = [];
		error = '';
		text = samples[0]!.text;
		size = 44;
		rtl = false;
	}

	async function add(list: (File | TFile)[]) {
		if (job) return;
		if (!list.length || list.length + fonts.length > 2) {
			error = 'Select up to two fonts total. Clear the current selection before replacing both.';
			return;
		}
		const { signal } = (job = new AbortController());
		const added: FontFace[] = [];
		error = '';
		try {
			for (const input of list) {
				const blob = 'blob' in input ? input.blob : input;
				if (blob.size > fontBytes) throw new ToolError('Use fonts up to 8 MB each.');
				const data = await blob.arrayBuffer();
				throwIfAborted(signal);
				checkFont(data);
				// Use bytes, not CSS URLs or user-controlled font/family names.
				const face = new FontFace(`TiffinSpecimen${++serial}`, data);
				await face.load();
				throwIfAborted(signal);
				added.push(face);
			}
			for (const face of added) document.fonts.add(face);
			fonts = [...fonts, ...added];
		} catch (e) {
			for (const face of added) document.fonts.delete(face);
			if (!signal.aborted)
				error = problem(
					e,
					'This browser could not load the font. Check its format and try a different file.'
				);
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void add(files);
		return clear;
	});

	const plan = $derived.by(() => {
		if (!fonts.length || job) return;
		try {
			const g = context(document.createElement('canvas'), 1, 1);
			return specimenLines(
				g,
				fonts.map((f) => f.family),
				text,
				size,
				rtl
			);
		} catch (e) {
			return { error: problem(e, 'This browser could not lay out the type sample.') };
		}
	});

	function draw(g: CanvasRenderingContext2D) {
		if (!plan || !('rows' in plan)) return;
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, g.canvas.width, g.canvas.height);
		for (const line of plan.rows) {
			const right = !line.heading && rtl;
			g.textAlign = right ? 'right' : 'left';
			g.direction = right ? 'rtl' : 'ltr';
			g.font = line.font;
			g.fillStyle = line.heading ? '#4935ad' : '#151626';
			g.fillText(line.text, line.x, line.y);
		}
	}
</script>

<Workspace>
	{#if fonts.length < 2}
		<DropZone
			{accept}
			paste
			variant={fonts.length ? 'compact' : 'hero'}
			title={fonts.length ? tr('Add font B') : tr('Choose one or two fonts')}
			hint={tr('Local TTF, OTF, WOFF or WOFF2 · 8 MB each')}
			onfiles={add}
			onreject={(message: string) => (error = message)}
			next={() => firstButton(scripts)}
		/>
	{/if}
	{#if fonts.length || job || error}
		<div class="row between">
			<span role="status">
				{job
					? tr('Loading local type…')
					: fonts.length === 2
						? tr('Font A and Font B loaded')
						: fonts.length
							? tr('Font A loaded')
							: ''}
			</span>
			<Button
				icon="trash"
				onclick={() => {
					clear();
					void focusFile();
				}}
			>
				{job ? tr('Cancel and clear') : tr('Clear fonts and sample')}
			</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	<p class="hint">
		{tr(
			'A and B follow selection order. Files and names aren’t saved or sent. Missing glyphs may use device fallback fonts. The PNG contains pixels, not font files.'
		)}
	</p>
	{#if fonts.length && !job}
		<section class="card panel" aria-label={tr('Specimen settings')}>
			<h2>{tr('Try a script or type your own')}</h2>
			<div class="row" bind:this={scripts}>
				{#each samples as sample (sample.label)}
					<Button
						size="sm"
						aria-pressed={sample.text === text}
						onclick={() => {
							text = sample.text;
							rtl = sample.label === 'Arabic';
						}}
					>
						{tr(sample.label)}
					</Button>
				{/each}
			</div>
			<label>
				{tr('Sample text')}<textarea
					class="input"
					rows="3"
					maxlength="360"
					autocomplete="off"
					spellcheck="false"
					dir={rtl ? 'rtl' : 'ltr'}
					bind:value={text}></textarea>
			</label>
			<div class="pair">
				<label>
					{tr('Type size · {size} px', { size })}<input
						type="range"
						min="16"
						max="84"
						bind:value={size}
					/>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={rtl} />{tr('Right to left')}
				</label>
			</div>
			{#if plan && 'error' in plan}<p role="alert">{tr(plan.error)}</p>
			{:else if plan}
				<BitmapPreview
					name="font-specimen"
					label={tr('Local font specimen')}
					width={specimenWidth}
					height={plan.height}
					{draw}
				/>
			{/if}
		</section>
	{/if}
</Workspace>
