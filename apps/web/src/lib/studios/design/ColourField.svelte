<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	let { label, value = $bindable() }: { label: string; value: string } = $props();
	const valid = $derived(/^#[0-9a-f]{6}$/i.test(value));
</script>

<div>
	{label}
	<span>
		<input
			type="color"
			aria-label={tr('Pick {label}', { label })}
			value={valid ? value : '#000000'}
			oninput={(e) => (value = e.currentTarget.value)}
		/>
		<input
			dir="ltr"
			class="input mono"
			aria-label="{label} HEX"
			maxlength="7"
			autocomplete="off"
			spellcheck="false"
			aria-invalid={!valid}
			bind:value
		/>
	</span>
</div>

<style>
	div {
		display: grid;
		min-width: 0;
		gap: var(--s-1);
		font-weight: 550;
	}
	span {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr);
		align-items: center;
		gap: var(--s-2);
	}
	input[type='color'] {
		padding: 2px;
		width: 44px;
		height: 44px;
		background: var(--tile);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		cursor: pointer;
	}
</style>
