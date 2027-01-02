<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { formatTime } from '@tiffin/tools/lib/media-time';
	import {
		previousParagraph,
		PROMPTER_SIZE,
		PROMPTER_SPEED,
		prompterAction,
		scriptTime,
		scrollRate,
		stepped,
		type PrompterAction
	} from '@tiffin/tools/lib/prompter';
	import Button from '#lib/ui/Button.svelte';

	let {
		script,
		byLine,
		speed = $bindable(),
		size = $bindable(),
		mirror = $bindable(),
		onclose
	}: {
		script: string;
		/** Jump a line at a time rather than scroll. */
		byLine: boolean;
		speed: number;
		size: number;
		mirror: boolean;
		onclose: () => void;
	} = $props();

	const LINE_HEIGHT = 1.4;
	/** Seconds before the controls fade while the script moves. */
	const REST = 3;

	const lines = $derived(script.trimEnd().split('\n'));
	const seconds = $derived(scriptTime(script, speed).seconds);
	let dialog: HTMLDialogElement;
	let panel: HTMLElement;
	let stage: HTMLElement;
	let text: HTMLElement;
	let playing = $state(false);
	let position = $state(0);
	let height = $state(0);
	let fallback = $state(false);
	let awake = $state(true);
	let resting = $state(false);
	let entered = false;
	let closed = false;
	let frame = 0;
	let rest: ReturnType<typeof setTimeout> | undefined;
	let lock: WakeLockSentinel | undefined;

	const line = $derived(size * LINE_HEIGHT);
	const shown = $derived(byLine ? Math.floor((position + 1) / line) * line : position);
	const done = $derived(height ? Math.min(1, position / height) : 0);

	function wake() {
		resting = false;
		clearTimeout(rest);
		if (playing) rest = setTimeout(() => (resting = true), REST * 1000);
	}

	function pause() {
		cancelAnimationFrame(frame);
		playing = false;
		wake();
	}

	function play() {
		if (position >= height) position = 0;
		playing = true;
		wake();
		let last = performance.now();
		const step = (now: number) => {
			// After a stall, carry on from here rather than leap past unread lines.
			position = Math.min(
				height,
				position + scrollRate(height, seconds) * Math.min(0.1, (now - last) / 1000)
			);
			last = now;
			if (position >= height) return pause();
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
	}

	function act(action: PrompterAction) {
		if (action === 'toggle') return playing ? pause() : play();
		if (action === 'exit') return void close();
		wake();
		if (action === 'restart') position = 0;
		else if (action === 'back') {
			const starts = [...text.children].flatMap((p) =>
				p.textContent?.trim() ? [(p as HTMLElement).offsetTop] : []
			);
			position = previousParagraph(starts, position, line);
		} else if (action === 'mirror') mirror = !mirror;
		else if (action === 'faster' || action === 'slower')
			speed = stepped(speed, action === 'faster' ? 1 : -1, PROMPTER_SPEED);
		else size = stepped(size, action === 'larger' ? 1 : -1, PROMPTER_SIZE);
	}

	function keys(event: KeyboardEvent) {
		const action = prompterAction(event);
		if (!action) return;
		// Space and Enter still press a button that was reached with the keyboard.
		const pressing = event.key === ' ' || event.key === 'Enter';
		if (pressing && event.target instanceof HTMLButtonElement) return;
		// F5 starts a slideshow on many remotes. Here it must not reload the page and lose the script.
		event.preventDefault();
		if (!event.repeat || action !== 'toggle') act(action);
	}

	// Dragging or turning the wheel moves the script. A tap starts or pauses it.
	let drag: { y: number; from: number; moved: boolean } | undefined;
	function dragged(event: PointerEvent) {
		if (!drag) return;
		const by = event.clientY - drag.y;
		drag.moved ||= Math.abs(by) > 8;
		if (drag.moved) position = Math.max(0, Math.min(height, drag.from - by));
	}

	async function stayAwake() {
		if (closed || document.hidden || (lock && !lock.released)) return;
		try {
			const held = await navigator.wakeLock.request('screen');
			if (closed) return void held.release();
			lock = held;
			awake = true;
		} catch {
			// Missing, or refused to save battery.
			awake = false;
		}
	}

	async function close() {
		if (closed) return;
		closed = true;
		cancelAnimationFrame(frame);
		clearTimeout(rest);
		void lock?.release().catch(() => {});
		if (dialog.open) dialog.close();
		// Nothing outside can take the focus until full screen has ended. Don't wait for ever, though.
		if (document.fullscreenElement === panel)
			await Promise.race([
				document.exitFullscreen().catch(() => {}),
				new Promise((resolve) => setTimeout(resolve, 1000))
			]);
		onclose();
	}

	onMount(() => {
		dialog.showModal();
		// Known before the first frame, so a key pressed while the screen still changes starts the script.
		height = text.offsetHeight;
		stage.focus();
		const sizes = new ResizeObserver(() => {
			// Keep the same words on the line when the text or the window changes size.
			const share = done;
			height = text.offsetHeight;
			position = share * height;
		});
		sizes.observe(text);
		void stayAwake();
		void (async () => {
			fallback = !document.fullscreenEnabled || !!document.fullscreenElement;
			if (fallback) return;
			try {
				await panel.requestFullscreen();
				entered = document.fullscreenElement === panel;
				fallback = !entered;
				if (closed && entered) void document.exitFullscreen().catch(() => {});
				await tick();
				if (!closed) stage.focus();
			} catch {
				fallback = true;
			}
		})();
		return () => {
			sizes.disconnect();
			void close();
		};
	});

	/** After a click, give the keys back to the script, so Space starts and pauses. */
	function press(action: PrompterAction) {
		return (event: MouseEvent) => {
			act(action);
			if (event.detail && !closed) stage.focus();
		};
	}
</script>

<svelte:document
	onfullscreenchange={() => {
		if (entered && document.fullscreenElement !== panel) void close();
	}}
	onvisibilitychange={() => {
		if (document.hidden) pause();
		else void stayAwake();
	}}
/>

<dialog aria-label={tr('Teleprompter')} bind:this={dialog} onclose={close} onkeydown={keys}>
	<div
		class="panel"
		data-theme="dark"
		bind:this={panel}
		onpointermove={wake}
		role="presentation"
		style:--row="{line}px"
	>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (keys work here, and every action has a button too) -->
		<div
			class="stage"
			class:mirror
			bind:this={stage}
			role="region"
			aria-label={tr('Script')}
			tabindex="0"
			onwheel={(e) => {
				position = Math.max(0, Math.min(height, position + e.deltaY));
				wake();
			}}
			onpointerdown={(e) => {
				if (e.button) return;
				drag = { y: e.clientY, from: position, moved: false };
				e.currentTarget.setPointerCapture(e.pointerId);
			}}
			onpointermove={dragged}
			onpointerup={() => {
				if (drag && !drag.moved) act('toggle');
				drag = undefined;
			}}
			onpointercancel={() => (drag = undefined)}
		>
			<div class="marker" aria-hidden="true"></div>
			<div
				class="text"
				bind:this={text}
				style:font-size="{size}px"
				style:line-height={LINE_HEIGHT}
				style:transform="translateY({-shown}px)"
			>
				{#each lines as words, i (i)}<p dir="auto">{words || '\u00a0'}</p>{/each}
			</div>
		</div>
		<div class="bar" class:resting>
			<progress max="1" value={done} aria-label={tr('Progress through the script')}></progress>
			<div class="controls">
				<Button variant="primary" icon={playing ? 'pause' : 'play'} onclick={press('toggle')}>
					{playing ? tr('Pause') : tr('Start')}
				</Button>
				<Button size="sm" icon="undo-2" onclick={press('back')}>{tr('Go back')}</Button>
				<div class="set">
					<Button
						size="sm"
						icon="minus"
						aria-label={tr('Slower')}
						disabled={speed <= PROMPTER_SPEED.min}
						onclick={press('slower')}
					/>
					<span class="value">{tr('{speed} words/min', { speed })}</span>
					<Button
						size="sm"
						icon="plus"
						aria-label={tr('Faster')}
						disabled={speed >= PROMPTER_SPEED.max}
						onclick={press('faster')}
					/>
				</div>
				<div class="set">
					<Button
						size="sm"
						icon="a-arrow-down"
						aria-label={tr('Smaller text')}
						disabled={size <= PROMPTER_SIZE.min}
						onclick={press('smaller')}
					/>
					<Button
						size="sm"
						icon="a-arrow-up"
						aria-label={tr('Larger text')}
						disabled={size >= PROMPTER_SIZE.max}
						onclick={press('larger')}
					/>
				</div>
				<Button size="sm" aria-pressed={mirror} onclick={press('mirror')}>{tr('Mirror')}</Button>
				<Button size="sm" icon="x" onclick={press('exit')}>{tr('Close')}</Button>
				<span class="value" role="timer">
					{tr('{time} left', { time: formatTime(Math.round(seconds * (1 - done))) })}
				</span>
			</div>
			{#if fallback}<p>{tr('In-window view · full screen unavailable')}</p>{/if}
			{#if !awake}<p>{tr('This browser may let the screen go dark.')}</p>{/if}
		</div>
	</div>
</dialog>

<style>
	dialog[open] {
		width: 100%;
		max-width: none;
		height: 100dvh;
		max-height: none;
		padding: 0;
		border: none;
	}
	/* White on black in every theme: anything brighter shows up in prompter glass. */
	.panel {
		position: relative;
		height: 100%;
		overflow: hidden;
		background: #000;
		color: #fff;
	}
	.stage {
		position: absolute;
		inset: 0;
		overflow: hidden;
		touch-action: none;
		cursor: pointer;
		user-select: none;
	}
	.stage:focus-visible {
		outline: none;
	}
	.stage:focus-visible .marker {
		border-inline-color: var(--focus);
	}
	.mirror {
		transform: scaleX(-1);
	}
	/* Two arrowheads, level with the middle of the line to read. */
	.marker {
		position: absolute;
		inset-inline: 0;
		top: calc(34% + var(--row) / 2 - 12px);
		z-index: 1;
		height: 0;
		border-inline: 18px solid #fff;
		border-block: 12px solid transparent;
		pointer-events: none;
	}
	.text {
		position: absolute;
		top: 34%;
		inset-inline: 0;
		width: min(90%, 24em);
		margin-inline: auto;
		padding-inline: 0.5em;
		font-weight: 600;
		overflow-wrap: anywhere;
		will-change: transform;
	}
	.text p {
		margin: 0;
	}
	.bar {
		position: absolute;
		inset-inline: 0;
		bottom: 0;
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		background: #000;
		font-size: var(--fs-14);
		text-align: center;
		transition: opacity var(--t-panel) var(--ease);
	}
	.resting:not(:focus-within) {
		opacity: 0;
		pointer-events: none;
	}
	progress {
		width: 100%;
		height: 4px;
		accent-color: #fff;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: var(--s-2);
	}
	.set {
		display: inline-flex;
		align-items: center;
		gap: var(--s-1);
	}
	.value {
		font-variant-numeric: tabular-nums;
	}
</style>
