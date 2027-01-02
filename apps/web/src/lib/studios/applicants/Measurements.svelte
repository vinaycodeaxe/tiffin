<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { canShrink, report, type Rule, type Preset } from '@tiffin/tools/lib/application';
	import { kbReview } from '@tiffin/tools/lib/byte-limits';
	import Icon from '#lib/ui/Icon.svelte';
	import type { CheckedFile } from './check';
	import { previewUrl } from './pdf';

	let {
		checked,
		rule,
		preset,
		title
	}: { checked: CheckedFile; rule: Rule; preset: Preset; title: string } = $props();
	const checks = $derived(report(rule, checked.reading, preset, tr, language.current));
	const pdf = $derived(checked.reading.format === 'pdf');
	const names = { pass: 'Meets checked limits', review: 'Review manually', fail: 'Needs a fix' };
	const icons = { pass: 'check', review: 'info', fail: 'x' };
</script>

<section aria-label={title}>
	<div class="caption">
		<h4>{title}{pdf ? ' ' + tr('· Page 1') : ''}</h4>
		<strong class={checks.result}>{tr(names[checks.result])}</strong>
	</div>
	<img
		{@attach previewUrl(checked.preview)}
		alt="{title}{pdf ? tr(', first PDF page') : ' ' + tr('image')}"
		class:pdf
	/>
	<table>
		<thead>
			<tr>
				<th scope="col">{tr('Check')}</th><th scope="col">{tr('Actual')}</th><th scope="col">
					{tr('Required')}
				</th>
			</tr>
		</thead>
		<tbody>
			{#each checks.rows as row (row.label)}
				<tr>
					<th scope="row">{tr(row.label)}</th>
					<td class={row.verdict}>
						<Icon name={icons[row.verdict]} size={14} /><span class="visually-hidden">
							{row.verdict === 'pass' ? tr('Pass') : tr(names[row.verdict])}:
						</span><bdi>{row.actual}</bdi>
					</td>
					<td>{row.required}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	{#if checks.rows.some((row) => row.label === 'Size' && row.verdict === 'review')}
		<p class="review">{tr(kbReview)}</p>
	{/if}
	{#if checks.rows.some((row) => row.label === 'Pages' && row.verdict === 'fail')}
		<p class="review">
			{tr('Compression cannot change the page count. Export the required pages from the original.')}
		</p>
	{/if}
	{#if checked.reading.format === 'pdf' && checked.reading.signed}
		<p class="review">
			{canShrink(checked.reading, checks.rows)
				? tr(
						'This PDF is digitally signed. In the smaller copy, the signature can’t be verified any more. Keep the original, too.'
					)
				: tr(
						'Digital signature detected. Check only: rewriting may invalidate the signature. Keep the original.'
					)}
		</p>
	{:else if checked.reading.format !== 'pdf' && (checked.reading.width < (rule.minWidth ?? 0) || checked.reading.height < (rule.minHeight ?? 0) || checked.reading.bytes < (rule.minKB ?? 0) * 1000)}
		<p class="review">
			{tr('Try a higher-resolution source. Stretching or padding cannot recover missing detail.')}
		</p>
	{/if}
</section>

<style>
	section {
		display: grid;
		align-content: start;
		gap: var(--s-2);
		font-size: var(--fs-14);
		min-width: 0;
	}
	.caption {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px;
	}
	img {
		width: 100%;
		height: 172px;
		object-fit: contain;
		background: var(--tile);
		border-radius: var(--r-input);
	}
	img.pdf {
		height: 300px;
	}
	table {
		border-collapse: collapse;
		table-layout: fixed;
		width: 100%;
		overflow-wrap: anywhere;
	}
	th,
	td {
		text-align: start;
		vertical-align: top;
		border-bottom: 1px solid var(--line);
		padding: 7px 4px;
	}
	th {
		font-weight: 500;
		color: var(--muted);
	}
	th:first-child {
		width: 26%;
	}
	td :global(svg) {
		display: inline-block;
		margin-inline-end: 3px;
		vertical-align: middle;
	}
	.review {
		color: var(--warning);
	}
	.fail {
		color: var(--danger);
	}
	strong.pass,
	td.pass :global(svg) {
		color: var(--success);
	}
</style>
