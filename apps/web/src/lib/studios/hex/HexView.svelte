<script lang="ts" module>
	/** Places to mark, in order, such as what a search found. */
	export interface Places {
		at: ArrayLike<number>;
		length: ArrayLike<number>;
	}
</script>

<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { messageDescription, type UiMessage } from '@tiffin/core';
	import { goneMessage, isGone } from '@tiffin/tools/lib/gone';
	import type { HexDocument } from '@tiffin/tools/lib/hex-document';
	import { hexByte, readHex } from '@tiffin/tools/lib/hex-text';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import type { HexEditor, Second, Side } from './editor.svelte.js';
	import { showOffset } from './offsets';
	import { areaFor, follow, TALLEST, toScroll } from './scroll';

	interface Props {
		editor: HexEditor;
		label: string;
		/** Bytes in a row. */
		columns: number;
		/** Places as decimal numbers instead of hex. */
		decimal?: boolean;
		found?: Places;
		/** Shown under the first file, row by row. */
		other?: Second;
		/** On a touch screen: the next tap chooses everything up to there. */
		extending?: boolean;
		/** Whether it worked. */
		oncopy: () => Promise<boolean>;
		/** The bytes that were copied as this text. */
		copied: (text: string) => Uint8Array | undefined;
		/** Keys that other parts of the page act on. */
		onfind: (step: -1 | 0 | 1) => void;
		ongoto: () => void;
	}
	let {
		editor,
		label,
		columns,
		decimal = false,
		found,
		other,
		extending = $bindable(false),
		oncopy,
		copied,
		onfind,
		ongoto
	}: Props = $props();

	/** Rows above and below the ones on screen, for scrolling that's faster than drawing. */
	const SPARE = 10;
	const PAD = 8;

	let area: HTMLDivElement;
	let ruler: HTMLElement;
	let width = $state(0);
	let view = $state(0);
	let coarse = $state(false);
	let focused = $state(false);
	/** Where the rows are, in pixels from the first one, and how far that is from where the browser scrolled to. */
	let top = $state(0);
	let gap = $state(0);
	let last = 0;
	let aside = $state(0);
	/** Grows when bytes from the file have arrived. */
	let fresh = $state(0);
	let failed = $state.raw<UiMessage>('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let touching = false;

	// Everything across is measured in letters: the place, the numbers in groups of eight, and the letters they stand for.
	const inHex = (i: number) => i * 3 + (i >> 3);
	const small = $derived(columns < 16);
	const digits = $derived(
		Math.max(small ? 4 : 8, Math.max(0, editor.size - 1).toString(decimal ? 10 : 16).length)
	);
	const hexAt = $derived(digits + (small ? 1 : 2));
	const textAt = $derived(hexAt + inHex(columns - 1) + (small ? 3 : 4));
	const letters = $derived(textAt + columns);
	const size = $derived(Math.max(11, Math.min(14, (width - PAD * 2) / letters / 0.602)));

	const line = $derived(coarse ? 30 : 22);
	const tall = $derived(other ? line * 2 + 6 : line);
	const length = $derived(
		other ? Math.max(editor.size, other.doc.size - other.shift) : editor.size
	);
	/** One place more than there are bytes, for new ones. */
	const count = $derived(Math.floor(length / columns) + 1);
	const all = $derived(count * tall);
	const first = $derived(Math.max(0, Math.floor(top / tall) - SPARE));
	const shown = $derived(
		Math.max(0, Math.min(count, Math.ceil((top + view) / tall) + SPARE) - first)
	);

	const placeText = (at: number) => (at < 0 ? '' : showOffset(at, decimal).padStart(digits, '0'));

	interface Piece {
		text: string;
		/** Nothing to read: a zero, or a byte without a letter. */
		quiet: boolean;
	}
	interface Line {
		place: string;
		hex: Piece[];
		text: Piece[];
	}
	/** One row's bytes as text, in pieces that look alike. */
	function write(bytes: Uint8Array | null, from: number, at: number, end: number): Line {
		const hex: Piece[] = [];
		const text: Piece[] = [];
		const add = (to: Piece[], part: string, quiet: boolean) => {
			const before = to.at(-1);
			if (before && before.quiet === quiet) before.text += part;
			else to.push({ text: part, quiet });
		};
		for (let i = 0; i < columns; i++) {
			const here = at + i;
			const byte = bytes && here >= 0 && here < end ? bytes[here - from] : undefined;
			const room = i && !(i & 7) ? '  ' : i ? ' ' : '';
			if (byte === undefined) {
				add(hex, `${room}  `, true);
				add(text, ' ', true);
				continue;
			}
			add(hex, room + hexByte(byte), byte === 0);
			const readable = byte > 31 && byte < 127;
			add(text, readable ? String.fromCharCode(byte) : '·', !readable);
		}
		return { place: placeText(at), hex, text };
	}

	function peek(doc: HexDocument, at: number, number: number) {
		const from = Math.max(0, at);
		return { from, bytes: doc.peek(from, Math.max(0, at + number - from)) };
	}
	const rows = $derived.by(() => {
		void editor.version;
		void fresh;
		const number = shown * columns;
		const own = peek(editor.doc, first * columns, number);
		const second = other && peek(other.doc, first * columns + other.shift, number);
		return Array.from({ length: shown }, (_, i) => {
			const at = (first + i) * columns;
			return {
				at,
				y: (first + i) * tall,
				own: write(own.bytes, own.from, at, editor.size),
				other: second && write(second.bytes, second.from, at + other.shift, other.doc.size),
				differs: second ? differences(own, second, at) : []
			};
		});
	});

	type Peeked = ReturnType<typeof peek>;
	function differences(own: Peeked, second: Peeked, at: number): [number, number][] {
		const out: [number, number][] = [];
		if (!own.bytes || !second.bytes) return out;
		for (let i = 0; i < columns; i++) {
			const [a, b] = [
				own.bytes[at + i - own.from],
				second.bytes[at + i + other!.shift - second.from]
			];
			if (a === b) continue;
			const before = out.at(-1);
			if (before?.[1] === i) before[1]++;
			else out.push([i, i + 1]);
		}
		return out;
	}

	interface Box {
		kind: string;
		x: number;
		wide: number;
		second?: boolean;
	}
	/** Boxes behind a row: what's chosen, found, changed and different. */
	function boxes(at: number, differs: [number, number][]): Box[] {
		const out: Box[] = [];
		const end = at + columns;
		const add = (kind: string, from: number, to: number, second = false) => {
			if (to <= from) return;
			out.push({ kind, x: hexAt + inHex(from), wide: inHex(to - 1) + 2 - inHex(from), second });
			out.push({ kind, x: textAt + from, wide: to - from, second });
		};
		const within = (kind: string, from: number, to: number) =>
			add(kind, Math.max(from, at) - at, Math.min(to, end) - at);
		for (const [from, to] of differs) {
			add('differs', from, to);
			add('differs', from, to, true);
		}
		for (const { start, end: to } of editor.changes(at, end)) within('changed', start, to);
		if (found) {
			let low = 0;
			let high = found.at.length;
			while (low < high) {
				const middle = (low + high) >> 1;
				if (found.at[middle]! + found.length[middle]! <= at) low = middle + 1;
				else high = middle;
			}
			for (; low < found.at.length && found.at[low]! < end; low++)
				within('found', found.at[low]!, found.at[low]! + found.length[low]!);
		}
		if (editor.count > 1) within('chosen', editor.start, editor.end);
		for (const cut of editor.doc.cuts(at, end)) {
			// A place between two rows belongs to the second one, unless nothing comes after it.
			if (cut === end && end < editor.size) continue;
			const i = cut - at;
			out.push({
				kind: 'cut',
				x: hexAt + (i < columns ? inHex(i) - 0.5 : inHex(i - 1) + 2.5),
				wide: 0
			});
		}
		return out;
	}

	const clamp = (to: number) => Math.max(0, Math.min(to, all - view));
	function go(to: number) {
		top = clamp(to);
		kept = Math.floor(top / tall) * columns;
		area.scrollTop = toScroll(top, all, view);
		last = area.scrollTop;
		gap = last - top;
	}
	function onscroll() {
		aside = area.scrollLeft;
		const now = area.scrollTop;
		top = follow(top, last, now, all, view);
		gap = now - top;
		last = now;
		kept = Math.floor(top / tall) * columns;
		clearTimeout(timer);
		if (all > TALLEST) timer = setTimeout(settle, 200);
	}
	/** After a while of scrolling pixel by pixel, the scroll bar goes to the place that belongs to these rows. */
	function settle() {
		if (touching) return void (timer = setTimeout(settle, 200));
		const want = toScroll(top, all, view);
		if (Math.abs(want - area.scrollTop) < 1) return;
		area.scrollTop = want;
		last = area.scrollTop;
		gap = last - top;
	}
	/** Scrolls as little as it takes to show this byte, or puts it in the middle if it wasn't there. */
	async function reveal(at: number, middle = false) {
		// The area grows first, if bytes were added.
		await tick();
		const row = Math.floor(at / columns) * tall;
		const room = view - tall;
		if (row >= top && row <= top + room) return;
		go(middle ? row - room / 2 : row < top ? row : row - room);
	}
	$effect(() => {
		if (editor.jumps) untrack(() => void reveal(editor.start, true));
	});
	/** The same bytes stay at the top when the rows get longer or higher. */
	let kept = 0;
	$effect(() => {
		const row = Math.floor(untrack(() => kept) / columns) * tall;
		untrack(() => view && row !== top && go(row));
	});

	let reading = false;
	/** Brings the bytes of the rows on screen into memory. While one part is being read, the rows can move on. */
	async function read() {
		if (reading) return;
		reading = true;
		try {
			for (let tries = 0; tries < 50; tries++) {
				const [at, number] = [first * columns, shown * columns];
				const own = peek(editor.doc, at, number);
				const second = other && peek(other.doc, at + other.shift, number);
				if (own.bytes && (!second || second.bytes)) break;
				await Promise.all([
					editor.doc.load(own.from, at + number - own.from),
					second && other.doc.load(second.from, at + other.shift + number - second.from)
				]);
				fresh++;
			}
			failed = '';
		} catch (error) {
			failed = isGone(error) ? goneMessage : messageDescription(error);
		}
		reading = false;
	}
	$effect(() => {
		void [first, shown, columns, editor.version, other];
		untrack(() => void read());
	});

	onMount(() => {
		const touch = matchMedia('(pointer: coarse)');
		const see = () => (coarse = touch.matches);
		see();
		touch.addEventListener('change', see);
		return () => touch.removeEventListener('change', see);
	});
	onDestroy(() => clearTimeout(timer));

	/** Which byte is at a place on screen. */
	function hit(x: number, y: number): { at: number; side: Side } {
		const box = area.getBoundingClientRect();
		const row = Math.max(
			0,
			Math.min(count - 1, Math.floor((y - box.top - area.clientTop + top) / tall))
		);
		const letter =
			(x - box.left - area.clientLeft + area.scrollLeft - PAD) /
			(ruler.getBoundingClientRect().width / 10);
		const side: Side = letter >= textAt - 1 ? 'text' : 'hex';
		const group = Math.max(0, Math.floor((letter - hexAt + 0.5) / 25));
		const i =
			side === 'text'
				? Math.floor(letter - textAt)
				: group * 8 + Math.min(7, Math.floor((letter - hexAt - group * 25 + 0.5) / 3));
		return { at: row * columns + Math.max(0, Math.min(columns - 1, i)), side };
	}
	let drag: { x: number; y: number } | undefined;
	let pointer = '';
	function onpointerdown(event: PointerEvent) {
		pointer = event.pointerType;
		touching = pointer === 'touch';
		if (touching || event.button) return;
		// The scroll bar is part of the area.
		if (event.offsetX > area.clientWidth && event.target === area) return;
		const { at, side } = hit(event.clientX, event.clientY);
		editor.side = side;
		editor.move(at, event.shiftKey || extending);
		extending = false;
		drag = { x: event.clientX, y: event.clientY };
		area.setPointerCapture(event.pointerId);
		requestAnimationFrame(pull);
	}
	function onpointermove(event: PointerEvent) {
		if (!drag) return;
		if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 2) return;
		drag = { x: event.clientX, y: event.clientY };
		editor.move(hit(drag.x, drag.y).at, true);
	}
	/** Choosing with the mouse goes on above and below the area. */
	function pull() {
		if (!drag) return;
		const box = area.getBoundingClientRect();
		const past = Math.min(0, drag.y - box.top) + Math.max(0, drag.y - box.bottom);
		if (past) {
			go(top + past / 2);
			editor.move(hit(drag.x, Math.max(box.top, Math.min(box.bottom - 1, drag.y))).at, true);
		}
		requestAnimationFrame(pull);
	}
	function onpointerup() {
		touching = false;
		drag = undefined;
	}
	/** A tap, which wasn't the start of scrolling. */
	function onclick(event: MouseEvent) {
		if (pointer !== 'touch') return;
		const { at, side } = hit(event.clientX, event.clientY);
		editor.side = side;
		editor.move(at, extending);
		extending = false;
	}

	/** Takes the chosen bytes out once they're on the clipboard, unless others are chosen by then. */
	async function cut() {
		const from = editor;
		const { start, end, version } = from;
		if (!(await oncopy())) return;
		if (from.start === start && from.end === end && from.version === version) from.remove();
	}

	function onkeydown(event: KeyboardEvent) {
		const { key, shiftKey } = event;
		const command = (event.ctrlKey || event.metaKey) && !event.getModifierState('AltGraph');
		const page = Math.max(1, Math.floor(view / tall) - 1) * columns;
		const row = editor.cursor - (editor.cursor % columns);
		const moves: Record<string, number> = {
			ArrowLeft: editor.cursor - 1,
			ArrowRight: editor.cursor + 1,
			ArrowUp: command ? 0 : editor.cursor - columns,
			ArrowDown: command ? editor.size - 1 : Math.min(editor.cursor + columns, editor.size),
			PageUp: editor.cursor - page,
			PageDown: editor.cursor + page,
			Home: command ? 0 : row,
			End: command ? editor.size - 1 : Math.min(row + columns, editor.size) - 1
		};
		const act = (): void | false => {
			if (key in moves) {
				const to = moves[key]!;
				// Up from the first row stays where it is, rather than going to the start.
				if (to < 0 && key === 'ArrowUp') return;
				editor.move(to, shiftKey);
				return void reveal(editor.cursor);
			}
			if (command) {
				const letter = key.toLowerCase();
				if (letter === 'y' || (letter === 'z' && shiftKey)) editor.redo();
				else if (letter === 'z') editor.undo();
				else if (letter === 'a') editor.all();
				else if (letter === 'c') void oncopy();
				else if (letter === 'x') void cut();
				else if (letter === 'f') onfind(0);
				else if (letter === 'g') ongoto();
				else return false;
				return;
			}
			if (key === 'F3') return onfind(shiftKey ? -1 : 1);
			if (key === 'Insert') return void (editor.inserting = !editor.inserting);
			if (key === 'Enter') return void (editor.side = editor.side === 'hex' ? 'text' : 'hex');
			if (key === 'Escape') return editor.move(editor.cursor);
			if (key === 'Delete' || key === 'Backspace') {
				editor.remove(key === 'Backspace');
				return void reveal(editor.cursor);
			}
			if (key.length !== 1 || event.isComposing) return false;
			if (editor.side === 'text') editor.type(new TextEncoder().encode(key));
			else if (/^[\da-f]$/i.test(key)) editor.digit(parseInt(key, 16));
			else return false;
			void reveal(editor.cursor);
		};
		if (act() !== false) event.preventDefault();
	}
	function onpaste(event: ClipboardEvent) {
		const text = event.clipboardData?.getData('text/plain');
		if (!text) return;
		event.preventDefault();
		event.stopPropagation();
		editor.type(
			copied(text) ??
				(editor.side === 'hex' ? readHex(text) : null) ??
				new TextEncoder().encode(text)
		);
		void reveal(editor.cursor);
	}

	/** What a screen reader says when the cursor moves. */
	const spoken = $derived.by(() => {
		void editor.version;
		void fresh;
		if (!focused) return '';
		if (editor.count > 1)
			return `${tr('Chosen: {count} bytes', { count: editor.count.toLocaleString(language.intl) })} ${showOffset(editor.start, decimal)}–${showOffset(editor.end - 1, decimal)}`;
		const byte = editor.doc.peek(editor.cursor, 1)?.[0];
		const value =
			byte === undefined
				? ''
				: hexByte(byte) + (byte > 32 && byte < 127 ? `, ${String.fromCharCode(byte)}` : '');
		return tr('Offset {offset}: {value}', { offset: showOffset(editor.cursor, decimal), value });
	});
	const cursorX = $derived.by(() => {
		const i = editor.cursor % columns;
		return { hex: hexAt + inHex(i), text: textAt + i };
	});
</script>

<div class="frame" dir="ltr" style:font-size="{size}px" style:--line="{line}px">
	<div class="head" aria-hidden="true">
		<div class="row" style:transform="translateX({-aside}px)">
			{#each { length: columns } as _, i (i)}
				<span
					class="part"
					class:here={i === editor.cursor % columns}
					style:left="{hexAt + inHex(i)}ch"
				>
					{showOffset(i, decimal).padStart(2, '0')}
				</span>
			{/each}
		</div>
	</div>
	<!-- The arrow keys, the letters and the digits all do something here, which a screen reader leaves to an application. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="area"
		role="application"
		aria-label={label}
		aria-describedby="hex-keys"
		tabindex="0"
		bind:this={area}
		bind:clientWidth={width}
		bind:clientHeight={view}
		{onscroll}
		{onpointerdown}
		{onpointermove}
		{onpointerup}
		onpointercancel={onpointerup}
		{onclick}
		{onkeydown}
		{onpaste}
		onfocus={() => (focused = true)}
		onblur={() => (focused = false)}
	>
		<div
			class="all"
			style:height="{areaFor(all)}px"
			style:min-width="calc({letters}ch + {PAD * 2}px)"
			aria-hidden="true"
		>
			<span class="ruler" bind:this={ruler}>0000000000</span>
			{#each rows as row (row.at)}
				<div
					class="row"
					style:transform="translateY({row.y + gap}px)"
					style:height="{tall}px"
					class:two={other}
				>
					{#each boxes(row.at, row.differs) as box, i (i)}
						<span
							class="box {box.kind}"
							class:second={box.second}
							style:left="{box.x}ch"
							style:width={box.wide ? `${box.wide}ch` : undefined}
						></span>
					{/each}
					{#if editor.cursor >= row.at && editor.cursor < row.at + columns}
						<span
							class="box cursor"
							class:on={editor.side === 'hex'}
							class:half={editor.half}
							style:left="{cursorX.hex}ch"
							style:width="2ch"
						></span>
						<span
							class="box cursor"
							class:on={editor.side === 'text'}
							style:left="{cursorX.text}ch"
							style:width="1ch"
						></span>
					{/if}
					{#each [row.own, row.other] as written, second (second)}
						{#if written}
							<span class="place" class:second>{written.place}</span>
							<span class="part" class:second style:left="{hexAt}ch">
								{#each written.hex as piece, i (i)}<span class:quiet={piece.quiet}>
										{piece.text}
									</span>{/each}
							</span>
							<span class="part" class:second style:left="{textAt}ch">
								{#each written.text as piece, i (i)}<span class:quiet={piece.quiet}>
										{piece.text}
									</span>{/each}
							</span>
						{/if}
					{/each}
				</div>
			{/each}
		</div>
	</div>
</div>
<p id="hex-keys" class="visually-hidden">
	{tr(
		'Arrow keys move, with Shift they choose. Type to change bytes. Enter switches between numbers and letters. Tab leaves.'
	)}
</p>
<p class="visually-hidden" role="status">{spoken}</p>
{#if failed}<p role="alert">{tr(failed)}</p>{/if}

<style>
	.frame {
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
		font-family: var(--font-mono);
		font-variant-ligatures: none;
		line-height: var(--line);
		overflow: hidden;
	}
	.head {
		position: relative;
		height: calc(var(--line) + 2px);
		border-bottom: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
	}
	.here {
		color: var(--text);
		font-weight: 700;
	}
	.area {
		position: relative;
		height: clamp(240px, var(--tall, 64dvh), 680px);
		overflow: auto;
		cursor: text;
		user-select: none;
		-webkit-user-select: none;
		/* Single taps, without waiting whether a second one comes. */
		touch-action: pan-x pan-y;
	}
	.area:focus-visible {
		outline-offset: -2px;
	}
	.all {
		position: relative;
		overflow: hidden;
	}
	.ruler {
		position: absolute;
		visibility: hidden;
	}
	.row {
		position: absolute;
		inset: 0 0 auto 8px;
		contain: layout style;
	}
	.place,
	.part {
		position: absolute;
		top: 0;
		left: 0;
		white-space: pre;
	}
	.place {
		color: var(--muted);
	}
	.part.second,
	.place.second,
	.box.second {
		margin-top: var(--line);
	}
	.place.second {
		color: var(--local);
	}
	.two {
		border-bottom: 1px solid var(--line);
	}
	.quiet {
		color: var(--muted);
	}
	.box {
		position: absolute;
		top: 1px;
		height: calc(var(--line) - 2px);
		border-radius: 3px;
	}
	.chosen {
		background: color-mix(in srgb, var(--local) 18%, transparent);
		box-shadow: inset 0 0 0 1px var(--local);
	}
	.found {
		background: color-mix(in srgb, var(--warning) 18%, transparent);
		box-shadow: inset 0 0 0 1px var(--warning);
	}
	.changed {
		border-bottom: 2px solid var(--success);
		background: color-mix(in srgb, var(--success) 14%, transparent);
	}
	.differs {
		border-bottom: 2px dashed var(--danger);
		background: color-mix(in srgb, var(--danger) 16%, transparent);
	}
	.cut {
		width: 0;
		border-inline-start: 2px dotted var(--danger);
	}
	.cursor {
		box-shadow: inset 0 0 0 1px var(--line-strong);
	}
	.cursor.on {
		box-shadow: inset 0 0 0 2px var(--muted);
	}
	.area:focus .cursor.on {
		box-shadow: inset 0 0 0 2px var(--focus);
	}
	/* The second digit is next. */
	.cursor.on.half {
		margin-inline-start: 1ch;
		max-width: 1ch;
	}
	@media (forced-colors: active) {
		.chosen,
		.cursor.on {
			outline: 2px solid Highlight;
			outline-offset: -2px;
		}
		.found {
			outline: 1px solid CanvasText;
		}
	}
</style>
