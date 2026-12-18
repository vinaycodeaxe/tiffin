<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { untrack } from 'svelte';
	import { compactIndian, formatNumber, parseAmount } from '@tiffin/tools/lib/money';

	interface Props {
		id: string;
		label: string;
		/** NaN while the box is empty or unreadable. */
		value: number;
		/** Shown before the number (e.g. ₹); the label should still name the unit. */
		prefix?: string;
		/** Shown after the number (e.g. %, years). */
		suffix?: string;
		min?: number;
		max?: number;
		step?: number;
		/** Add a slider (handy on phones) over this range (defaults to min–max). */
		slider?: boolean;
		sliderMin?: number;
		sliderMax?: number;
		/** Spell large amounts as lakh/crore under the box. */
		lakh?: boolean;
		help?: string;
		decimals?: number;
	}

	let {
		id,
		label,
		value = $bindable(),
		prefix,
		suffix,
		min,
		max,
		step = 1,
		slider = false,
		sliderMin,
		sliderMax,
		lakh = false,
		help,
		decimals = 2
	}: Props = $props();

	const lo = $derived(sliderMin ?? min);
	const hi = $derived(sliderMax ?? max);

	const show = (v: number) => (Number.isFinite(v) ? formatNumber(v, 'en-IN', decimals) : '');
	let text = $state(untrack(() => show(value)));

	// Follow changes made elsewhere (slider, reset, shared link) without fighting the user's typing.
	$effect(() => {
		const v = value;
		const typed = untrack(() => parseAmount(text));
		if (typed === null ? Number.isFinite(v) : typed !== v) text = show(v);
	});

	const invalid = $derived(text.trim() !== '' && parseAmount(text) === null);
	const outOfRange = $derived(
		Number.isFinite(value) &&
			((min !== undefined && value < min) || (max !== undefined && value > max))
	);

	function oninput(e: Event & { currentTarget: HTMLInputElement }) {
		text = e.currentTarget.value;
		value = parseAmount(text) ?? Number.NaN;
	}

	const sliderValue = $derived(
		Number.isFinite(value) ? Math.min(hi ?? value, Math.max(lo ?? value, value)) : (lo ?? 0)
	);
</script>

<div class="field">
	<label class="label" for={id}>{label}</label>
	<div class="box" class:bad={invalid || outOfRange}>
		{#if prefix}<span class="affix" aria-hidden="true">{prefix}</span>{/if}
		<input
			dir="ltr"
			{id}
			class="num mono"
			type="text"
			inputmode="decimal"
			autocomplete="off"
			spellcheck="false"
			value={text}
			{oninput}
			aria-invalid={invalid || outOfRange || undefined}
			aria-describedby="{id}-hint"
		/>
		{#if suffix}<span class="affix" aria-hidden="true">{suffix}</span>{/if}
	</div>
	{#if slider && lo !== undefined && hi !== undefined}
		<input
			class="slider no-print"
			type="range"
			min={lo}
			max={hi}
			{step}
			value={sliderValue}
			oninput={(e) => (value = Number(e.currentTarget.value))}
			aria-label={tr('{label} (slider)', { label })}
		/>
	{/if}
	<p class="hint" id="{id}-hint" class:err={invalid || outOfRange}>
		{#if invalid}
			{tr('Type a number, e.g. 5,00,000 or 50 lakh.')}
		{:else if outOfRange}
			{tr('Use a value from {min} to {max}.', {
				min: formatNumber(min ?? -Infinity),
				max: formatNumber(max ?? Infinity)
			})}
		{:else if lakh && Number.isFinite(value) && Math.abs(value) >= 1e5}
			= {compactIndian(value, 2, tr)}
		{:else if help}
			{help}
		{/if}
	</p>
</div>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.box {
		display: flex;
		align-items: center;
		min-height: 44px;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		transition:
			border-color var(--t-micro) var(--ease),
			box-shadow var(--t-micro) var(--ease);
	}
	.box:focus-within {
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	.box.bad {
		border-color: var(--danger);
	}
	.num {
		flex: 1;
		min-width: 0;
		min-height: 42px;
		padding: 0 12px;
		border: 0;
		background: transparent;
		font-size: var(--fs-16);
		outline: none;
	}
	.affix {
		padding: 0 12px;
		color: var(--muted);
		font-weight: 600;
	}
	.affix:first-child {
		padding-inline-end: 0;
	}
	.num + .affix {
		padding-inline-start: 0;
	}
	.slider {
		width: 100%;
		min-height: 28px;
		accent-color: var(--primary);
	}
	.hint {
		min-height: 1.2em;
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.hint.err {
		color: var(--danger);
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		/* The box is the input plus its border. */
		.box {
			min-height: 46px;
		}
		.num {
			min-height: 44px;
		}
		/* A taller hit area; the track stays thin. */
		.slider {
			min-height: 44px;
		}
	}
</style>
