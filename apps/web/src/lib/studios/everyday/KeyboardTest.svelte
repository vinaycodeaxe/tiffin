<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import {
		allUp,
		keyboardLayout,
		keyDown,
		keyName,
		keyUp,
		layoutCodes,
		nothingSeen,
		stuckKeys,
		type KeyboardLabels,
		type KeyboardShape,
		type KeyboardSize
	} from '@tiffin/tools/lib/keyboard';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	const mac = /Mac|iPhone|iPad/.test(navigator.platform);
	let size = $state<KeyboardSize>(mac ? 'laptop' : 'full');
	let shape = $state<KeyboardShape>('ansi');
	let labels = $state<KeyboardLabels>(mac ? 'mac' : 'pc');
	let testing = $state(false);
	let seen = $state.raw(nothingSeen);
	let last = $state('');
	let unnamed = $state(false);
	let stuck = $state.raw<string[]>([]);
	let pad: HTMLDivElement;
	let toggle: HTMLDivElement;
	let escaped = 0;

	const blocks = $derived(keyboardLayout(size, shape, labels));
	const codes = $derived(layoutCodes(blocks));
	const missing = $derived(codes.filter((c) => !seen.tested.has(c)));
	const others = $derived([...seen.tested].filter((c) => !codes.includes(c)));
	const names = (list: string[]) => list.map((c) => tr(keyName(c, labels))).join(', ');

	onMount(() => {
		// Only compares times, so a key stuck since the start is noticed without another press.
		const timer = setInterval(() => {
			const now = stuckKeys(seen, performance.now());
			if (now.join() !== stuck.join()) stuck = now;
		}, 500);
		return () => clearInterval(timer);
	});

	function begin() {
		// Focus moves first: when the button in focus is replaced by Stop, browsers report that focus left.
		pad.focus();
		testing = true;
	}
	async function stop(focus = true) {
		testing = false;
		seen = allUp(seen);
		if (!focus) return;
		await tick();
		toggle.querySelector('button')?.focus();
	}
	function reset() {
		seen = nothingSeen;
		stuck = [];
		last = '';
		unnamed = false;
		if (testing) pad.focus();
	}

	function press(e: KeyboardEvent) {
		if (!testing) return;
		// Before the page's own shortcuts, and before Tab or the space bar can move away.
		e.preventDefault();
		e.stopImmediatePropagation();
		if (e.repeat) return;
		const now = performance.now();
		if (e.code) {
			seen = keyDown(seen, e.code, now);
			last = e.code;
		} else unnamed = true;
		// Another key, such as Caps Lock, can be set to act as Esc.
		if (e.code !== 'Escape' && e.key !== 'Escape') escaped = 0;
		else if (escaped && now - escaped < 700) {
			escaped = 0;
			void stop();
		} else escaped = now;
	}
	function release(e: KeyboardEvent) {
		if (!testing || !e.code) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		// Windows reports Print Screen only when it's let go.
		if (!seen.tested.has(e.code)) last = e.code;
		seen = keyUp(seen, e.code);
	}
	function left(e: FocusEvent) {
		if (!testing || (e.currentTarget as Node).contains(e.relatedTarget as Node | null)) return;
		// Another window took over: keys let go there are never reported here.
		if (!document.hasFocus()) seen = allUp(seen);
		else void stop(false);
	}
</script>

<svelte:window
	onkeydowncapture={press}
	onkeyupcapture={release}
	onblur={() => (seen = allUp(seen))}
/>

<Workspace>
	<section class="card panel" aria-label={tr('Keyboard test')} onfocusout={left}>
		<div class="row between">
			<div class="row" bind:this={toggle}>
				{#if testing}
					<!-- Keep focus on the keys until the click ends, or this button would be replaced halfway. -->
					<Button
						variant="primary"
						icon="x"
						onmousedown={(e: MouseEvent) => e.preventDefault()}
						onclick={() => stop()}
					>
						{tr('Stop')}
					</Button>
				{:else}
					<Button variant="primary" icon="play" onclick={begin}>
						{seen.tested.size ? tr('Continue') : tr('Start')}
					</Button>
				{/if}
				<Button
					variant="ghost"
					icon="rotate-ccw"
					disabled={!seen.tested.size && !unnamed}
					onclick={reset}
				>
					{tr('Start over')}
				</Button>
			</div>
			<dl class="counts">
				<div>
					<dt>{tr('Tested')}</dt>
					<dd class="mono">{codes.length - missing.length} / {codes.length}</dd>
				</div>
				<div>
					<dt>{tr('Held now')}</dt>
					<dd class="mono">{seen.held.size}</dd>
				</div>
				<div>
					<dt>{tr('Most together')}</dt>
					<dd class="mono">{seen.most}</dd>
				</div>
			</dl>
		</div>
		<p class="hint" id="keyboard-help">
			{testing
				? tr('Press every key. To stop, press Esc twice quickly, or choose Stop.')
				: tr('Choose Start, then press each key. It lights up while held and stays marked.')}
		</p>
		<!-- An application region hands keys to the page instead of the screen reader's own commands. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="pad"
			class:testing
			bind:this={pad}
			role={testing ? 'application' : 'group'}
			aria-label={tr('Keyboard')}
			aria-describedby="keyboard-help"
			tabindex="0"
			dir="ltr"
		>
			<div class="keys" aria-hidden="true">
				{#each blocks as block (block.id)}
					<div class="block">
						{#each block.rows as row, i (i)}
							<div class="line">
								{#each row as key (key.code)}
									<span
										class="key"
										class:tested={seen.tested.has(key.code)}
										class:held={seen.held.has(key.code)}
										style:--w={key.width}
										style:--gap={key.gap}
										data-code={key.code}
									>
										{key.label}
									</span>
								{/each}
							</div>
						{/each}
					</div>
				{/each}
			</div>
		</div>
		<p class="last" role="status">
			{#if last}
				{tr('Last key: {key}', { key: tr(keyName(last, labels)) })}
				<span class="muted mono" aria-hidden="true">{last}</span>
			{:else if unnamed}
				{tr(
					'It needs a physical keyboard. On-screen keyboards usually don’t say which key was pressed.'
				)}
			{:else}
				{tr('No keys pressed yet.')}
			{/if}
		</p>
		{#if stuck.length}
			<p role="alert">
				{tr(
					'Held for more than 5 seconds: {keys}. If you’re not pressing them, they may be stuck.',
					{
						keys: names(stuck)
					}
				)}
			</p>
		{/if}
		{#if seen.tested.size && missing.length}
			<details>
				<summary>{tr('Not pressed yet: {count}', { count: missing.length })}</summary>
				<p>{names(missing)}</p>
			</details>
		{:else if seen.tested.size}
			<p><strong>{tr('Every key on this layout was seen.')}</strong></p>
		{/if}
		{#if others.length}
			<p>{tr('Also pressed, but not drawn here: {keys}', { keys: names(others) })}</p>
		{/if}
	</section>
	<section class="card panel" aria-label={tr('Your keyboard')}>
		<h2>{tr('Your keyboard')}</h2>
		<div class="row">
			<Segmented
				label={tr('Size')}
				bind:value={size}
				options={[
					{ value: 'full', label: 'Full size' },
					{ value: 'compact', label: 'No number pad' },
					{ value: 'laptop', label: 'Laptop' }
				]}
			/>
			<Segmented
				label={tr('Enter key')}
				bind:value={shape}
				options={[
					{ value: 'ansi', label: 'Wide Enter (India, US)' },
					{ value: 'iso', label: 'Tall Enter (UK, Europe)' }
				]}
			/>
			<Segmented
				label={tr('Key names')}
				bind:value={labels}
				options={[
					{ value: 'pc', label: 'Windows or Linux' },
					{ value: 'mac', label: 'Mac' }
				]}
			/>
		</div>
		<ul class="hint">
			<li>
				{tr(
					'Keys are drawn by position, with US letters. On a French or Hindi keyboard, the key in the same place lights up.'
				)}
			</li>
			<li>
				{tr(
					'The computer keeps some keys, such as Fn, and some shortcuts for itself. A key that doesn’t light up isn’t always broken.'
				)}
			</li>
			<li>
				{tr(
					'Many keyboards share wiring between keys, so some groups of three or more can’t be told apart. That’s called ghosting and is part of the design. Ctrl, Shift and Alt normally work with any key.'
				)}
			</li>
		</ul>
	</section>
</Workspace>

<style>
	.counts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-5);
		margin: 0;
	}
	dt {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	dd {
		margin: 0;
		font-size: var(--fs-20);
		font-weight: 650;
	}
	.pad {
		padding: var(--s-3);
		overflow-x: auto;
		border: 2px solid var(--line);
		border-radius: var(--r-tile);
		background: var(--tile);
	}
	.pad.testing {
		border-color: var(--accent);
	}
	.keys {
		--u: clamp(28px, 3.9vw, 45px);
		display: flex;
		gap: calc(var(--u) / 3);
		width: max-content;
		margin-inline: auto;
	}
	.block {
		display: grid;
		grid-auto-rows: var(--u);
		align-content: start;
	}
	.line {
		display: flex;
	}
	.block .line:first-child {
		margin-bottom: 6px;
	}
	.key {
		display: grid;
		place-items: center;
		width: calc(var(--u) * var(--w) - 4px);
		height: calc(var(--u) - 4px);
		margin: 2px;
		margin-inline-start: calc(var(--u) * var(--gap) + 2px);
		padding: 0 2px;
		overflow: hidden;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		background: var(--surface);
		font-size: clamp(9px, 1.1vw, 13px);
		line-height: 1.1;
		text-align: center;
	}
	.key.tested {
		border: 2px solid var(--local);
		background: var(--local-soft);
		font-weight: 650;
	}
	.key.held {
		border-color: var(--primary);
		background: var(--primary);
		color: var(--on-primary);
		transform: translateY(1px);
	}
	.last {
		min-height: 1.6em;
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-inline-start: 1.2em;
	}
	summary {
		min-height: 44px;
		padding: var(--s-2) 0;
		cursor: pointer;
	}
	@media (forced-colors: active) {
		.key.tested {
			border-color: Highlight;
		}
		.key.held {
			background: Highlight;
			color: HighlightText;
		}
	}
</style>
