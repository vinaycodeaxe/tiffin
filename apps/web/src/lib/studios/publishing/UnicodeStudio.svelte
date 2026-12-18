<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { inspectUnicode } from '@tiffin/tools/lib/unicode';
	import Button from '#lib/ui/Button.svelte';
	import TextSource from './TextSource.svelte';
	import type { Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const puzzle = 'M\u0307 T O\u0307 S O\u0307 P N\u0307';
	const pageSize = 16;
	let text = $state('');
	let start = $state(0);
	let pointStarts = $state<number[]>([]);
	const result = $derived(inspectUnicode(text));
	const groups = $derived(result.groups.slice(start, start + pageSize));
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Inspect Unicode')}>
		<TextSource
			{takeFiles}
			{accept}
			label={tr('Text to inspect')}
			value={text}
			maxBytes={8000}
			inspect
			limitInput
			example={puzzle}
			onvalue={(value: string) => {
				text = value;
				start = 0;
				pointStarts = [];
			}}
		/>
		{#if text === puzzle}
			<div class="tile fields">
				<h2>{tr('Dot constellations')}</h2>
				<p>{tr('Which four letters wear a dot above? Read those letters in order.')}</p>
				<details>
					<summary>{tr('Hint')}</summary>
					{tr('Look for a letter paired with U+0307, the combining dot above.')}
				</details>
				<details>
					<summary>{tr('Show answer')}</summary>
					{tr('MOON. The first, third, fifth and seventh letters each have a second code point.')}
				</details>
			</div>
		{/if}
	</section>
	{#if groups.length}
		<section class="card panel" aria-label={tr('Character boundaries')}>
			<h2 aria-live="polite">
				{#if result.segmented}{tr(
						result.groups.length === 1 ? '{count} grapheme' : '{count} graphemes',
						{ count: result.groups.length }
					)} ·
				{/if}
				{tr(result.count === 1 ? '{count} code point' : '{count} code points', {
					count: result.count
				})} · {tr(text.length === 1 ? '{count} UTF-16 unit' : '{count} UTF-16 units', {
					count: text.length
				})}
			</h2>
			{#if !result.segmented}
				<p role="alert">
					{tr(
						'Grapheme boundaries unavailable in this browser. Showing individual code points instead.'
					)}
				</p>
			{/if}
			<p class="hint">
				{tr(
					'Each box is one {value}. Dashed outlines mark spaces, controls or combining marks. A dotted circle shows where a mark attaches. Offsets start at zero.',
					{ value: result.segmented ? tr('grapheme') : tr('code point') }
				)}
			</p>
			{#if result.groups.length > pageSize}
				<div class="row">
					<Button size="sm" disabled={!start} onclick={() => (start -= pageSize)}>
						{tr('Previous groups')}
					</Button>
					<span role="status">
						{tr('{value}–{value2} of {count}', {
							value: start + 1,
							value2: start + groups.length,
							count: result.groups.length
						})}
					</span>
					<Button
						size="sm"
						disabled={start + groups.length >= result.groups.length}
						onclick={() => (start += pageSize)}
					>
						{tr('Next groups')}
					</Button>
				</div>
			{/if}
			<ol class="pair" start={start + 1}>
				{#each groups as group, i (group)}
					{@const first = pointStarts[start + i] ?? 0}
					<li class="tile fields" class:special={group.special}>
						<div class="row between">
							<strong>#{start + i + 1} <bdi>{group.glyph || tr('[nonprinting]')}</bdi></strong>
							<span class="hint">{tr('UTF-16 offset {offset}', { offset: group.offset })}</span>
						</div>
						{#if group.points.length > 32}
							<div class="row">
								<Button
									size="sm"
									disabled={!first}
									onclick={() => (pointStarts[start + i] = first - 32)}
								>
									{tr('Previous points')}
								</Button>
								<span role="status">
									{tr('{value}–{count} of {count2}', {
										value: first + 1,
										count: Math.min(group.points.length, first + 32),
										count2: group.points.length
									})}
								</span>
								<Button
									size="sm"
									disabled={first + 32 >= group.points.length}
									onclick={() => (pointStarts[start + i] = first + 32)}
								>
									{tr('Next points')}
								</Button>
							</div>
						{/if}
						{#each group.points.slice(first, first + 32) as point, j (j)}
							<div>
								<div class="row mono">
									<bdi>{point.glyph || '□'}</bdi>
									<strong>{point.code}</strong>
									{point.value} <code>{point.escape}</code>
								</div>
								<span class:marked={point.special}>{tr(point.label)}</span> · {tr(point.script)}
							</div>
						{/each}
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</Workspace>

<style>
	ol {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	li {
		border: 2px solid var(--line-strong);
		overflow-wrap: anywhere;
	}
	.special {
		border: 2px dashed var(--local);
	}
	.marked {
		color: var(--local);
		font-weight: 600;
	}
	bdi {
		font-size: var(--fs-20);
	}
	summary {
		min-height: 32px;
		cursor: pointer;
	}
</style>
