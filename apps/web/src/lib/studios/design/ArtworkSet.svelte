<script lang="ts">
	import { phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';

	import { setMB as maxMB } from '@tiffin/tools/lib/still-limits';
	import { openStill } from '@tiffin/tools/lib/stills';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import { getDevice } from '#lib/engine/executor.js';
	import { holdFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import {
		eachLimit,
		problem,
		thumbnail,
		type Artwork,
		type Intake
	} from '../publishing/stills.svelte.js';

	let {
		takeFiles,
		accept,
		maxFiles,
		children
	}: Intake & {
		maxFiles: number;
		children: Snippet<[items: Artwork[]]>;
	} = $props();
	let items = $state.raw<Artwork[]>([]);
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	const side = 256;

	function cancel() {
		job?.abort();
		job = undefined;
		status = 'Cancelled. No new images added.';
	}

	function clear() {
		cancel();
		items = [];
		error = status = '';
	}

	function move(i: number, to: number) {
		const next = items.slice();
		next.splice(i, 1);
		next.splice(to, 0, items[i]!);
		items = next;
		status = phrase('Moved image {index} to {value}.', { index: i + 1, value: to + 1 });
	}

	async function add(list: (File | TFile)[]) {
		if (job) return;
		error = status = '';
		const bytes =
			items.reduce((n, item) => n + item.file.blob.size, 0) +
			list.reduce((n, f) => n + ('blob' in f ? f.blob.size : f.size), 0);
		if (!list.length || items.length + list.length > maxFiles || bytes > maxMB * 1e6) {
			error = phrase('Choose up to {maxFiles} images and {maxMB} MB total. No images added.', {
				maxFiles,
				maxMB
			});
			return;
		}
		const { signal } = (job = new AbortController());
		const added: Artwork[] = [];
		try {
			for (const input of list) {
				status = phrase('Opening image {value} of {count}…', {
					value: added.length + 1,
					count: list.length
				});
				const { file, image, width, height } = await openStill(input, getDevice(), signal, {
					side: side * 2
				});
				try {
					const thumb = await thumbnail(image, side);
					throwIfAborted(signal);
					added.push({ file, thumb, name: file.name, width, height });
				} finally {
					image.close();
				}
			}
			items = [...items, ...added];
			status = '';
		} catch (e) {
			if (!signal.aborted) {
				status = '';
				error = phrase('Image {value}: {value2} No new images added.', {
					value: added.length + 1,
					value2: phrase(problem(e, 'Could not open this image.'))
				});
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void add(files);
		return clear;
	});
</script>

<!-- The drop area is away while images open. -->
<div class="fields" {@attach holdFocus()}>
	{#if !job}
		<DropZone
			{accept}
			paste
			variant={items.length ? 'compact' : 'hero'}
			title={tr('Add images')}
			hint={tr('Up to {maxFiles} images · {maxMB} MB combined · Not saved to your shelf', {
				maxFiles,
				maxMB
			})}
			onfiles={add}
			onreject={(message: string) => {
				error = message;
				status = '';
			}}
		/>
	{/if}
	<p class="hint">{tr('JPEG, PNG or WebP')} · {eachLimit()}</p>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if items.length || status || error}
		<div class="row">
			<p role="status">
				{status ? tr(status) : items.length ? `${tr('Selected images')}: ${items.length}` : ''}
			</p>
			{#if job}<Button onclick={cancel}>{tr('Cancel')}</Button>{/if}
			{#if items.length || error}
				<Button icon="trash" onclick={clear}>{tr('Clear all')}</Button>
			{/if}
		</div>
	{/if}
</div>
{#if items.length && !job}
	{#key items}
		{@render children(items)}
	{/key}
	<section class="card panel" aria-label={tr('Selected images')}>
		<h2>{tr('Image order')}</h2>
		<ol>
			{#each items as item, i (item)}
				<li>
					<FileThumb file={item.thumb} />
					<span>
						{i + 1}. <bdi>{item.name}</bdi><br /><small>
							{tr('{width} × {height} px', { width: item.width, height: item.height })}
						</small>
					</span>
					<div class="row">
						<Button
							size="sm"
							icon="arrow-up"
							disabled={!i}
							aria-label={tr('Move image {index} up', { index: i + 1 })}
							onclick={() => move(i, i - 1)}
						/>
						<Button
							size="sm"
							icon="arrow-down"
							disabled={i === items.length - 1}
							aria-label={tr('Move image {index} down', { index: i + 1 })}
							onclick={() => move(i, i + 1)}
						/>
						<Button
							size="sm"
							icon="x"
							aria-label={tr('Remove image {index}', { index: i + 1 })}
							onclick={() => {
								items = items.filter((f) => f !== item);
								status = error = '';
							}}
						/>
					</div>
				</li>
			{/each}
		</ol>
	</section>
{/if}

<style>
	ol {
		padding: 0;
		margin: 0;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		padding-block: var(--s-2);
		border-top: 1px solid var(--line);
	}
	li span {
		flex: 1 1 9rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
