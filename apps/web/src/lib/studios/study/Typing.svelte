<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, tick, untrack } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { formatNumber } from '@tiffin/tools/lib/money';
	import {
		MAX_PASSAGE,
		passageWords,
		practiceText,
		STANDARD_WORD,
		TypingMatch,
		typingResult
	} from '@tiffin/tools/lib/typing';
	import { PASSAGES, type PassageLanguage } from '@tiffin/tools/lib/typing-passages';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const TIMES = [1, 2, 5, 10, 15];
	const MAX_SLIPS = 100;

	let language = $state<PassageLanguage>('en');
	let choice = $state<number | 'own'>(0);
	let own = $state('');
	/** 0: until the passage ends. */
	let minutes = $state(1);
	let marking = $state(true);
	let typed = $state('');
	let phase = $state<'ready' | 'running' | 'done'>('ready');
	let elapsed = $state(0);
	/** An input method is still building a letter, so it's too early to call it wrong. */
	let composing = $state(false);
	let pasted = $state(false);
	let spoken = $state('');
	let box = $state<HTMLTextAreaElement>();
	let sheet = $state<HTMLDivElement>();
	let outcome = $state<HTMLElement>();
	let heading = $state<HTMLElement>();
	let started = 0;
	let timer: ReturnType<typeof setInterval> | undefined;

	const words = $derived(
		passageWords(choice === 'own' ? own : practiceText(language, choice, minutes))
	);
	const match = $derived(new TypingMatch(words));
	const reading = $derived(match.read(typed));
	const limit = $derived(minutes * 60_000);
	const result = $derived(phase === 'done' ? typingResult(reading, elapsed) : null);

	void untrack(() => takeFiles());
	onDestroy(() => clearInterval(timer));

	function clock() {
		elapsed = Math.min(limit || Infinity, performance.now() - started);
		if (limit) {
			const left = Math.ceil((limit - elapsed) / 1000);
			if (left <= 0) return finish();
			// Said once each, so a screen reader user knows how long is left without being interrupted often.
			if (left === 60 && minutes > 1) spoken = tr('One minute left.');
			else if (left === 10) spoken = tr('10 seconds left.');
		}
	}

	function finish() {
		clearInterval(timer);
		// Phonetic input methods show Latin letters until a word is converted. Cut off by the clock, that isn't a mistake.
		if (composing && reading.astray) typed = typed.replace(/\S+$/, '');
		phase = 'done';
		composing = false;
		spoken = '';
		// A phone's keyboard would cover the result. A real one keeps its focus, so late keys do nothing.
		if (matchMedia('(pointer: coarse)').matches) box?.blur();
		void tick().then(() => outcome?.scrollIntoView({ block: 'nearest' }));
	}

	/** The button goes away with the test, so its focus moves on to the result. */
	async function stop() {
		finish();
		await tick();
		heading?.focus({ preventScroll: true });
	}

	function restart(focus = true) {
		clearInterval(timer);
		phase = 'ready';
		typed = '';
		elapsed = 0;
		composing = pasted = false;
		spoken = '';
		if (sheet) sheet.scrollTop = 0;
		if (focus) void tick().then(() => box?.focus());
	}

	function read(value: string) {
		if (phase === 'done') return;
		if (phase === 'ready' && value.trim()) {
			phase = 'running';
			started = performance.now();
			timer = setInterval(clock, 200);
		}
		if (phase === 'running') {
			clock();
			// This key came after time was up.
			if (phase !== 'running') return;
		}
		typed = value;
		if (!composing && phase === 'running' && match.read(value).complete) {
			clock();
			finish();
		}
	}

	function block(event: Event) {
		event.preventDefault();
		pasted = true;
	}

	// Keeps the word being typed in view, with the line before it.
	$effect(() => {
		const { at } = reading;
		const word = sheet?.querySelector<HTMLElement>(`[data-word="${at}"]`);
		if (!sheet || !word || phase !== 'running') return;
		const top = word.offsetTop - sheet.offsetTop;
		const line = word.offsetHeight * 1.5;
		if (top < sheet.scrollTop + line * 0.5 || top + line > sheet.scrollTop + sheet.clientHeight)
			sheet.scrollTop = Math.max(0, top - line);
	});

	function mark(i: number) {
		if (!marking && phase !== 'done') return '';
		if (i === reading.at && phase === 'running')
			return reading.astray && !composing ? 'here wrong' : 'here';
		return reading.marks[i] ?? '';
	}

	function change(update: () => void) {
		update();
		restart(false);
	}

	const seconds = $derived(
		limit ? Math.ceil((limit - elapsed) / 1000) : Math.floor(elapsed / 1000)
	);
	const time = $derived(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
	const accuracy = $derived(
		result?.accuracy == null ? '—' : `${formatNumber(result.accuracy, 'en-IN', 1)}%`
	);
	const one = (n: number) => formatNumber(n, 'en-IN', 1);
	const whole = (n: number) => formatNumber(n, 'en-IN', 0);
</script>

<Workspace>
	<section class="card panel" aria-labelledby="typing-setup">
		<h2 id="typing-setup">{tr('Set up your test')}</h2>
		<fieldset aria-labelledby="typing-setup" disabled={phase === 'running'}>
			<Segmented
				label={tr('Language to type')}
				bind:value={
					() => language,
					(next) =>
						change(() => {
							language = next;
							if (choice !== 'own') choice = 0;
						})
				}
				options={[
					{ value: 'en', label: 'English' },
					{ value: 'hi', label: 'हिन्दी' }
				]}
			/>
			<div class="pair">
				<label>
					{tr('Passage')}
					<select class="input" bind:value={() => choice, (next) => change(() => (choice = next))}>
						{#each PASSAGES[language] as passage, i (passage.name)}
							<option value={i} lang={language}>{passage.name}</option>
						{/each}
						<option value="own">{tr('Your own passage')}</option>
					</select>
				</label>
				<label>
					{tr('Time')}
					<select
						class="input"
						bind:value={() => minutes, (next) => change(() => (minutes = next))}
					>
						{#each TIMES as m (m)}
							<option value={m}>
								{tr(m === 1 ? '{count} minute' : '{count} minutes', { count: m })}
							</option>
						{/each}
						<option value={0}>{tr('Until the passage ends')}</option>
					</select>
				</label>
			</div>
			{#if choice === 'own'}
				<label>
					{tr('Your passage')}
					<textarea
						class="input"
						dir="auto"
						rows="4"
						maxlength={MAX_PASSAGE}
						autocomplete="off"
						spellcheck="false"
						placeholder={tr('Paste or type the text to practise')}
						bind:value={() => own, (next) => change(() => (own = next))}></textarea>
				</label>
			{/if}
		</fieldset>
		<label class="check">
			<input type="checkbox" bind:checked={marking} />
			<span>{tr('Show my place and mistakes as I type')}</span>
		</label>
		{#if language === 'hi'}
			<p class="hint">
				{tr(
					'Switch your keyboard to a Hindi layout that types Unicode, such as InScript or a phonetic one.'
				)}
			</p>
		{/if}
	</section>

	<section class="card panel" aria-labelledby="typing-test">
		<div class="row between">
			<h2 id="typing-test">{tr('Type this')}</h2>
			<p role="timer" aria-live="off" class="clock">
				<span class="hint">{limit ? tr('Time left') : tr('Time')}</span>
				<strong class="mono">{time}</strong>
			</p>
		</div>
		{#if words.length}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				bind:this={sheet}
				class="passage"
				role="region"
				aria-label={tr('Passage')}
				tabindex="0"
				lang={language}
				dir="auto"
			>
				{#each words as word, i (i)}{i ? ' ' : ''}<span data-word={i} class={mark(i)}>
						{word}
					</span>{/each}
			</div>
			<label>
				{tr('Type here')}
				<textarea
					bind:this={box}
					class="input typing"
					rows="3"
					dir="auto"
					lang={language}
					autocomplete="off"
					autocapitalize="off"
					autocorrect="off"
					spellcheck="false"
					readonly={phase === 'done'}
					value={typed}
					oninput={(e) => {
						read(e.currentTarget.value);
						if (phase === 'done') e.currentTarget.value = typed;
					}}
					oncompositionstart={() => (composing = true)}
					oncompositionend={(e) => {
						composing = false;
						// Browsers differ on whether the text changes before or after this.
						const field = e.currentTarget;
						void tick().then(() => read(field.value));
					}}
					onpaste={block}
					ondrop={block}></textarea>
			</label>
			<div class="row">
				{#if phase === 'running'}
					<Button icon="check" onclick={stop}>{tr('Finish now')}</Button>
				{/if}
				{#if phase !== 'ready'}
					<Button icon="rotate-ccw" onclick={() => restart()}>{tr('Start again')}</Button>
				{/if}
				<p class="hint" role="status">
					{#if pasted}
						{tr('Pasting is off here, so the result is your own typing.')}
					{:else if phase === 'ready'}
						{tr('The clock starts with your first key.')}
					{/if}
				</p>
			</div>
			<p class="visually-hidden" aria-live="polite">{spoken}</p>
		{:else}
			<p class="hint">{tr('Add your own passage above to start.')}</p>
		{/if}
	</section>

	<div role="status">
		{#if result}
			<section class="card panel" aria-labelledby="typing-result" bind:this={outcome}>
				<h2 id="typing-result" tabindex="-1" bind:this={heading}>{tr('Your result')}</h2>
				<dl class="scores">
					<div class="main">
						<dt>{tr('Net speed')}</dt>
						<dd>{one(result.net)} <small>{tr('words per minute')}</small></dd>
					</div>
					<div>
						<dt>{tr('Gross speed')}</dt>
						<dd>{one(result.gross)} <small>{tr('words per minute')}</small></dd>
					</div>
					<div>
						<dt>{tr('Accuracy')}</dt>
						<dd>{accuracy}</dd>
					</div>
					<div>
						<dt>{tr('Key presses per hour')}</dt>
						<dd>{whole(result.hourly)}</dd>
					</div>
				</dl>
			</section>
		{/if}
	</div>
	{#if result}
		{@const mins = formatNumber(result.minutes, 'en-IN', 3)}
		<section class="card panel" aria-labelledby="typing-method">
			<h2 id="typing-method">{tr('How this is worked out')}</h2>
			<ul class="method">
				<li>
					{tr('Gross speed: {presses} key presses ÷ {size} ÷ {minutes} min = {value}', {
						presses: whole(reading.presses),
						size: STANDARD_WORD,
						minutes: mins,
						value: one(result.gross)
					})}
				</li>
				<li>
					{tr('Net speed: gross speed − mistakes ({mistakes}) ÷ {minutes} min = {value}', {
						mistakes: whole(reading.slips.length),
						minutes: mins,
						value: one(result.net)
					})}
				</li>
				<li>
					{tr('Accuracy: {right} of {compared} letters match = {value}', {
						right: whole(reading.right),
						compared: whole(reading.compared),
						value: accuracy
					})}
				</li>
				<li>
					{tr('Key presses per hour: {presses} ÷ {minutes} min × 60 = {value}', {
						presses: whole(reading.presses),
						minutes: mins,
						value: whole(result.hourly)
					})}
				</li>
			</ul>
			<p class="hint">
				{tr(
					'Each character and space counts as one key press. A wrong, missed or extra word is one mistake, and net speed never goes below 0.'
				)}
			</p>
			<p class="hint">
				{tr(
					'Exams count mistakes and key presses in their own ways, so this score won’t match a particular test.'
				)}
			</p>
			{#if reading.slips.length}
				<h3>{tr('Words to review')}</h3>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="slips" role="region" aria-label={tr('Words to review')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">{tr('In the passage')}</th>
								<th scope="col">{tr('You typed')}</th>
							</tr>
						</thead>
						<tbody lang={language}>
							{#each reading.slips.slice(0, MAX_SLIPS) as slip, i (i)}
								<tr>
									<td>
										{#if slip.expected}<bdi>{slip.expected}</bdi>{:else}
											<span class="hint">{tr('Extra word')}</span>
										{/if}
									</td>
									<td>
										{#if slip.typed}<bdi>{slip.typed}</bdi>{:else}
											<span class="hint">{tr('Missed')}</span>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if reading.slips.length > MAX_SLIPS}
					<p class="hint">
						{tr('{value}–{end} of {count}', {
							value: 1,
							end: MAX_SLIPS,
							count: whole(reading.slips.length)
						})}
					</p>
				{/if}
			{/if}
			<div class="row">
				<Button variant="primary" icon="rotate-ccw" onclick={() => restart()}>
					{tr('Try again')}
				</Button>
				{#if choice !== 'own'}
					<Button
						icon="arrow-right"
						onclick={() => {
							choice = ((choice as number) + 1) % PASSAGES[language].length;
							restart();
						}}
					>
						{tr('Next passage')}
					</Button>
				{/if}
			</div>
		</section>
	{/if}
</Workspace>

<style>
	fieldset {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		justify-items: start;
		gap: var(--s-4);
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}
	fieldset > :global(:not(.seg)) {
		width: 100%;
	}
	fieldset:disabled {
		opacity: 0.6;
	}
	.clock {
		display: flex;
		align-items: baseline;
		gap: var(--s-2);
	}
	.clock strong {
		font-size: var(--fs-24);
		font-variant-numeric: tabular-nums;
	}
	.passage {
		/* Room for a few lines above a phone's keyboard. */
		max-height: clamp(7.5rem, 30vh, 15rem);
		overflow-y: auto;
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-20);
		line-height: 1.8;
		overflow-wrap: anywhere;
	}
	.passage span {
		padding-block: 1px;
		border-radius: 4px;
	}
	.passage .right {
		color: var(--muted);
	}
	.passage .wrong,
	.passage .missed {
		color: var(--danger);
		text-decoration: underline wavy 1.5px;
		text-underline-offset: 4px;
	}
	.passage .missed {
		text-decoration: line-through 2px;
	}
	.passage .here {
		background: var(--surface);
		box-shadow: 0 0 0 2px var(--accent);
	}
	.check span {
		flex: 1;
	}
	.passage + label textarea.typing {
		font-family: inherit;
		font-size: var(--fs-20);
		line-height: 1.6;
	}
	.scores {
		margin: 0;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.2rem), 1fr));
		gap: var(--s-3);
	}
	.scores div {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.scores dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.scores dd {
		margin: 0;
		font-size: clamp(var(--fs-20), 5.5vw, var(--fs-24));
		font-weight: 700;
		overflow-wrap: normal;
		font-variant-numeric: tabular-nums;
	}
	.scores small {
		display: block;
		font-size: var(--fs-12);
		font-weight: 500;
		color: var(--muted);
	}
	.scores .main {
		background: var(--primary-soft);
	}
	.method {
		margin: 0;
		padding-inline-start: 1.2em;
		display: grid;
		gap: var(--s-1);
	}
	h3 {
		font-size: var(--fs-16);
	}
	.slips {
		max-height: 18rem;
		overflow: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: var(--s-2);
		text-align: start;
		border-bottom: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	th {
		font-size: var(--fs-14);
		color: var(--muted);
	}
</style>
