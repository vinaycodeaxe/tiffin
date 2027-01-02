<script lang="ts">
	import type { Problem } from '@tiffin/tools/lib/yara';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { colour, pieces } from './words';

	interface Props {
		value: string;
		problems: Problem[];
		/** The id of what tells about the problems. */
		about?: string;
		/** Ctrl or ⌘ and Enter. */
		onrun: () => void;
	}
	let { value = $bindable(), problems, about, onrun }: Props = $props();

	/** Longer texts stay in one colour, so that typing in them stays quick. */
	const COLOURED = 150_000;
	const SPARE = 30;
	let box: HTMLDivElement;
	let field: HTMLTextAreaElement;
	let row = $state(21);
	let top = $state(0);
	let view = $state(0);

	/** Where each line starts. */
	const starts = $derived.by(() => {
		const all = [0];
		for (let at = value.indexOf('\n'); at >= 0; at = value.indexOf('\n', at + 1)) all.push(at + 1);
		return all;
	});
	const end = (line: number) => (starts[line + 1] ?? value.length + 1) - 1;
	const words = $derived(value.length > COLOURED ? [] : pieces(value));
	const widest = $derived.by(() => {
		let line = 0;
		for (let i = 1; i < starts.length; i++)
			if (end(i) - starts[i]! > end(line) - starts[line]!) line = i;
		return value.slice(starts[line], end(line));
	});
	/** Only the lines near the ones on screen are drawn. */
	const first = $derived(Math.max(0, (Math.floor(top / row / 10) - 1) * 10 - SPARE));
	const shown = $derived(Math.min(starts.length - first, Math.ceil(view / row) + 20 + 2 * SPARE));
	const wrong = $derived(
		new Map(problems.map(({ line }) => [line - 1, problems.filter((p) => p.line === line)]))
	);
	const isError = (line: number) => wrong.get(line)?.some(({ severity }) => severity === 'error');

	/** Puts the cursor where the problem is. */
	export function show({ line, column, length }: Problem) {
		if (!starts[line - 1] && line !== 1) return field.focus();
		const at = Math.min(starts[line - 1]! + column - 1, value.length);
		field.focus({ preventScroll: true });
		field.setSelectionRange(at, Math.min(at + length, end(line - 1)));
		box.scrollTop = Math.max(0, (line - 4) * row);
		box.scrollLeft = 0;
		box.scrollIntoView({ block: 'nearest' });
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.isComposing) return;
		if (event.metaKey || event.ctrlKey) {
			event.preventDefault();
			return onrun();
		}
		// The next line starts below this one. Typed like this, it can be undone.
		const before = value.slice(0, field.selectionStart);
		const [indent] = /^[ \t]*/.exec(before.slice(before.lastIndexOf('\n') + 1))!;
		if (indent && document.execCommand('insertText', false, `\n${indent}`)) event.preventDefault();
	}
	function measure() {
		row = parseFloat(getComputedStyle(field).lineHeight) || row;
	}
	$effect(measure);
</script>

<svelte:window onresize={measure} />

<div
	class="editor"
	dir="ltr"
	bind:this={box}
	bind:clientHeight={view}
	onscroll={() => (top = box.scrollTop)}
>
	<div class="paper" style:height="{starts.length * row + 24}px">
		<div class="numbers" aria-hidden="true">
			<span class="room">{starts.length}</span>
			<div style:top="{first * row + 12}px">
				{#each { length: shown } as _, i (first + i)}
					{@const line = first + i}
					<span class={{ error: isError(line), warning: wrong.has(line) }}>{line + 1}</span>
				{/each}
			</div>
		</div>
		<div class="sheet">
			<pre class="room" aria-hidden="true">{widest}</pre>
			<div class="lines" aria-hidden="true" style:top="{first * row + 12}px">
				{#each { length: shown } as _, i (first + i)}
					{@const line = first + i}
					<pre
						class={{
							line: true,
							error: isError(line)
						}}>{#each colour(value, words, starts[line]!, end(line)) as { text, kind }, j (j)}<span
								class={kind}>{text}</span
							>{/each}{#each wrong.get(line) ?? [] as { severity, column, length }, j (j)}{@const at =
								starts[line]! + column - 1}<span class="under"
								>{value.slice(starts[line], at)}<u class={severity}
									>{value.slice(at, Math.min(at + length, end(line)))}</u
								></span
							>{/each}</pre>
				{/each}
			</div>
			<textarea
				bind:this={field}
				bind:value
				aria-label={tr('YARA rules')}
				aria-describedby={about}
				aria-invalid={problems.some(({ severity }) => severity === 'error')}
				placeholder={tr('Paste rules here, or start with an example.')}
				wrap="off"
				spellcheck="false"
				autocapitalize="off"
				autocomplete="off"
				{onkeydown}></textarea>
		</div>
	</div>
</div>

<style>
	.editor {
		height: 380px;
		min-height: 160px;
		overflow: auto;
		resize: vertical;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
		font-family: var(--font-mono);
		font-size: var(--fs-14);
		line-height: 1.5;
		tab-size: 4;
		overscroll-behavior: contain;
	}
	/* Safari on a phone zooms in on smaller ones. */
	@media (pointer: coarse) {
		.editor {
			font-size: var(--fs-16);
		}
	}
	.editor:focus-within {
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	.paper {
		display: flex;
		width: max-content;
		min-width: 100%;
		min-height: 100%;
	}
	pre,
	textarea {
		margin: 0;
		padding: 0;
		font: inherit;
		white-space: pre;
	}
	.numbers {
		position: sticky;
		z-index: 1;
		inset-inline-start: 0;
		min-width: 3.5ch;
		padding-inline: var(--s-3) var(--s-2);
		border-inline-end: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		text-align: end;
	}
	.numbers div {
		position: absolute;
		inset-inline: 0;
	}
	.numbers div span {
		display: block;
		padding-inline: var(--s-3) var(--s-2);
	}
	/* A sign as well, for those who can't tell the colours apart. */
	.numbers .warning {
		box-shadow: inset 4px 0 0 var(--warning);
		color: var(--warning);
		font-weight: 600;
	}
	.numbers .error {
		box-shadow: inset 4px 0 0 var(--danger);
		color: var(--danger);
	}
	.room {
		visibility: hidden;
	}
	.sheet {
		position: relative;
		flex: 1;
	}
	.sheet > * {
		padding-inline: var(--s-3);
	}
	.lines {
		position: absolute;
		inset-inline: 0;
	}
	.line {
		position: relative;
		height: 1.5em;
	}
	.line.error {
		background: var(--danger-soft);
		box-shadow:
			-12px 0 0 var(--danger-soft),
			12px 0 0 var(--danger-soft);
	}
	.under {
		position: absolute;
		inset: 0 auto auto 0;
		color: transparent;
	}
	u {
		text-decoration: underline wavy var(--warning);
		text-underline-offset: 3px;
	}
	u.error {
		text-decoration-color: var(--danger);
	}
	/* The letters that are seen are the ones behind it. */
	textarea {
		position: absolute;
		inset: 12px 0 0;
		width: 100%;
		height: calc(100% - 12px);
		padding-inline: var(--s-3);
		overflow: hidden;
		resize: none;
		border: 0;
		background: none;
		color: var(--text);
		-webkit-text-fill-color: transparent;
		tab-size: inherit;
		outline: none;
	}
	textarea::placeholder {
		color: var(--muted);
		-webkit-text-fill-color: var(--muted);
		white-space: normal;
	}
	/* On an iPhone, each side of a text area has 3 pixels more. */
	@supports (-webkit-touch-callout: none) {
		textarea {
			padding-inline: calc(var(--s-3) - 3px);
		}
	}
	.comment {
		color: var(--muted);
	}
	.word {
		color: var(--cat-media);
	}
	.text {
		color: var(--success);
	}
	.bytes {
		color: var(--cat-archive);
	}
	.name {
		color: var(--cat-dev);
	}
	.number {
		color: var(--cat-calculator);
	}
</style>
