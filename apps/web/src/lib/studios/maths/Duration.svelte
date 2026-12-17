<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { durationTotal, elapsedText } from '@tiffin/tools/lib/duration';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { evaluate } from '../data/desk';
	import PrivateDownload from '../PrivateDownload.svelte';
	import Desk from './Desk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const example = '1:25:15.5\n+ 45min\n- 30s';
	let input = $state('');
	const answer = $derived(evaluate(() => durationTotal(input)));
</script>

<Desk {takeFiles} title="Add or subtract" output="Total duration" onreset={() => (input = '')}>
	<label>
		Durations
		<textarea
			class="input"
			autocomplete="off"
			spellcheck="false"
			rows="6"
			placeholder={example}
			bind:value={input}></textarea>
	</label>
	<p class="muted hint">
		Use H:MM:SS or M:SS, or a number with d, h, min, s, ms, us or ns. Use one duration per line or
		join them with + and −. Prefix a duration with − to subtract it.
	</p>
	<p class="muted hint">
		Up to 100 durations, with up to 9 decimal places and nanosecond precision.
	</p>
	{#snippet actions()}
		<Button onclick={() => (input = example)}>Try example</Button>
	{/snippet}
	{#snippet results()}
		{#if answer.result}
			{@const sum = answer.result}
			<p class="answer mono" role="status">{elapsedText(sum.total)}</p>
			<p class="muted hint">Hours : minutes : seconds, without wrapping at 24 hours.</p>
			<dl class="facts">
				<div>
					<dt>Total seconds</dt>
					<dd>{sum.seconds}</dd>
				</div>
				<div>
					<dt>ISO 8601 duration</dt>
					<dd class="mono">{sum.iso}</dd>
				</div>
			</dl>
			<div class="actions">
				<CopyButton label="Copy ISO duration" text={sum.iso} />
				{#key input}
					<PrivateDownload
						label="Download ISO text"
						file={makeFile('duration.txt', 'text/plain', sum.iso)}
					/>
				{/key}
			</div>
		{:else if input}
			<p role="alert">{answer.error}</p>
		{:else}
			<p>Enter elapsed times to see the sum. No dates or time zones are involved.</p>
		{/if}
	{/snippet}
</Desk>
