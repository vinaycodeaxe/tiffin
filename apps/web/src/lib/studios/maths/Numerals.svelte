<script lang="ts">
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
		<h2 id="numerals-title">Roman & ordinals</h2>
		<Entry
			label="Number, Roman numeral or ordinal"
			placeholder="e.g. 42, XLII or 42nd"
			bind:value={input}
		/>
		<p class="hint muted">
			Use 1 to 3999, standard Roman numerals (IV, not IIII) or English ordinals. This input stays
			out of the page link.
		</p>
		<div class="actions">
			<Button variant="ghost" icon="rotate-ccw" onclick={() => (input = '')}>Reset</Button>
		</div>
	</section>
	<section class="card pane" aria-labelledby="formats-title">
		<h2 id="formats-title">Number formats</h2>
		{#if answer.result}
			{@const value = answer.result}
			<dl class="facts" aria-live="polite">
				<div>
					<dt>Decimal</dt>
					<dd>{value.number}</dd>
				</div>
				<div>
					<dt>Roman numeral</dt>
					<dd>{value.roman}</dd>
				</div>
				<div>
					<dt>Ordinal</dt>
					<dd>{value.ordinal}</dd>
				</div>
				<div>
					<dt>Scientific notation</dt>
					<dd>{value.number.toExponential()}</dd>
				</div>
				<div>
					<dt>In words</dt>
					<dd>{wordsInternational(value.number)}</dd>
				</div>
			</dl>
			<div class="actions">
				<CopyButton label="Copy Roman" text={value.roman} />
				<CopyButton label="Copy number" text={String(value.number)} />
				<CopyButton label="Copy ordinal" text={value.ordinal} />
			</div>
		{:else if input}
			<p role="alert">{answer.error}</p>
		{:else}
			<p>Enter any one form to convert to the others.</p>
		{/if}
	</section>
</DataDesk>
