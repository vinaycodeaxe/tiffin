<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { decode, encode, written, type Alphabet } from '@tiffin/tools/lib/morse';
	import { readRuns, type Run } from '@tiffin/tools/lib/morse-sound';
	import Button from '#lib/ui/Button.svelte';

	/** A key to practise with. It finds out how fast somebody taps, so nobody has to keep time. */
	let { alphabet }: { alphabet: Alphabet } = $props();
	/** Short words, from easy to hard. They're the same in every language: nobody has to understand them. */
	const WORDS = ['TEE', 'MAMA', 'SOS', 'TEA', 'ANNA', 'RADIO', 'CUP', 'HELLO', 'MORSE', 'KETTLE'];

	let down = $state(false);
	let runs = $state.raw<Run[]>([]);
	let word = $state(0);
	let since = 0;
	const heard = $derived(readRuns(runs));
	const text = $derived(heard ? decode(heard.code, alphabet).text : '');
	const goal = $derived(WORDS[word % WORDS.length]!);
	// Without gaps, SOS is a signal of its own.
	const right = $derived(alphabet === 'latin' && text.replace(/[<>]/g, '').endsWith(goal));

	let context: AudioContext | undefined;
	let volume: GainNode | undefined;
	function tone(on: boolean) {
		if (!context) {
			context = new AudioContext();
			const source = context.createOscillator();
			volume = context.createGain();
			volume.gain.value = 0;
			source.frequency.value = 600;
			source.connect(volume).connect(context.destination);
			source.start();
		}
		void context.resume().catch(() => {});
		volume!.gain.setTargetAtTime(on ? 0.3 : 0, context.currentTime, 0.004);
	}
	onDestroy(() => void context?.close());

	function press(time: number) {
		if (down) return;
		down = true;
		if (since) runs = [...runs.slice(-400), { on: false, seconds: (time - since) / 1000 }];
		since = time;
		tone(true);
	}
	function release(time: number) {
		if (!down) return;
		down = false;
		runs = [...runs, { on: true, seconds: Math.max(0.001, (time - since) / 1000) }];
		since = time;
		tone(false);
	}
	function clear() {
		runs = [];
		since = 0;
	}
	function next() {
		word++;
		clear();
	}
</script>

<p>{tr('Tap for a short signal, and hold for a long one. The space bar works, too.')}</p>
<button
	type="button"
	class="key"
	class:down
	onpointerdown={(e) => {
		e.currentTarget.setPointerCapture(e.pointerId);
		press(e.timeStamp);
	}}
	onpointerup={(e) => release(e.timeStamp)}
	onpointercancel={(e) => release(e.timeStamp)}
	oncontextmenu={(e) => e.preventDefault()}
	onkeydown={(e) => {
		if (e.key !== ' ' && e.key !== 'Enter') return;
		e.preventDefault();
		if (!e.repeat) press(e.timeStamp);
	}}
	onkeyup={(e) => {
		if (e.key === ' ' || e.key === 'Enter') release(e.timeStamp);
	}}
	onblur={(e) => release(e.timeStamp)}
>
	{tr('Morse key')}
</button>
<p class="text" dir="auto" aria-live="polite">{text || '\u00a0'}</p>
<p class="code" dir="ltr">{heard?.code ?? '\u00a0'}</p>
{#if alphabet === 'latin'}
	<p role="status">
		{right ? tr('Correct') : tr('Try this word:')}
		<strong>{goal}</strong>
		<code dir="ltr">{written(encode(goal))}</code>
	</p>
{/if}
<div class="row">
	{#if alphabet === 'latin'}
		<Button variant={right ? 'primary' : 'secondary'} onclick={next}>{tr('Another word')}</Button>
	{/if}
	<Button variant="ghost" disabled={!runs.length} onclick={clear}>{tr('Clear')}</Button>
</div>

<style>
	.key {
		min-height: 140px;
		border: 2px solid var(--line-strong);
		border-radius: var(--r-tile);
		background: var(--tile);
		color: var(--text);
		font: 650 var(--fs-20) var(--font-ui);
		cursor: pointer;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.key.down {
		border-color: var(--accent);
		background: var(--primary-soft);
		transform: translateY(2px);
	}
	.text {
		min-height: 1.5em;
		font-size: var(--fs-24);
		overflow-wrap: anywhere;
	}
	.code {
		font: var(--fs-16) var(--font-mono);
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	code {
		margin-inline-start: var(--s-2);
	}
</style>
