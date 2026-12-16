<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import type { TFile } from '@tiffin/core';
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
	import { download } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import {
		exampleSignature,
		fixCopy,
		initialFix,
		inspect,
		type CheckedFile,
		type ImageFix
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
		occupied
	}: {
		role: Role;
		rule: Rule;
		active: boolean;
		preset: Preset;
		change: (rule: Rule) => void;
		sample: boolean;
		choices: TFile[];
		take: (file: TFile) => void;
		occupied: (value: boolean) => void;
	} = $props();

	const label = $derived(roleNames[role]);
	const isPDF = $derived(role === 'pdf');
	const issue = $derived(invalidRule(rule));
	const icon = { photo: 'user-round', signature: 'signature', pdf: 'file-text' };
	const outputs = ['jpeg', 'png', 'webp'] as const;
	let original = $state.raw<CheckedFile>();
	let applied = $state.raw<CheckedFile>();
	let candidate = $state.raw<CheckedFile>();
	const current = $derived(applied ?? original);
	const after = $derived(candidate && report(rule, candidate.reading, preset).result);
	let image = $state<ImageFix>();
	let job = $state.raw<AbortController>();
	let progress = $state('');
	let error = $state('');
	let note = $state('');
	let retry = $state.raw<TFile>();
	let reports: HTMLDivElement | undefined = $state();

	function clear() {
		job?.abort();
		job = undefined;
		retry = original = applied = candidate = undefined;
		error = note = '';
		occupied(false);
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
		if (!current && !retry) occupied(false);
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

	async function select(input?: TFile) {
		clear();
		occupied(true);
		await run('Opening and checking…', async (signal) => {
			const file = input ?? (await exampleSignature());
			if (signal.aborted) return;
			retry = file;
			const result = await inspect(file, role, signal);
			if (signal.aborted) return;
			original = result;
			retry = undefined;
			note = input
				? ''
				: 'Example only: these lines are a PNG and too wide. Preview a smaller JPEG below.';
		});
	}

	function preview() {
		if (!original || issue) return;
		const source = original;
		const limits = rule;
		candidate = undefined;
		void run('Preparing a copy…', async (signal) => {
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
				note = 'Requirements changed. Preview the fix again.';
				return;
			}
			candidate = result;
		});
	}

	function apply(file: TFile) {
		const limits = rule;
		void run('Reopening the final file…', async (signal) => {
			const checked = await inspect(file, role, signal);
			if (signal.aborted) return;
			if (limits !== rule) {
				note = 'Requirements changed. Preview the fix again.';
				return;
			}
			applied = checked;
			candidate = undefined;
			note = 'Copy applied and rechecked. Your original is unchanged.';
		});
	}
</script>

{#if active}
	<section class="card slot" aria-labelledby="slot-{role}">
		<header>
			<h3 id="slot-{role}"><Icon name={icon[role]} size={21} />{label}</h3>
			{#if !current && !job}
				<Chip tone={error ? 'danger' : 'neutral'}>{error ? 'Needs a fix' : 'Missing'}</Chip>
			{/if}
			{#if current || retry || job || error}
				<Button size="sm" variant="ghost" icon="x" onclick={clear} aria-label="Reset {label}">
					Reset
				</Button>
			{/if}
		</header>
		<div>
			<p class="limits">{issue ? 'Review manually' : ruleSummary(rule)}</p>
			<Requirements {rule} {change} />
			{#if issue}<p class="warning" role="alert">{issue}</p>{/if}
		</div>

		{#if preset === 'gate-2027'}
			<p class="manual">
				<strong>Review manually:</strong>
				{#if role === 'photo'}
					White background, clear front view, no glare and 60–70% face coverage.
				{:else if role === 'signature'}
					Use your own handwriting in black or dark blue ink. Check 70–80% coverage and all strokes.
				{:else}
					Optional. Only for the named files in guideline 6. Check the exact name and GATE2027
					folder in DigiLocker.
				{/if}
			</p>
		{:else if preset === 'ssc-chsl-2026'}
			<p class="manual">
				<strong>Review manually:</strong> Scan your own signature. The notice gives conflicting physical
				widths, so no width or pixel limit is assumed.
			</p>
		{/if}

		{#if !current && !job}
			{#each choices as file, i (i)}
				<button
					class="assign"
					type="button"
					onclick={() => {
						take(file);
						void select(file);
					}}
				>
					Use “{file.name}” as {label.toLowerCase()}
				</button>
			{/each}
			<DropZone
				title="Add {label}"
				accept={isPDF ? ['application/pdf'] : ['image/jpeg', 'image/png', 'image/webp']}
				multiple={false}
				onfiles={([file]: File[]) => {
					if (file) void select({ name: file.name, type: file.type, blob: file });
				}}
			>
				{#snippet children(choose)}
					<div class="picker">
						<Button icon="folder-open" onclick={choose}>Choose {isPDF ? 'PDF' : role}</Button>
						<span class="muted">or drop one {isPDF ? 'PDF' : 'JPEG, PNG or WebP'}</span>
					</div>
				{/snippet}
			</DropZone>
		{/if}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		{#if retry && !job}
			<div>
				<Button size="sm" icon="refresh-cw" onclick={() => select(retry)}>Try again</Button>
			</div>
		{/if}
		<div class="row status" role="status">
			{#if job}
				<span>{progress}</span>
				<Button size="sm" onclick={cancel}>Cancel</Button>
			{:else if note}
				<span>{note}</span>
			{/if}
			{#if current && !issue}
				{@const outcome = after ?? report(rule, current.reading, preset).result}
				<span class="visually-hidden">
					{label}{candidate ? ' preview' : ''}: {outcome === 'pass'
						? 'Meets checked limits'
						: outcome === 'review'
							? 'Review manually'
							: 'Needs a fix'}
				</span>
			{/if}
		</div>
		{#if current && !issue}
			<div
				class="reports"
				class:comparing={candidate}
				role="group"
				aria-label="{label} measurements"
				tabindex="-1"
				bind:this={reports}
			>
				<Measurements
					checked={current}
					{rule}
					{preset}
					title={candidate ? 'Before' : applied ? 'Rechecked copy' : 'Original'}
				/>
				{#if candidate}
					<Measurements checked={candidate} {rule} {preset} title="After · Preview" />
				{/if}
			</div>
			{#if !job && candidate}
				{#if after === 'fail'}
					<p class="warning" role="status">
						This copy still misses a requirement above. Try other dimensions, a different format or
						a better source.
					</p>
				{:else}
					<p class="manual">
						Review the preview for clarity{isPDF
							? ' and check every page of the download'
							: ' and cropped edges'} before using it.
					</p>
				{/if}
				<div class="row">
					<Button
						variant="primary"
						icon="check"
						disabled={after === 'fail'}
						onclick={() => candidate && apply(candidate.file)}
					>
						Apply copy & recheck
					</Button>
					<Button onclick={() => (candidate = undefined)}>Discard preview</Button>
				</div>
			{:else if !job}
				<div class="row">
					<Button icon="download" onclick={() => download(current.file)}>
						{applied ? 'Download copy' : 'Download original'}
					</Button>
					{#if applied}
						<Button
							icon="refresh-cw"
							variant="ghost"
							onclick={() => {
								applied = undefined;
								note = 'Original restored.';
							}}
						>
							Restore original
						</Button>
					{/if}
				</div>
				{#if !applied && !(current.reading.format === 'pdf' && current.reading.signed)}
					<div class="fix">
						{#if image}
							<div class="fields">
								<label>
									Layout
									<select class="input" bind:value={image.fit}>
										<option value="contain">Fit inside</option>
										<option value="cover">Centre crop</option>
									</select>
								</label>
								<label>
									Width (px)<input
										type="number"
										class="input"
										min="1"
										max="8192"
										inputmode="numeric"
										bind:value={image.width}
									/>
								</label>
								<label>
									Height (px)<input
										type="number"
										class="input"
										min="1"
										max="8192"
										inputmode="numeric"
										bind:value={image.height}
									/>
								</label>
								<label>
									Save as
									<select class="input" bind:value={image.format}>
										{#each outputs as format (format)}
											<option value={format}>{formats[format]}</option>
										{/each}
									</select>
								</label>
							</div>
							<p class="muted">
								{image.fit === 'cover'
									? 'Crops edges to this ratio. Check that nothing important is cut off.'
									: 'Fits the whole image inside this box. To change the ratio, choose Centre crop.'}
								No stretching, enlargement or byte padding. {image.format === 'jpeg'
									? 'JPEG puts transparent areas on white.'
									: image.format === 'png'
										? 'For a smaller PNG, reduce dimensions.'
										: ''}
							</p>
						{:else if isPDF}
							<p class="warning">
								Check only unless you can rewrite this PDF. Compression can reduce detail and
								invalidate digital signatures. Keep the original.
							</p>
						{/if}
						<div>
							<Button variant="primary" icon="eye" onclick={preview}>
								{isPDF ? 'Preview compression' : 'Preview fix'}
							</Button>
						</div>
					</div>
				{/if}
			{/if}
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
