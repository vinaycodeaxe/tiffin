<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel } from '@tiffin/core';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		SCREEN_PATTERNS,
		stepPattern,
		touchedCells,
		touchGrid,
		type PatternKind
	} from '@tiffin/tools/lib/screen-test';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	const GROUPS: { kind: PatternKind; title: string; about: string }[] = [
		{
			kind: 'solid',
			title: uiLabel('Dead and stuck pixels'),
			about: uiLabel(
				'A dead pixel stays dark on every colour. A stuck pixel keeps showing one colour, such as red or green, and sometimes recovers.'
			)
		},
		{
			kind: 'uniform',
			title: uiLabel('Even light'),
			about: uiLabel('Grey shows uneven lighting, tints and leftover images.')
		},
		{
			kind: 'gradient',
			title: uiLabel('Gradients'),
			about: uiLabel('A smooth change from black to one colour.')
		},
		{
			kind: 'touch',
			title: uiLabel('Touch'),
			about: uiLabel('Finds parts of a touchscreen that don’t respond.')
		}
	];
	/** iPhones can't hide the browser's own bars. */
	const hidesBars = !!document.fullscreenEnabled;

	let dialog: HTMLDialogElement;
	let stage: HTMLDivElement;
	let open = $state(false);
	let index = $state(0);
	let controls = $state(true);
	let atTop = $state(false);
	let changed = 0;
	let area = $state({ width: 0, height: 0 });
	const touched = new SvelteSet<number>();
	/** Where each finger last was. Sharing one would join two fingers with a line nobody touched. */
	let trails: Record<number, [number, number]> = {};

	const pattern = $derived(SCREEN_PATTERNS[index]!);
	const grid = $derived(touchGrid(area.width, area.height));
	const cells = $derived(pattern.kind === 'touch' ? grid.columns * grid.rows : 0);
	/** Leaving full screen can take away the last row. */
	const felt = $derived([...touched].filter((i) => i < cells).length);

	async function show(i: number) {
		index = i;
		changed = performance.now();
		controls = true;
		touched.clear();
		trails = {};
		open = true;
		dialog.showModal();
		stage.focus();
		// The dialog already fills the page, so a refusal only leaves the browser's bars.
		await stage.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
	}
	function hide() {
		if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
		dialog.close();
	}
	function showControls(shown: boolean) {
		controls = shown;
		// Keys only work inside the dialog, and the focused button may be about to disappear.
		if (!shown) stage.focus();
	}
	function step(by: 1 | -1) {
		const now = performance.now();
		const next = stepPattern(index, by, now, changed);
		if (next === index) return;
		index = next;
		changed = now;
		touched.clear();
	}
	function key(e: KeyboardEvent) {
		if (!open || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
		const onButton = (e.target as Element).closest('button');
		if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !onButton)) step(1);
		else if (e.key === 'ArrowLeft' || e.key === 'PageUp') step(-1);
		else if (e.key.toLowerCase() === 'h') showControls(!controls);
		else return;
		e.preventDefault();
		e.stopPropagation();
	}
	const point = (e: PointerEvent): [number, number] => {
		const box = stage.getBoundingClientRect();
		return [e.clientX - box.left, e.clientY - box.top];
	};
	function touch(e: PointerEvent) {
		if (pattern.kind !== 'touch' || (e.target as Element).closest('.bar')) return;
		// A mouse only counts while its button is down, like a finger.
		if (e.type === 'pointermove' && !e.buttons) return;
		const to = point(e);
		if (e.type === 'pointerdown') {
			trails[e.pointerId] = to;
			stage.setPointerCapture(e.pointerId);
		}
		const from = trails[e.pointerId] ?? to;
		for (const cell of touchedCells(grid, area.width, area.height, from, to)) touched.add(cell);
		trails[e.pointerId] = to;
	}
	const lift = (e: PointerEvent) => delete trails[e.pointerId];
	function tap(e: MouseEvent) {
		if (pattern.kind === 'touch' || (e.target as Element).closest('.bar')) return;
		showControls(!controls);
	}
</script>

<svelte:document
	onfullscreenchange={() => {
		// A swipe down leaves full screen on an iPad. The touch check goes on: the dialog still fills the page.
		if (!document.fullscreenElement && open && pattern.kind !== 'touch') dialog.close();
	}}
/>

<Workspace>
	<section class="card panel" aria-label={tr('Screen test')}>
		<p>
			{tr('Clean the screen and choose a colour. It fills the whole screen.')}
		</p>
		<div class="row">
			<Button variant="primary" icon="play" onclick={() => show(0)}>{tr('Start')}</Button>
			<span class="hint">
				{tr('Nothing flashes. Colours change only when you ask, at most twice a second.')}
			</span>
		</div>
		{#if !hidesBars}
			<p class="hint">
				{tr(
					'An iPhone keeps the browser’s bars on screen unless you open Tiffin from the Home Screen.'
				)}
			</p>
		{/if}
		{#each GROUPS as group (group.kind)}
			<h2>{tr(group.title)}</h2>
			<p class="hint">{tr(group.about)}</p>
			<div class="row">
				{#each SCREEN_PATTERNS as item, i (item.id)}
					{#if item.kind === group.kind}
						<button type="button" class="pattern" onclick={() => show(i)}>
							<span class="swatch" style:background={item.background}></span>
							{tr(item.label)}
						</button>
					{/if}
				{/each}
			</div>
		{/each}
	</section>
</Workspace>

<dialog
	bind:this={dialog}
	aria-label={tr('Screen test')}
	onkeydown={key}
	onclose={() => {
		open = false;
		if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
	}}
>
	<!-- The whole surface is the control for a mouse or finger. Every action also has a button and a key. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
	<div
		class="stage"
		class:bare={!controls}
		class:touch={pattern.kind === 'touch'}
		role="group"
		aria-label={tr(pattern.label)}
		tabindex="0"
		style:background={pattern.background}
		bind:this={stage}
		bind:clientWidth={area.width}
		bind:clientHeight={area.height}
		onclick={tap}
		onpointerdown={touch}
		onpointermove={touch}
		onpointerup={lift}
		onpointercancel={lift}
	>
		{#if cells}
			<div
				class="cells"
				aria-hidden="true"
				style:grid-template-columns="repeat({grid.columns}, 1fr)"
				style:grid-template-rows="repeat({grid.rows}, 1fr)"
			>
				{#each { length: cells }, i (i)}<i class:felt={touched.has(i)}></i>{/each}
			</div>
		{/if}
		<div class="bar card" class:top={atTop} hidden={!controls}>
			<p role="status">
				<strong>{tr(pattern.label)}</strong>
				<span class="muted">
					{index + 1}/{SCREEN_PATTERNS.length}
					{#if cells}
						· {tr('{count} of {total} squares felt', { count: felt, total: cells })}
					{/if}
				</span>
				<br />
				{tr(pattern.look)}
			</p>
			<div class="buttons">
				<Button icon="chevron-left" aria-label={tr('Previous')} onclick={() => step(-1)} />
				<Button icon="chevron-right" aria-label={tr('Next')} onclick={() => step(1)} />
				<Button
					icon={atTop ? 'arrow-down' : 'arrow-up'}
					aria-label={atTop ? tr('Move controls to the bottom') : tr('Move controls to the top')}
					onclick={() => (atTop = !atTop)}
				/>
				{#if cells}
					<Button icon="rotate-ccw" aria-label={tr('Clear')} onclick={() => touched.clear()} />
				{:else}
					<Button icon="eye-off" onclick={() => showControls(false)}>
						{tr('Hide')}
					</Button>
				{/if}
				<Button variant="primary" icon="x" onclick={hide}>{tr('Exit')}</Button>
			</div>
			{#if !cells}
				<p class="hint muted">
					{tr('Tap the screen or press H to hide or show this. Arrow keys change the pattern.')}
				</p>
			{/if}
		</div>
	</div>
</dialog>

<style>
	.pattern {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 44px;
		padding: var(--s-1) var(--s-3) var(--s-1) var(--s-1);
		border: 1px solid var(--line);
		border-radius: var(--r-btn);
		background: var(--tile);
		color: var(--text);
		font: inherit;
		cursor: pointer;
	}
	.pattern:hover {
		background: var(--tile-hover);
	}
	.swatch {
		width: 34px;
		height: 34px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
	}
	dialog {
		width: 100vw;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: #000;
		color: var(--text);
		overflow: hidden;
	}
	.stage {
		position: relative;
		width: 100%;
		height: 100%;
		outline: 0;
		user-select: none;
		-webkit-user-select: none;
	}
	.stage.bare {
		cursor: none;
	}
	.stage.touch {
		touch-action: none;
	}
	.cells {
		position: absolute;
		inset: 0;
		display: grid;
	}
	.cells i {
		border: 1px solid rgb(255 255 255 / 0.16);
	}
	.cells .felt {
		background: #22d3ee;
	}
	.bar {
		position: absolute;
		inset-inline: 0;
		bottom: max(var(--s-3), env(safe-area-inset-bottom));
		display: grid;
		gap: var(--s-2);
		width: min(560px, calc(100% - 24px));
		margin-inline: auto;
		padding: var(--s-3);
		background: var(--surface);
		font-size: var(--fs-14);
		touch-action: manipulation;
	}
	.bar[hidden] {
		display: none;
	}
	.bar.top {
		top: max(var(--s-3), env(safe-area-inset-top));
		bottom: auto;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
</style>
