<script lang="ts">
	import { formatBytes, uiLabel, type UiMessage } from '@tiffin/core';
	import { HexDocument } from '@tiffin/tools/lib/hex-document';
	import { DIFFERENCES_MOST, type Differences } from '@tiffin/tools/lib/hex-compare';
	import { hexByte } from '@tiffin/tools/lib/hex-text';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { HexEditor, Scan, Second } from './editor.svelte.js';
	import { keepFresh } from './fresh.svelte.js';
	import { showOffset } from './offsets';
	import PlaceList from './PlaceList.svelte';
	import { hexWorker } from './worker';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		scan: Scan<Differences>;
		second?: Second;
	}
	let { editor, decimal, scan, second = $bindable() }: Props = $props();

	let current = $state(-1);
	let fresh = $state(0);
	let refused = $state<UiMessage>('');
	const found = $derived(scan.result);
	const stale = $derived(!!found && scan.version !== editor.version);

	function open(files: File[]) {
		const [blob] = files;
		if (!blob) return;
		refused = '';
		const file = { name: blob.name, type: blob.type, blob };
		second = { file, doc: new HexDocument(blob), shift: 0 };
		look();
	}
	function close() {
		scan.clear();
		second = undefined;
	}
	function look() {
		if (!second) return;
		const [first, other, { shift }] = [editor.doc.blob(), second.file.blob, second];
		current = -1;
		void scan.run(uiLabel('Comparing the files…'), editor.version, (worker, progress) =>
			worker.run('compare', { first, second: other, shift }, { progress })
		);
	}
	keepFresh(
		() => editor,
		() => scan,
		look
	);
	function move(shift: number) {
		if (!second || shift === second.shift) return;
		second = { ...second, shift };
		look();
	}
	/** Bytes that were added or taken out move the rest. This finds how far. */
	async function align() {
		if (!second) return;
		const [first, other, { shift }] = [editor.doc.blob(), second.file.blob, second];
		let to: number | undefined;
		refused = '';
		const done = await scan.task.run(uiLabel('Searching…'), async () => {
			const worker = hexWorker();
			to = await worker.run('realign', { first, second: other, shift, after: editor.start });
			worker.close();
		});
		if (!done) return;
		if (to === undefined) refused = uiLabel('The second file doesn’t go on like this nearby.');
		else move(to);
	}
	function show(index: number) {
		if (!found?.at.length) return;
		current = (index + found.at.length) % found.at.length;
		editor.choose(found.at[current]!, found.length[current]);
	}
	/** The bytes of both files at a difference. */
	function both(at: number, length: number): string {
		void fresh;
		if (!second) return '';
		const few = Math.min(length, 4);
		const own = editor.doc.peek(at, few);
		const other = second.doc.peek(at + second.shift, few);
		if (!own || !other) {
			void Promise.all([editor.doc.load(at, few), second.doc.load(at + second.shift, few)]).then(
				() => fresh++,
				() => {}
			);
			return '';
		}
		const text = (bytes: Uint8Array) =>
			Array.from(bytes, hexByte).join(' ') + (length > few ? '…' : '');
		return `${text(own)} → ${text(other)}`;
	}
</script>

{#if !second}
	<DropZone
		multiple={false}
		title={tr('Add the second file')}
		onfiles={open}
		onreject={(message: string) => (refused = message)}
	/>
{:else}
	<dl class="facts">
		<div>
			<dt><bdi>{editor.name}</bdi></dt>
			<dd><bdi>{formatBytes(editor.size)}</bdi></dd>
		</div>
		<div>
			<dt><bdi>{second.file.name}</bdi></dt>
			<dd><bdi>{formatBytes(second.file.blob.size)}</bdi></dd>
		</div>
	</dl>
	<TaskStatus task={scan.task} oncancel={scan.cancel} />
	{#if found && !scan.task.busy}
		<p role="status">
			{#if !found.total && !found.alone}
				{tr('No differences were found')}
			{:else}
				{tr('Differences: {count}. Bytes that differ: {bytes}', {
					count: found.total.toLocaleString(language.intl),
					bytes: found.bytes.toLocaleString(language.intl)
				})}
			{/if}
		</p>
		{#if found.alone}
			<p role="status">
				{tr('Bytes that only one file has: {count}', {
					count: found.alone.toLocaleString(language.intl)
				})}
			</p>
		{/if}
		{#if found.total > DIFFERENCES_MOST}
			<p class="hint">
				{tr('The first {count} are listed.', {
					count: DIFFERENCES_MOST.toLocaleString(language.intl)
				})}
			</p>
		{/if}
		{#if found.at.length}
			<PlaceList
				label={tr('Differences')}
				count={found.at.length}
				bind:current
				onpick={show}
				item={(i: number) => ({
					place: showOffset(found.at[i]!, decimal),
					text: both(found.at[i]!, found.length[i]!),
					tag:
						found.length[i]! > 1 ? `× ${found.length[i]!.toLocaleString(language.intl)}` : undefined
				})}
			/>
			<div class="actions">
				<Button
					icon="arrow-up"
					aria-label={tr('Previous')}
					onclick={() => show(current < 0 ? -1 : current - 1)}
				/>
				<Button icon="arrow-down" aria-label={tr('Next')} onclick={() => show(current + 1)} />
				{#if stale}<Button icon="refresh-cw" onclick={look}>{tr('Check again')}</Button>{/if}
			</div>
		{/if}
	{/if}
	<label>
		{tr('The second file is moved by')}
		<input
			class="input"
			type="number"
			step="1"
			inputmode="numeric"
			bind:value={
				() => second!.shift, (value) => value !== null && Number.isSafeInteger(value) && move(value)
			}
		/>
	</label>
	<p class="hint muted">
		{tr(
			'Added or missing bytes move everything after them. Choose the first byte that fits again in both, or let Tiffin look for it from the cursor on.'
		)}
	</p>
	<div class="actions">
		<Button icon="wand-sparkles" disabled={scan.task.busy} onclick={align}>
			{tr('Line up from the cursor')}
		</Button>
		<Button variant="ghost" icon="x" onclick={close}>{tr('Close file')}</Button>
	</div>
{/if}
{#if refused}<p role="alert">{tr(refused)}</p>{/if}
