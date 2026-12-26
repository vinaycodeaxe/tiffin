<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Menu from '#lib/ui/Menu.svelte';

	/** A part of the form that opens and closes. Some can be renamed, moved, hidden and removed. */
	interface Props {
		id: string;
		name: string;
		open?: boolean;
		/** What it's called while its own name is empty. */
		unnamed?: string;
		most?: number;
		hidden?: boolean;
		/** Whether it can go up and down. */
		up?: boolean;
		down?: boolean;
		onmove?: (by: 1 | -1) => void;
		onremove?: () => void;
		children: Snippet;
	}
	let {
		id,
		name = $bindable(),
		open = $bindable(),
		unnamed = '',
		most,
		hidden = $bindable(false),
		up = false,
		down = false,
		onmove,
		onremove,
		children
	}: Props = $props();
	let renaming = $state(false);
	/** Once it was open, it keeps what's in it, such as the photo that a part was cut from. */
	let seen = $state(false);
	$effect.pre(() => {
		if (open) seen = true;
	});
	let input = $state<HTMLInputElement>();
	const shown = $derived(name.trim() || unnamed);

	async function rename() {
		renaming = true;
		await tick();
		input?.select();
	}

	async function renamed() {
		renaming = false;
		await tick();
		document.getElementById(id)?.focus();
	}

	/** Moving the part in the page takes the focus away from the button, so it's put back. */
	async function move(event: MouseEvent, by: 1 | -1) {
		const button = event.currentTarget as HTMLButtonElement;
		onmove?.(by);
		await tick();
		const other = by < 0 ? button.nextElementSibling : button.previousElementSibling;
		(button.disabled ? (other as HTMLElement | null) : button)?.focus();
	}
</script>

<section class="card" class:off={hidden} aria-labelledby={id}>
	<header>
		{#if renaming}
			<input
				class="input"
				dir="auto"
				aria-label={tr('Rename')}
				maxlength={most}
				autocomplete="off"
				bind:this={input}
				bind:value={name}
				onblur={() => (renaming = false)}
				onkeydown={(e) => {
					if (e.key !== 'Enter' && e.key !== 'Escape') return;
					e.preventDefault();
					void renamed();
				}}
			/>
		{:else}
			<h2>
				<button
					type="button"
					{id}
					aria-expanded={!!open}
					aria-controls="{id}-body"
					onclick={() => (open = !open)}
				>
					<span class="chevron" class:open><Icon name="chevron-down" size={20} /></span>
					<bdi>{shown}</bdi>
					{#if hidden}<Icon name="eye-off" size={18} label={tr('Hidden')} />{/if}
				</button>
			</h2>
		{/if}
		{#if onmove || onremove}
			<Menu label={tr('Options for {name}', { name: shown })}>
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
				<Button
					variant="ghost"
					icon={hidden ? 'eye' : 'eye-off'}
					onclick={() => (hidden = !hidden)}
				>
					{hidden ? tr('Show') : tr('Hide')}
				</Button>
				<Button variant="ghost" icon="trash" onclick={onremove}>{tr('Remove')}</Button>
			</Menu>
		{/if}
	</header>
	<div class="body fields" id="{id}-body" hidden={!open}>
		{#if seen}{@render children()}{/if}
	</div>
</section>

<style>
	header {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--s-1);
		padding-inline-end: var(--s-2);
	}
	header .input {
		margin-block: 6px;
		margin-inline-start: var(--s-2);
	}
	.card > header h2 {
		min-inline-size: 0;
		font-size: var(--fs-16);
	}
	h2 button {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		inline-size: 100%;
		min-block-size: 56px;
		padding: var(--s-2) var(--s-2) var(--s-2) var(--s-3);
		border: 0;
		border-radius: var(--r-tile);
		background: transparent;
		font-weight: 650;
		text-align: start;
		cursor: pointer;
	}
	h2 button:hover {
		background: var(--tile);
	}
	h2 bdi {
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	h2 :global(svg) {
		flex: none;
		color: var(--muted);
	}
	.chevron {
		rotate: -90deg;
		transition: rotate var(--t-micro) var(--ease);
	}
	:global([dir='rtl']) .chevron:not(.open) {
		rotate: 90deg;
	}
	.chevron.open {
		rotate: none;
	}
	.off h2 bdi {
		color: var(--muted);
	}
	.body {
		padding: 0 clamp(14px, 2.5vw, 20px) clamp(14px, 2.5vw, 20px);
	}
	.body[hidden] {
		display: none;
	}
</style>
