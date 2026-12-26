<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { BIODATA_LIMITS, type BiodataField } from '@tiffin/tools/lib/biodata';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Menu from '#lib/ui/Menu.svelte';

	/** A field with its name, which can be changed too. */
	interface Props {
		field: BiodataField;
		/** The language that the usual names are in. */
		lang: string;
		up: boolean;
		down: boolean;
		onmove: (by: 1 | -1) => void;
		onremove: (name: string) => void;
	}
	let { field = $bindable(), lang, up, down, onmove, onremove }: Props = $props();
	const { id } = untrack(() => field);
	/** Answers that are often longer than a line. */
	const LONG = ['', 'about', 'hopes', 'address', 'siblings'];
	let renaming = $state(untrack(() => !field.key && !field.label));
	let input = $state<HTMLInputElement>();
	const name = $derived(field.label.trim() || tr('Your own field'));

	async function rename() {
		renaming = true;
		await tick();
		input?.select();
	}

	/** An own field keeps its name box open while it has no name. */
	const renamed = () => (renaming = !field.label.trim());

	async function move(event: MouseEvent, by: 1 | -1) {
		const button = event.currentTarget as HTMLButtonElement;
		onmove(by);
		await tick();
		const other = by < 0 ? button.nextElementSibling : button.previousElementSibling;
		(button.disabled ? (other as HTMLElement | null) : button)?.focus();
	}
</script>

<div class="field">
	{#if renaming}
		<input
			class="input name"
			id="{id}-name"
			dir="auto"
			aria-label={tr('Field name')}
			placeholder={tr('Field name')}
			maxlength={BIODATA_LIMITS.label}
			autocomplete="off"
			bind:this={input}
			bind:value={field.label}
			onblur={renamed}
			onkeydown={(e) => {
				if (e.key !== 'Enter' && e.key !== 'Escape') return;
				e.preventDefault();
				document.getElementById(id)?.focus();
			}}
		/>
	{:else}
		<label class="name" for={id}><bdi {lang}>{name}</bdi></label>
	{/if}
	{#if LONG.includes(field.key)}
		<textarea
			class="input value"
			{id}
			dir="auto"
			rows="2"
			aria-label={renaming ? name : undefined}
			maxlength={BIODATA_LIMITS.value}
			autocomplete="off"
			bind:value={field.value}></textarea>
	{:else}
		<input
			class="input value"
			{id}
			dir="auto"
			aria-label={renaming ? name : undefined}
			maxlength={BIODATA_LIMITS.value}
			autocomplete="off"
			bind:value={field.value}
		/>
	{/if}
	<div class="menu">
		<Menu label={tr('Options for {name}', { name })}>
			<Button variant="ghost" icon="pencil" onclick={rename}>{tr('Rename')}</Button>
			<Button
				variant="ghost"
				icon="arrow-up"
				disabled={!up}
				onclick={(e: MouseEvent) => move(e, -1)}
			>
				{tr('Move up')}
			</Button>
			<Button
				variant="ghost"
				icon="arrow-down"
				disabled={!down}
				onclick={(e: MouseEvent) => move(e, 1)}
			>
				{tr('Move down')}
			</Button>
			<Button variant="ghost" icon="trash" onclick={() => onremove(name)}>{tr('Remove')}</Button>
		</Menu>
	</div>
</div>

<style>
	/* The name and its menu over the value, or all three in a row where there's room. */
	.field {
		display: grid;
		grid-template: 'name menu' auto 'value value' auto / minmax(0, 1fr) auto;
		align-items: center;
		gap: 0 var(--s-2);
	}
	.name {
		grid-area: name;
	}
	.value {
		grid-area: value;
	}
	.menu {
		grid-area: menu;
	}
	@media (width >= 520px) {
		.field {
			grid-template: 'name value menu' auto / minmax(110px, 32%) minmax(0, 1fr) auto;
			align-items: start;
		}
		label.name {
			padding-block-start: 10px;
			line-height: 1.4;
		}
	}
</style>
