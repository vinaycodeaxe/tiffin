<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatTime, parseTime } from '@tiffin/tools/lib/media-time';

	/** A time typed as text. It reports only times that make sense, and says what's wrong with the others. */
	let {
		label,
		value,
		max = Infinity,
		example = '1:05',
		format = formatTime,
		parse = (text: string) => {
			try {
				return parseTime(text);
			} catch {
				return null;
			}
		},
		disabled = false,
		onset
	}: {
		label: string;
		value: number;
		max?: number;
		example?: string;
		format?: (value: number) => string;
		parse?: (text: string) => number | null;
		disabled?: boolean;
		onset: (value: number) => void;
	} = $props();

	const id = $props.id();
	let typed = $state<string>();
	let wrong = $state(false);

	// A value set elsewhere, such as by a button beside the field, replaces what was being typed.
	$effect(() => {
		void value;
		typed = undefined;
		wrong = false;
	});

	function commit() {
		if (typed === undefined) return;
		const time = parse(typed);
		wrong = time === null || time > max;
		if (time === null || wrong) return;
		typed = undefined;
		onset(time);
	}
</script>

<div>
	<label>
		{label}
		<input
			class="input"
			type="text"
			autocomplete="off"
			spellcheck="false"
			dir="ltr"
			{disabled}
			value={typed ?? format(value)}
			aria-invalid={wrong || undefined}
			aria-describedby={wrong ? `${id}-wrong` : undefined}
			oninput={(e) => {
				typed = e.currentTarget.value;
				wrong = false;
			}}
			onchange={commit}
		/>
	</label>
	{#if wrong}
		<p id="{id}-wrong" role="alert">
			{Number.isFinite(max)
				? tr('Enter a time up to {max}, such as {example}.', { max: format(max), example })
				: tr('Enter a time such as {example}.', { example })}
		</p>
	{/if}
</div>

<style>
	div {
		min-width: 0;
	}
	input {
		font-variant-numeric: tabular-nums;
	}
	p {
		margin-top: var(--s-1);
	}
</style>
