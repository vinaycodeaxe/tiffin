<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { numberForms, wordsInternational } from '@tiffin/tools/lib/numwords';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { evaluate } from '../data/desk';
	import Entry from './Entry.svelte';

	let input = $state('');
	const answer = $derived(evaluate(() => numberForms(input)));
</script>

<DataDesk>
	<section class="card pane" aria-labelledby="numerals-title">
		<h2 id="numerals-title">{tr('Roman & ordinals')}</h2>
		<Entry
			label={tr('Number, Roman numeral or ordinal')}
			placeholder={tr('e.g. 42, XLII or 42nd')}
			bind:value={input}
		/>
		<p class="hint muted">
			{tr(
				'Use 1 to 3999, standard Roman numerals (IV, not IIII) or English ordinals. This input stays out of the page link.'
			)}
		</p>
		<div class="actions">
			<Button variant="ghost" icon="rotate-ccw" onclick={() => (input = '')}>{tr('Reset')}</Button>
		</div>
	</section>
	<section class="card pane" aria-labelledby="formats-title">
		<h2 id="formats-title">{tr('Number formats')}</h2>
		{#if answer.result}
			{@const value = answer.result}
			<dl class="facts" aria-live="polite">
				<div>
					<dt>{tr('Decimal')}</dt>
					<dd>{value.number}</dd>
				</div>
				<div>
					<dt>{tr('Roman numeral')}</dt>
					<dd>{value.roman}</dd>
				</div>
				<div>
					<dt>{tr('Ordinal')}</dt>
					<dd>{value.ordinal}</dd>
				</div>
				<div>
					<dt>{tr('Scientific notation')}</dt>
					<dd>{value.number.toExponential()}</dd>
				</div>
				<div>
					<dt>{tr('In words')}</dt>
					<dd>{wordsInternational(value.number)}</dd>
				</div>
			</dl>
			<div class="actions">
				<CopyButton label={tr('Copy Roman')} text={value.roman} />
				<CopyButton label={tr('Copy number')} text={String(value.number)} />
				<CopyButton label={tr('Copy ordinal')} text={value.ordinal} />
			</div>
		{:else if input}
			<p role="alert">{tr(answer.error)}</p>
		{:else}
			<p>{tr('Enter any one form to convert to the others.')}</p>
		{/if}
	</section>
</DataDesk>
