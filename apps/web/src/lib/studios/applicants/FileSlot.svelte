<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';
	import { uiLabel, type TFile, type UiMessage } from '@tiffin/core';

	import {
		formats,
		invalidRule,
		report,
		roleNames,
		ruleSummary,
		type Preset,
		type Role,
		type Rule
	} from '@tiffin/tools/lib/application';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads.js';
	import {
		examplePdf,
		exampleSignature,
		fixCopy,
		initialFix,
		inspect,
		type CheckedFile,
		type ImageFix,
		type SlotStatus
	} from './check';
	import { fileError } from './pdf';
	import Measurements from './Measurements.svelte';
	import Requirements from './Requirements.svelte';

	let {
		role,
		rule,
		active,
		preset,
		change,
		sample,
		choices,
		take,
		showStatus
	}: {
		role: Role;
		rule: Rule;
		active: boolean;
		preset: Preset;
		change: (rule: Rule) => void;
		sample: boolean;
		choices: TFile[];
		take: (file: TFile) => void;
		showStatus: () => void;
	} = $props();

	const label = $derived(roleNames[role]);
	const isPDF = $derived(role === 'pdf');
	const types = $derived(isPDF ? 'PDF' : tr('JPEG, PNG or WebP'));
	const issue = $derived(invalidRule(rule, tr));
	const icon = { photo: 'user-round', signature: 'signature', pdf: 'file-text' };
	const outputs = ['jpeg', 'png', 'webp'] as const;
	const downloads = studioDownloads();
	let isSample = $state(false);
	let original = $state.raw<CheckedFile>();
	let applied = $state.raw<CheckedFile>();
	let candidate = $state.raw<CheckedFile>();
	const current = $derived(applied ?? original);
	const checked = $derived(current && report(rule, current.reading, preset));
	const previewed = $derived(candidate && report(rule, candidate.reading, preset));
	const after = $derived(previewed?.result);
	const pageMismatch = $derived(
		checked?.rows.some((r) => r.label === 'Pages' && r.verdict === 'fail')
	);
	const chooseLabel = $derived(
		tr('Choose {value}', {
			value: isPDF ? 'PDF' : (role === 'photo' ? tr('Photo') : tr('Signature')).toLowerCase()
		})
	);
	let image = $state<ImageFix>();
	let job = $state.raw<AbortController>();
	let progress = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let note = $state('');
	let retry = $state.raw<TFile>();
	let reports: HTMLDivElement | undefined = $state();

	export function hasInput() {
		return !!(current || retry || job);
	}

	// The overview gets only display labels, never a file, name or measurement.
	export function status(): SlotStatus {
		if (issue)
			return { tone: 'fail', label: tr('Review manually'), action: tr('Edit requirements') };
		if (job) return { tone: 'busy', label: tr('Working…'), action: tr('Cancel') };
		if (error) return { tone: 'fail', label: tr('Needs a fix'), action: tr('Try again') };
		if (!checked) return { tone: 'missing', label: tr('Missing'), action: chooseLabel };
		const outcome = previewed ?? checked;
		if (outcome.result !== 'pass') {
			const fields = outcome.rows.filter((r) => r.verdict !== 'pass').map((r) => tr(r.label));
			const fix = applied
				? tr('Restore original')
				: isPDF
					? tr('Preview compression')
					: tr('Preview fix');
			if (
				outcome.result === 'fail' &&
				!previewed &&
				!pageMismatch &&
				!(current?.reading.format === 'pdf' && current.reading.signed)
			)
				fields.push(fix);
			return {
				tone: outcome.result,
				label: outcome.result === 'fail' ? tr('Needs a fix') : tr('Review manually'),
				action: fields.join(' · ')
			};
		}
		if (previewed)
			return { tone: 'review', label: tr('Preview'), action: tr('Apply copy & recheck') };
		return {
			tone: 'pass',
			label: tr('Meets checked limits'),
			action: applied ? tr('Download copy') : tr('Download original')
		};
	}

	function clear() {
		job?.abort();
		job = undefined;
		downloads.reset();
		isSample = false;
		retry = original = applied = candidate = undefined;
		error = note = '';
	}
	onDestroy(clear);
	onMount(() => {
		if (sample) void select();
	});

	// Rules and current bytes can change independently. Never apply a preview from a previous edit.
	$effect(() => {
		const source = current;
		const limits = rule;
		image = source ? initialFix(source.reading, limits) : undefined;
		candidate = undefined;
	});

	function cancel() {
		job?.abort();
		job = undefined;
		if (!current && !retry) isSample = false;
		note = 'Cancelled. No changes applied.';
	}

	async function run(message: string, action: (signal: AbortSignal) => Promise<void>) {
		job?.abort();
		const controller = new AbortController();
		job = controller;
		error = note = '';
		progress = message;
		try {
			await action(controller.signal);
		} catch (e) {
			if (!controller.signal.aborted) error = fileError(e);
		} finally {
			if (job === controller) {
				job = undefined;
				await tick();
				// The picker or action button went away. Don't steal focus from another slot.
				if (!error && document.activeElement === document.body) reports?.focus();
			}
		}
	}

	async function select(input?: TFile, example = !input) {
		clear();
		isSample = example;
		await run(uiLabel('Opening and checking…'), async (signal) => {
			const file = input ?? (await (isPDF ? examplePdf() : exampleSignature()));
			if (signal.aborted) return;
			retry = file;
			const result = await inspect(file, role, signal);
			if (signal.aborted) return;
			original = result;
			retry = undefined;
			if (example)
				note = isPDF
					? uiLabel(
							'This sample scan exceeds 200 KB. Preview compression, then apply the copy to recheck it.'
						)
					: uiLabel(
							'Example only: these lines are a PNG and too wide. Preview a smaller JPEG below.'
						);
		});
	}

	function preview() {
		if (!original || issue) return;
		const source = original;
		const limits = rule;
		candidate = undefined;
		void run(uiLabel('Preparing a copy…'), async (signal) => {
			const file = await fixCopy(
				source,
				rule,
				preset,
				$state.snapshot(image),
				signal,
				(message) => {
					if (!signal.aborted) progress = message;
				}
			);
			if (signal.aborted) return;
			const result = await inspect(file, role, signal);
			if (signal.aborted) return;
			if (limits !== rule) {
				note = uiLabel('Requirements changed. Preview the fix again.');
				return;
			}
			candidate = result;
		});
	}

	function apply(file: TFile) {
		const limits = rule;
		void run(uiLabel('Reopening the final file…'), async (signal) => {
			const checked = await inspect(file, role, signal);
			if (signal.aborted) return;
			if (limits !== rule) {
				note = uiLabel('Requirements changed. Preview the fix again.');
				return;
			}
			applied = checked;
			candidate = undefined;
			note = uiLabel('Copy applied and rechecked. Your original is unchanged.');
		});
	}
</script>

{#if active}
	<section class="card slot" aria-labelledby="slot-{role}">
		<header>
			<h3 id="slot-{role}" tabindex="-1"><Icon name={icon[role]} size={21} />{tr(label)}</h3>
			{#if isSample}<Chip tone="accent">{tr('Sample')}</Chip>{/if}
			{#if !current && !job}
				<Chip tone={error ? 'danger' : 'neutral'}>{error ? tr('Needs a fix') : tr('Missing')}</Chip>
			{/if}
			{#if current || retry || job || error}
				<Button
					size="sm"
					variant="ghost"
					icon="x"
					onclick={clear}
					aria-label={tr('Reset {label}', { label: tr(label) })}
				>
					{tr('Reset')}
				</Button>
			{/if}
		</header>
		<div>
			<p class="limits">{issue ? tr('Review manually') : ruleSummary(rule, tr)}</p>
			<Requirements {rule} {change} />
			{#if issue}<p class="warning" role="alert">{tr(issue)}</p>{/if}
		</div>

		{#if preset === 'gate-2027'}
			<p class="manual">
				<strong>{tr('Review manually:')}</strong>
				{#if role === 'photo'}
					{tr('White background, clear front view, no glare and 60–70% face coverage.')}
				{:else if role === 'signature'}
					{tr(
						'Use your own handwriting in black or dark blue ink. Check 70–80% coverage and all strokes.'
					)}
				{:else}
					{tr(
						'Optional. Only for the named files in guideline 6. Check the exact name and GATE2027 folder in DigiLocker.'
					)}
				{/if}
			</p>
		{:else if preset === 'ssc-chsl-2026'}
			<p class="manual">
				<strong>{tr('Review manually:')}</strong>
				{tr(
					'Scan your own signature. The notice gives conflicting physical widths, so no width or pixel limit is assumed.'
				)}
			</p>
		{/if}

		{#if (!current || isSample) && !job}
			{#each choices as file, i (i)}
				<button
					class="assign"
					type="button"
					onclick={() => {
						take(file);
						void select(file);
					}}
				>
					{tr('Use “{name}” as {label}', { name: file.name, label: tr(label).toLowerCase() })}
				</button>
			{/each}
			<DropZone
				title={tr('Add {label}', { label: tr(label) })}
				accept={isPDF ? ['application/pdf'] : ['image/jpeg', 'image/png', 'image/webp']}
				multiple={false}
				onreject={(message: string) => (error = message)}
				onfiles={([file]: File[]) => {
					if (file) void select({ name: file.name, type: file.type, blob: file });
				}}
			>
				{#snippet children(choose)}
					<div class="picker">
						<Button icon="folder-open" onclick={choose}>
							{isSample ? tr('Use my own file') : chooseLabel}
						</Button>
						<span class="muted with-mouse">{tr('or drop one {value}', { value: types })}</span>
						<span class="muted with-touch">{types}</span>
					</div>
				{/snippet}
			</DropZone>
		{/if}
		{#if error}<p class="error" role="alert">{tr(error)}</p>{/if}
		{#if retry && !job}
			<div>
				<Button size="sm" icon="refresh-cw" onclick={() => select(retry, isSample)}>
					{tr('Try again')}
				</Button>
			</div>
		{/if}
		<div class="row status" role="status">
			{#if job}
				<span>{tr(progress)}</span>
				<Button size="sm" onclick={cancel}>{tr('Cancel')}</Button>
			{:else if note}
				<span>{tr(note)}</span>
			{/if}
			{#if current && !issue}
				{@const outcome = after ?? checked?.result}
				<span class="visually-hidden">
					{tr(label)}{candidate ? ' ' + tr('preview') : ''}: {outcome === 'pass'
						? tr('Meets checked limits')
						: outcome === 'review'
							? tr('Review manually')
							: tr('Needs a fix')}
				</span>
			{/if}
		</div>
		{#if current && !issue}
			<div
				class="reports"
				class:comparing={candidate}
				role="group"
				aria-label={tr('{label} measurements', { label: tr(label) })}
				tabindex="-1"
				bind:this={reports}
			>
				<Measurements
					checked={current}
					{rule}
					{preset}
					title={candidate ? tr('Before') : applied ? tr('Rechecked copy') : tr('Original')}
				/>
				{#if candidate}
					<Measurements checked={candidate} {rule} {preset} title={tr('After · Preview')} />
				{/if}
			</div>
			{#if !job && candidate}
				{#if after === 'fail'}
					<p class="warning" role="status">
						{tr(
							'This copy still misses a requirement above. Try other dimensions, a different format or a better source.'
						)}
					</p>
				{:else}
					<p class="manual">
						{tr('Review the preview for clarity{value} before using it.', {
							value: isPDF
								? ' ' + tr('and check every page of the download')
								: ' ' + tr('and cropped edges')
						})}
					</p>
				{/if}
				<div class="row">
					<Button
						variant="primary"
						icon="check"
						disabled={after === 'fail'}
						onclick={() => candidate && apply(candidate.file)}
					>
						{tr('Apply copy & recheck')}
					</Button>
					<Button onclick={() => (candidate = undefined)}>{tr('Discard preview')}</Button>
				</div>
			{:else if !job}
				<div class="row">
					<Button icon="download" onclick={() => downloads.save(current.file)}>
						{applied ? tr('Download copy') : tr('Download original')}
					</Button>
					{#if applied}
						<Button
							icon="refresh-cw"
							variant="ghost"
							onclick={() => {
								applied = undefined;
								note = uiLabel('Original restored.');
							}}
						>
							{tr('Restore original')}
						</Button>
					{/if}
				</div>
				{#if !applied && !pageMismatch && !(current.reading.format === 'pdf' && current.reading.signed)}
					<div class="fix">
						{#if image}
							<div class="fields">
								<label>
									{tr('Layout')}
									<select class="input" bind:value={image.fit}>
										<option value="contain">{tr('Fit inside')}</option>
										<option value="cover">{tr('Centre crop')}</option>
									</select>
								</label>
								<label>
									{tr('Width (px)')}<input
										type="number"
										class="input"
										min="1"
										max="8192"
										inputmode="numeric"
										bind:value={image.width}
									/>
								</label>
								<label>
									{tr('Height (px)')}<input
										type="number"
										class="input"
										min="1"
										max="8192"
										inputmode="numeric"
										bind:value={image.height}
									/>
								</label>
								<label>
									{tr('Save as')}
									<select class="input" bind:value={image.format}>
										{#each outputs as format (format)}
											<option value={format}>{tr(formats[format])}</option>
										{/each}
									</select>
								</label>
							</div>
							<p class="muted">
								{tr('{value} No stretching, enlargement or byte padding. {value2}', {
									value:
										image.fit === 'cover'
											? tr('Crops edges to this ratio. Check that nothing important is cut off.')
											: tr(
													'Fits the whole image inside this box. To change the ratio, choose Centre crop.'
												),
									value2:
										image.format === 'jpeg'
											? tr('JPEG puts transparent areas on white.')
											: image.format === 'png'
												? tr('For a smaller PNG, reduce dimensions.')
												: ''
								})}
							</p>
						{:else if isPDF}
							<p class="warning">
								{tr(
									'Check only unless you can rewrite this PDF. Compression can reduce detail and invalidate digital signatures. Keep the original.'
								)}
							</p>
						{/if}
						<div>
							<Button variant="primary" icon="eye" onclick={preview}>
								{isPDF ? tr('Preview compression') : tr('Preview fix')}
							</Button>
						</div>
					</div>
				{/if}
			{/if}
		{/if}
		{#if current || error || issue}
			<div class="row">
				<Button variant="ghost" size="sm" icon="arrow-up" onclick={showStatus}>
					{tr('Back to file status')}
				</Button>
			</div>
		{/if}
	</section>
{/if}

<style>
	.slot {
		display: grid;
		gap: var(--s-3);
		padding: clamp(14px, 2vw, 22px);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	header,
	h3,
	.row,
	.picker {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		align-items: center;
	}
	header {
		justify-content: space-between;
	}
	h3 {
		font-size: var(--fs-20);
	}
	h3 :global(svg) {
		color: var(--accent);
	}
	.limits {
		font-weight: 550;
	}
	.manual,
	.fix,
	.picker,
	.status,
	.warning,
	.error {
		font-size: var(--fs-14);
	}
	.manual {
		color: var(--muted);
	}
	.manual strong {
		color: var(--text);
	}
	.picker {
		padding: var(--s-3);
		justify-content: center;
		gap: var(--s-3);
	}
	.assign {
		color: var(--accent);
		font-weight: 600;
		background: var(--tile);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		padding: 12px;
		cursor: pointer;
	}
	.status {
		color: var(--local);
		justify-content: space-between;
	}
	.status:empty {
		display: none;
	}
	.error {
		color: var(--danger);
	}
	.warning {
		color: var(--warning);
	}
	.reports,
	.fix {
		display: grid;
		gap: var(--s-3);
		min-width: 0;
	}
	.fix {
		padding: var(--s-3);
		background: var(--tile);
		border-radius: var(--r-tile);
	}
	.fields {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.fields label {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.input {
		min-width: 0;
		font-size: var(--fs-16);
	}
	@media (min-width: 1100px) {
		.fields {
			grid-template-columns: 1.4fr 1fr 1fr 1fr;
		}
		.reports.comparing {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (max-width: 399px) {
		.fields {
			grid-template-columns: 1fr;
		}
	}
</style>
