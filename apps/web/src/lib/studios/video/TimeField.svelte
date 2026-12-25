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
		live = false,
		disabled = false,
		onset
	}: {
		label: string;
		value: number;
		max?: number;
		example?: string;
		format?: (value: number) => string;
		parse?: (text: string) => number | null;
		/** Report times while they are typed. Otherwise only when the field is left. */
		live?: boolean;
		disabled?: boolean;
		onset: (value: number) => void;
	} = $props();

	const id = $props.id();
	let typed = $state<string>();
	let wrong = $state(false);

	let reported: number | undefined;

	// A value set elsewhere, such as by a button beside the field, replaces what was being typed.
	$effect(() => {
		if (value === reported) return;
		typed = undefined;
		wrong = false;
	});

	function report() {
		const time = typed === undefined ? null : parse(typed);
		if (time === null || time > max) return false;
		reported = time;
		if (time !== value) onset(time);
		return true;
	}

	function leave() {
		if (typed === undefined) return;
		wrong = !report();
		if (!wrong) typed = reported = undefined;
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
				if (live) report();
			}}
			onchange={leave}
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
