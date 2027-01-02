<script lang="ts">
	import { formatBytes, uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { hexByte } from '@tiffin/tools/lib/hex-text';
	import type { Randomness, RandomPart } from '@tiffin/tools/lib/hex-randomness';
	import Button from '#lib/ui/Button.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { HexEditor, Scan } from './editor.svelte.js';
	import { keepFresh } from './fresh.svelte.js';
	import { showOffset } from './offsets';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		scan: Scan<Randomness>;
	}
	let { editor, decimal, scan }: Props = $props();

	const PARTS: Record<RandomPart, string> = {
		same: uiLabel('Empty or repeated'),
		text: uiLabel('Text or tables'),
		mixed: uiLabel('Program code or a mix'),
		packed: uiLabel('Compressed or encrypted')
	};
	const found = $derived(scan.result);
	const stale = $derived(!!found && scan.version !== editor.version);
	const TALL = 100;
	const path = $derived(
		found
			? `M0 ${TALL} ${[...found.points].map((value, i) => `L${i} ${(TALL - value * TALL).toFixed(1)} L${i + 1} ${(TALL - value * TALL).toFixed(1)}`).join(' ')} L${found.points.length} ${TALL} Z`
			: ''
	);
	const often = $derived(
		found
			? [...found.counts.keys()]
					.filter((byte) => found.counts[byte])
					.sort((a, b) => found.counts[b]! - found.counts[a]!)
					.slice(0, 4)
			: []
	);

	function look() {
		const blob = editor.doc.blob();
		void scan.run(uiLabel('Measuring…'), editor.version, (worker, progress) =>
			worker.run('randomness', { blob }, { progress })
		);
	}
	keepFresh(
		() => editor,
		() => scan,
		look
	);
	function go(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (event.type === 'pointermove' && !event.buttons) return;
		const { left, width } = event.currentTarget.getBoundingClientRect();
		const part = Math.max(0, Math.min(1, (event.clientX - left) / width));
		editor.choose(Math.min(editor.size - 1, Math.floor((part * editor.size) / 16) * 16));
	}
</script>

<TaskStatus task={scan.task} oncancel={scan.cancel} />
{#if found && !scan.task.busy}
	{#if found.points.length}
		<figure>
			<div class="ends muted"><span>{tr('Random')}</span></div>
			<!-- The list below does the same with the keyboard. -->
			<div class="curve" dir="ltr" role="presentation" onpointerdown={go} onpointermove={go}>
				<svg
					viewBox="0 0 {found.points.length} {TALL}"
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<path d={path} />
				</svg>
				<span class="here" style:left="{(editor.start / Math.max(1, editor.size)) * 100}%"></span>
			</div>
			<figcaption class="ends muted"><span>{tr('All the same')}</span></figcaption>
		</figure>
		<ul aria-label={tr('Randomness')}>
			{#each found.parts as part (part.at)}
				<li>
					<button type="button" onclick={() => editor.choose(part.at, part.length)}>
						<i class={part.part} aria-hidden="true"></i>
						<span>{tr(PARTS[part.part])}</span>
						<span class="muted">
							<code>{showOffset(part.at, decimal)}</code> · <bdi>{formatBytes(part.length)}</bdi>
						</span>
					</button>
				</li>
			{/each}
		</ul>
		<p class="hint muted">
			{tr('Measured by how evenly the 256 byte values are used. Places are rough.')}
		</p>
	{:else}
		<p>{tr('This file is too short to measure.')}</p>
	{/if}
	{#if often.length}
		<p class="hint">
			{tr('Most frequent bytes:')}
			{#each often as byte, i (byte)}{i ? ', ' : ''}<code>{hexByte(byte)}</code>
				{((found.counts[byte]! / editor.size) * 100).toFixed(1)} %{/each}
		</p>
	{/if}
{/if}
{#if !scan.task.busy && (stale || !found)}
	<div class="actions"><Button icon="refresh-cw" onclick={look}>{tr('Check again')}</Button></div>
{/if}

<style>
	figure {
		margin: 0;
	}
	.ends {
		font-size: var(--fs-12);
	}
	.curve {
		position: relative;
		height: 110px;
		margin-block: 4px;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		cursor: crosshair;
		touch-action: pan-y;
		overflow: hidden;
	}
	svg {
		width: 100%;
		height: 100%;
	}
	path {
		fill: color-mix(in srgb, var(--local) 45%, transparent);
		stroke: var(--local);
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.here {
		position: absolute;
		inset-block: 0;
		width: 2px;
		margin-inline-start: -1px;
		background: var(--text);
		pointer-events: none;
	}
	ul {
		display: grid;
		gap: 2px;
		max-height: 300px;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	button {
		width: 100%;
		min-height: 40px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px var(--s-2);
		padding: var(--s-1) var(--s-2);
		border: 0;
		border-radius: var(--r-input);
		background: none;
		font-size: var(--fs-14);
		text-align: start;
		cursor: pointer;
	}
	button:hover {
		background: var(--tile);
	}
	button > :last-child {
		margin-inline-start: auto;
	}
	/* As high as such a part is in the curve. */
	i {
		width: 10px;
		height: 20px;
		border-radius: 3px;
		border: 1px solid var(--local);
		background: linear-gradient(to top, var(--local) var(--share), transparent var(--share));
	}
	.same {
		--share: 6%;
	}
	.text {
		--share: 45%;
	}
	.mixed {
		--share: 75%;
	}
	.packed {
		--share: 100%;
	}
</style>
