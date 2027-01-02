<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	interface Props {
		value: string;
		label: string;
		hint?: string;
		/** For the button that shows it. */
		password?: boolean;
		/** One that exists already, so the browser shouldn't suggest a new one. */
		known?: boolean;
	}
	let { value = $bindable(), label, hint, password, known }: Props = $props();
	const uid = $props.id();
	let visible = $state(false);
	const button = $derived(
		visible
			? password
				? tr('Hide password')
				: tr('Hide passphrase')
			: password
				? tr('Show password')
				: tr('Show passphrase')
	);
</script>

<div class="field">
	<label for={uid}>{label}</label>
	<div class="both">
		<input
			id={uid}
			class="input"
			dir="ltr"
			type={visible ? 'text' : 'password'}
			autocomplete={known ? 'off' : 'new-password'}
			autocapitalize="off"
			spellcheck="false"
			maxlength="1000"
			aria-describedby={hint ? `${uid}-hint` : undefined}
			bind:value
		/>
		<Button
			variant="ghost"
			icon={visible ? 'eye-off' : 'eye'}
			aria-label={button}
			title={button}
			onclick={() => (visible = !visible)}
		></Button>
	</div>
	{#if hint}<p id="{uid}-hint" class="hint">{hint}</p>{/if}
</div>

<style>
	.field {
		display: grid;
		gap: var(--s-1);
		min-width: 0;
	}
	.both {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--s-1);
	}
</style>
