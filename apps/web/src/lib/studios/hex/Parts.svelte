<script lang="ts">
	import { formatBytes, uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { FilePart, FileParts, PartSort } from '@tiffin/tools/lib/file-parts';
	import Button from '#lib/ui/Button.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { HexEditor, Scan } from './editor.svelte.js';
	import { keepFresh } from './fresh.svelte.js';
	import { showOffset } from './offsets';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		scan: Scan<FileParts>;
		onsave: (at: number, length: number, ext: string) => void;
	}
	let { editor, decimal, scan, onsave }: Props = $props();

	const SORTS: Record<PartSort, string> = {
		picture: uiLabel('Picture'),
		document: uiLabel('Document'),
		archive: uiLabel('Archive'),
		program: uiLabel('Program'),
		sound: uiLabel('Audio'),
		video: uiLabel('Video'),
		font: uiLabel('Font'),
		data: uiLabel('Data'),
		key: uiLabel('Certificate or key'),
		disk: uiLabel('Disk'),
		encrypted: uiLabel('Encrypted'),
		rest: uiLabel('More data after the end')
	};
	const PAGE = 100;
	let most = $state(PAGE);
	const found = $derived(scan.result);
	const stale = $derived(!!found && scan.version !== editor.version);

	function look() {
		const blob = editor.doc.blob();
		most = PAGE;
		void scan.run(uiLabel('Looking for files inside…'), editor.version, (worker, progress) =>
			worker.run('parts', { blob }, { progress })
		);
	}
	keepFresh(
		() => editor,
		() => scan,
		look
	);
	const title = ({ name, sort }: FilePart) => name || tr(SORTS[sort]);
</script>

<TaskStatus task={scan.task} oncancel={scan.cancel} />
{#if found && !scan.task.busy}
	{#if found.parts.length}
		<ul>
			{#each found.parts.slice(0, most) as part, i (i)}
				{@const size = part.exact
					? formatBytes(part.length)
					: tr('up to {size}', { size: formatBytes(part.length) })}
				<li style:--depth={Math.min(part.depth, 4)}>
					<button type="button" onclick={() => editor.choose(part.at, part.length)}>
						<strong dir={part.name ? 'ltr' : undefined}>{title(part)}</strong>
						<span class="muted">
							<code>{showOffset(part.at, decimal)}</code> · {size}{part.name
								? ` · ${tr(SORTS[part.sort])}`
								: ''}
						</span>
					</button>
					<Button
						variant="ghost"
						icon="download"
						title={tr('Save this part')}
						aria-label={`${tr('Save this part')}: ${title(part)} ${showOffset(part.at, decimal)}`}
						onclick={() => onsave(part.at, part.length, part.ext)}
					/>
				</li>
			{/each}
		</ul>
		{#if found.parts.length > most}
			<Button variant="ghost" onclick={() => (most += PAGE)}>
				{tr('Show {PAGE} more of {value}…', {
					PAGE: Math.min(PAGE, found.parts.length - most),
					value: found.parts.length - most
				})}
			</Button>
		{/if}
		<p class="hint muted">
			{tr(
				'Found by how the formats start. “Up to” means the format doesn’t say where it ends, so more may be saved with it.'
			)}
		</p>
	{:else}
		<p role="status">{tr('No known format was found.')}</p>
	{/if}
	{#if found.more}
		<p class="hint">{tr('The search ended early, so there can be more files inside.')}</p>
	{/if}
{/if}
{#if !scan.task.busy && (stale || !found)}
	<div class="actions"><Button icon="refresh-cw" onclick={look}>{tr('Check again')}</Button></div>
{/if}

<style>
	ul {
		display: grid;
		gap: var(--s-1);
		max-height: 460px;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		margin-inline-start: calc(var(--depth) * 14px);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	li button {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 2px;
		padding: var(--s-2) var(--s-3);
		border: 0;
		border-radius: inherit;
		background: none;
		font-size: var(--fs-14);
		text-align: start;
		cursor: pointer;
	}
	li button:hover {
		background: var(--tile-hover);
	}
	strong {
		justify-self: start;
	}
</style>
