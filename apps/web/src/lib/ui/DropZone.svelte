<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { keepFocus } from '#lib/focus.js';
	import { keys } from '#lib/keys.svelte.js';
	import type { Snippet } from 'svelte';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Icon from './Icon.svelte';
	import Button from './Button.svelte';

	interface Props {
		onfiles: (files: File[], flattenedFolder?: boolean) => void;
		/** For exact selections, reject folders and excess files rather than flattening or truncating. */
		onreject?: (message: string) => void;
		/** Discard a previous result before a replacement picker opens, even if it is cancelled. */
		onchoose?: () => void;
		accept?: string[];
		multiple?: boolean;
		/** `more`: beside files that are there already. One row on phones. */
		variant?: 'hero' | 'compact' | 'more';
		title?: string;
		hint?: string;
		/** Listen for a paste anywhere on the page. */
		paste?: boolean;
		/** Its number, where adding files is one of the page's steps. */
		step?: number;
		/** What the button says, instead of “Choose files”. */
		action?: string;
		/** Whether it's the page's main button. In a hero it is, unless something else comes next. */
		main?: boolean;
		/** Offers “Try a sample” next to it. */
		onsample?: () => void;
		/** Folder-aware studios need the original entries, including read errors. */
		ontransfer?: (data: DataTransfer) => void;
		/** Custom drop surface with the same file picker, drag and paste handling. */
		children?: Snippet<[choose: () => void]>;
		alternate?: Snippet;
	}

	let {
		onfiles,
		onreject,
		onchoose,
		accept = [],
		multiple = true,
		variant = 'compact',
		title,
		hint,
		paste = false,
		step,
		action,
		main,
		onsample,
		ontransfer,
		children,
		alternate
	}: Props = $props();
	/** What else works here with a mouse and a keyboard. Touch screens can only choose. */
	const ways = $derived.by(() => {
		const combo = keys.combo('V');
		if (!combo) return '';
		return paste ? tr('Drop here or paste with {keys}', { keys: combo }) : tr('Drop or choose');
	});

	let over = $state(false);
	let plop = $state(false);
	let depth = 0;
	let input: HTMLInputElement | undefined = $state();
	let zone: HTMLElement | undefined = $state();

	// The button is often another one once there's a file. Keep the keyboard on it.
	$effect.pre(() => {
		void [variant, children, alternate, onsample];
		if (zone?.contains(document.activeElement)) void keepFocus(() => zone?.querySelector('button'));
	});

	const acceptAttr = $derived(accept.filter((a) => a !== '*/*').join(','));
	const choose = () => {
		onchoose?.();
		input?.click();
	};

	async function readEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
		if (entry.isFile) {
			await new Promise<void>((res) =>
				(entry as FileSystemFileEntry).file(
					(f) => (out.push(f), res()),
					() => res()
				)
			);
		} else if (entry.isDirectory) {
			const reader = (entry as FileSystemDirectoryEntry).createReader();
			for (;;) {
				const batch = await new Promise<FileSystemEntry[]>((res) =>
					reader.readEntries(res, () => res([]))
				);
				if (!batch.length) break;
				for (const e of batch) if (!e.name.startsWith('.')) await readEntry(e, out);
			}
		}
	}

	async function fromDataTransfer(dt: DataTransfer) {
		const items = [...(dt.items ?? [])].filter((item) => item.kind === 'file');
		const entries = items
			.map((i) => i.webkitGetAsEntry?.())
			.filter((e): e is FileSystemEntry => !!e);
		if (entries.some((e) => e.isDirectory)) {
			if (onreject) return onreject('Drop individual files, not a folder.');
			const out: File[] = [];
			for (const e of entries) await readEntry(e, out);
			if (!out.length) {
				toasts.show({
					kind: 'error',
					title: 'No readable files in this folder',
					body: 'For hidden entries or subfolders, open a file tool and choose the folder there.'
				});
				return;
			}
			deliver(out, true);
		} else {
			if (dt.files.length < items.length) {
				const message = uiLabel('Could not read every file. Choose the files again.');
				if (onreject) onreject(message);
				else toasts.show({ kind: 'error', title: message });
				return;
			}
			deliver([...dt.files]);
		}
	}

	function deliver(files: File[], flattenedFolder = false) {
		if (!files.length) return onreject?.('No files were received. Choose the files again.');
		if (!multiple && onreject && files.length !== 1)
			return onreject('Choose just one file at a time.');
		plop = true;
		setTimeout(() => (plop = false), 420);
		onfiles(multiple ? files : files.slice(0, 1), flattenedFolder);
	}

	async function ondrop(e: DragEvent) {
		e.preventDefault();
		over = false;
		depth = 0;
		if (!e.dataTransfer) return;
		if (ontransfer) return ontransfer(e.dataTransfer);
		await fromDataTransfer(e.dataTransfer);
	}

	function onpaste(e: ClipboardEvent) {
		const target = e.target;
		if (
			target instanceof HTMLElement &&
			(target.closest('input, textarea, [contenteditable]') || target.isContentEditable)
		)
			return;
		const data = e.clipboardData;
		if (!data?.files.length) return;
		e.preventDefault();
		if (ontransfer) return ontransfer(data);
		if (onreject) return void fromDataTransfer(data);
		deliver(
			[...data.files].map((f, i) =>
				f.name === 'image.png'
					? new File([f], `pasted-${Date.now()}-${i}.png`, { type: f.type })
					: f
			)
		);
	}

	$effect(() => {
		if (!paste) return;
		addEventListener('paste', onpaste);
		return () => removeEventListener('paste', onpaste);
	});
</script>

<div
	class="drop {variant}"
	class:compact={variant === 'more'}
	class:over
	class:plop
	role="region"
	aria-label={title ?? tr('File drop zone')}
	ondragenter={(e) => {
		e.preventDefault();
		depth++;
		over = true;
	}}
	ondragover={(e) => e.preventDefault()}
	ondragleave={() => {
		depth = Math.max(0, depth - 1);
		if (!depth) over = false;
	}}
	{ondrop}
	bind:this={zone}
>
	{#if children}
		{@render children(choose)}
	{:else}
		<div class="inner" class:paired={!!alternate}>
			<div class="glyph" aria-hidden="true">
				<Icon name="upload" size={variant === 'hero' ? 28 : 22} />
			</div>
			<div class="text">
				<p class="title">
					{#if step}<span class="step-n" aria-hidden="true">{step}</span>{/if}
					{title ?? (over ? tr('Drop to add') : tr('Drop files here'))}
				</p>
				{#if hint}<p class="hint">{hint}</p>{/if}
				{#if !hint || variant === 'hero'}<p class="hint ways">{ways}</p>{/if}
			</div>
			{#snippet picker()}
				<Button
					variant={(main ?? variant === 'hero') ? 'primary' : 'secondary'}
					size={variant === 'hero' ? 'lg' : 'md'}
					icon="folder-open"
					onclick={choose}
				>
					{action ?? tr('Choose files')}
				</Button>
			{/snippet}
			{#if alternate || onsample}
				<div class="choices">
					{@render picker()}
					{#if onsample}
						<Button size={variant === 'hero' ? 'lg' : 'md'} icon="play" onclick={onsample}>
							{tr('Try a sample')}
						</Button>
					{/if}
					{@render alternate?.()}
				</div>
			{:else}
				{@render picker()}
			{/if}
		</div>
	{/if}
	<input
		bind:this={input}
		class="visually-hidden"
		type="file"
		accept={acceptAttr || undefined}
		{multiple}
		tabindex="-1"
		aria-hidden="true"
		onchange={(e) => {
			const el = e.currentTarget;
			deliver([...(el.files ?? [])]);
			el.value = '';
		}}
	/>
</div>

<style>
	.drop {
		position: relative;
		border: 1.5px dashed var(--line-strong);
		border-radius: var(--r-sheet);
		background-color: var(--surface);
		background-image:
			linear-gradient(var(--grid) 1px, transparent 1px),
			linear-gradient(90deg, var(--grid) 1px, transparent 1px);
		background-size: 24px 24px;
		transition:
			border-color var(--t-state) var(--ease),
			box-shadow var(--t-state) var(--ease),
			transform var(--t-panel) var(--ease-spring),
			background-color var(--t-state) var(--ease);
	}
	.inner {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		padding: var(--s-5);
	}
	.hero .inner {
		flex-direction: column;
		text-align: center;
		padding: clamp(28px, 6vw, 56px) var(--s-5);
		gap: var(--s-5);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--s-2);
	}
	.compact .text {
		flex: 1;
		min-width: 0;
	}
	.glyph {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		flex: none;
		border-radius: 14px;
		background: var(--primary-soft);
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent);
	}
	.hero .glyph {
		width: 64px;
		height: 64px;
		border-radius: 18px;
	}
	.title {
		font-weight: 650;
		font-size: var(--fs-16);
	}
	.hero .title {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--s-2);
		font-size: var(--fs-20);
	}
	.hint {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	/* Filled in once the page knows the platform's keys: keep its line. */
	.ways {
		min-block-size: 1.5em;
	}
	@media (hover: none) and (pointer: coarse) {
		.ways {
			display: none;
		}
	}
	/* Phones have nothing to drop: the button is what matters, so it comes first and full width. */
	@media (width < 600px) {
		.hero .inner {
			align-items: stretch;
			gap: var(--s-3);
			padding: var(--s-4);
		}
		.hero .glyph {
			display: none;
		}
		.hero .title {
			font-size: var(--fs-16);
		}
		.hero .inner :global(.btn) {
			inline-size: 100%;
		}
	}
	/* A card around it has room of its own. */
	@media (width >= 600px) {
		:global(.card) .hero .inner {
			gap: var(--s-4);
			padding: var(--s-5) var(--s-4);
		}
	}
	/* The main button turns quiet when something else comes next. Fading its text and background together loses
	   contrast. */
	.inner :global(.btn) {
		transition-property: transform, border-color, box-shadow;
	}
	.over {
		border-color: var(--accent);
		box-shadow: var(--glow);
		transform: scale(1.01);
		background-color: color-mix(in srgb, var(--surface) 92%, var(--accent));
	}
	.plop {
		animation: plop 420ms var(--ease-spring);
	}
	@keyframes plop {
		0% {
			transform: scale(1.012);
		}
		40% {
			transform: scale(0.985);
		}
		100% {
			transform: scale(1);
		}
	}
	/* Size to the drop zone's own width, so narrow sidebars stack too (not just narrow screens). */
	.compact {
		container-type: inline-size;
	}
	@container (max-width: 460px) {
		.compact .inner {
			flex-wrap: wrap;
			gap: var(--s-3);
			padding: var(--s-4);
		}
		.compact .text {
			flex-basis: calc(100% - 64px);
		}
	}
	@container (max-width: 320px) {
		.compact .inner {
			flex-direction: column;
			text-align: center;
		}
		.compact .text {
			flex-basis: auto;
		}
	}
	@media (width < 600px) {
		.more {
			border-radius: var(--r-tile);
		}
		.more .inner {
			flex-flow: row;
			gap: var(--s-2);
			padding-block: 3px;
			padding-inline: var(--s-3) 3px;
			text-align: start;
		}
		.more :is(.glyph, .hint) {
			display: none;
		}
		.more .title {
			font-size: var(--fs-14);
		}
		.more .inner > :global(.btn) {
			flex: none;
			max-inline-size: 65%;
		}
	}
	:global([data-calm='true']) .plop {
		animation: none;
	}
</style>
