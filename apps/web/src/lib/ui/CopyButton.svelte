<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from './Button.svelte';
	import { toasts } from '#lib/stores/toasts.svelte.js';

	interface Props {
		text: string | (() => string);
		label?: string;
		size?: 'sm' | 'md' | 'lg';
		variant?: 'primary' | 'secondary' | 'ghost';
		/** Accessible name when the visible label is ambiguous (e.g. "HEX" in a list). */
		ariaLabel?: string;
	}

	let { text, label = 'Copy', size = 'sm', variant = 'secondary', ariaLabel }: Props = $props();
	let done = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		const value = typeof text === 'function' ? text() : text;
		if (!value) return;
		try {
			await navigator.clipboard.writeText(value);
			done = true;
			clearTimeout(timer);
			timer = setTimeout(() => (done = false), 1600);
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't copy",
				body: 'Your browser blocked clipboard access — select the text and copy it manually.'
			});
		}
	}
</script>

<Button
	{size}
	{variant}
	icon={done ? 'check' : 'copy'}
	onclick={copy}
	disabled={typeof text === 'string' && !text}
	aria-label={ariaLabel}
>
	{done ? tr('Copied') : tr(label)}
</Button>
<span class="visually-hidden" aria-live="polite">{done ? tr('Copied to clipboard') : ''}</span>
