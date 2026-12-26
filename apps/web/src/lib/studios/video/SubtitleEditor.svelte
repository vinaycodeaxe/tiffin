<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { phrase, uiLabel, type TFile, type ToolMeta, type UiMessage } from '@tiffin/core';
	import {
		byTime,
		changeRate,
		decodeSubtitles,
		encodings,
		findIssues,
		fixOverlaps,
		frameRates,
		issueLabels,
		matchEnds,
		MAX_CUES,
		MAX_SUBTITLE_BYTES,
		mergeCues,
		moveCue,
		newCue,
		openSubtitles,
		readingSpeed,
		readStamp,
		SAMPLE_SRT,
		saveSubtitles,
		shiftCues,
		showingAt,
		splitCue,
		stamp,
		visibleText,
		type EditCue,
		type SubtitleFormat
	} from '@tiffin/tools/lib/subtitle-edit';
	import { fileError } from '#lib/files.js';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { studioDownloads } from '../downloads';
	import { picked } from '../file-selection';
	import Workspace from '../publishing/Workspace.svelte';
	import Clip from './Clip.svelte';
	import { MediaJob } from './job.svelte.js';
	import Progress from './Progress.svelte';
	import TimeField from './TimeField.svelte';

	let { tool, takeFiles, accept }: { tool: ToolMeta; takeFiles: () => TFile[]; accept: string[] } =
		$props();

	const UNDO_STEPS = 100;
	/** Pixels, growing with the reader's text size. Every row has the same height, so only those in view need to exist. */
	const ROW = Math.max(
		60,
		Math.ceil(3.75 * parseFloat(getComputedStyle(document.documentElement).fontSize))
	);
	const TEXTS = ['application/x-subrip', 'text/vtt', '.srt', '.vtt'];

	// svelte-ignore state_referenced_locally (a studio belongs to one tool)
	const job = new MediaJob(tool);
	const downloads = studioDownloads();
	let source = $state.raw<{ name: string; bytes: Uint8Array | null }>();
	let encoding = $state('utf-8');
	let guessed = $state(false);
	let header = '';
	let format = $state<SubtitleFormat>('srt');
	let cues = $state.raw<EditCue[]>([]);
	/** The lines as they were opened or last downloaded. */
	let kept = $state.raw<EditCue[]>([]);
	let past = $state.raw<EditCue[][]>([]);
	let future = $state.raw<EditCue[][]>([]);
	/** Typing in one line is one step to undo, not one for each letter. */
	let typing: number | null = null;
	let selected = $state(0);
	let nextId = 1;

	let video = $state.raw<TFile>();
	let player = $state<HTMLMediaElement>();
	let now = $state(0);
	let until = 0;
	let frame = 0;

	let list = $state<HTMLElement>();
	let editor = $state<HTMLTextAreaElement>();
	let top = $state(0);
	let view = $state(400);

	let fix = $state<'move' | 'match' | 'rate'>('move');
	let move = $state(0);
	let onward = $state(false);
	let first = $state<number>();
	let last = $state<number>();
	let made = $state(25);
	let plays = $state(23.976);

	let notes = $state.raw<UiMessage[]>([]);
	/** What just happened, shown in the card it happened in. */
	let place = $state<'lines' | 'line' | 'timing' | 'save'>('lines');
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

	/** Hours only when there are any, so both times fit on a phone. */
	const brief = $derived((ms: number) =>
		stamp(ms, point).slice((cues.at(-1)?.end ?? 0) < 3_600_000 ? 3 : 0)
	);
	const most = MAX_CUES.toLocaleString(language.current);
	const index = $derived(
		Math.max(
			0,
			cues.findIndex((c) => c.id === selected)
		)
	);
	const cue = $derived(cues[index]);
	const point = $derived(format === 'vtt' ? '.' : ',');
	const issues = $derived(findIssues(cues));
	const overlaps = $derived([...issues.values()].filter((list) => list.includes('overlap')).length);
	const from = $derived(Math.max(0, Math.floor(top / ROW) - 5));
	const rows = $derived(cues.slice(from, from + Math.ceil(view / ROW) + 10));
	const showing = $derived(player ? showingAt(cues, now) : []);
	const changed = $derived(cues !== kept);

	function fail(e: unknown, where = place) {
		place = where;
		status = '';
		error = typeof e === 'string' ? e : fileError(e);
	}

	function load(text: string, name: string, bytes: Uint8Array | null) {
		const file = openSubtitles(text);
		if (!file.cues.length) {
			place = 'lines';
			error = phrase('No subtitles were found in “{name}”.', { name });
			return;
		}
		source = { name, bytes };
		({ format, header, notes } = file);
		cues = kept = file.cues;
		reset();
	}

	function reset() {
		past = future = [];
		typing = null;
		nextId = Math.max(0, ...cues.map((c) => c.id)) + 1;
		selected = cues[0]?.id ?? 0;
		first = last = undefined;
		status = '';
		list?.scrollTo(0, 0);
	}

	async function open(files: TFile[]) {
		error = status = '';
		const picture = files.find((f) => f.type.startsWith('video/'));
		const text = files.find((f) => f !== picture);
		if (picture) video = picture;
		if (!text) return;
		if (text.blob.size > MAX_SUBTITLE_BYTES)
			return fail(tr('Use a subtitle file up to 5 MB.'), 'lines');
		try {
			const bytes = new Uint8Array(await text.blob.arrayBuffer());
			const read = decodeSubtitles(bytes);
			encoding = read.encoding;
			guessed = !read.sure;
			load(read.text, text.name, bytes);
		} catch (e) {
			fail(e, 'lines');
		}
	}

	function decodeAgain(label: string) {
		if (!source?.bytes) return;
		encoding = label;
		load(decodeSubtitles(source.bytes, label).text, source.name, source.bytes);
	}

	function start() {
		error = '';
		source = { name: 'subtitles.srt', bytes: null };
		guessed = false;
		format = 'srt';
		header = '';
		notes = [];
		cues = kept = [{ id: 1, start: 0, end: 2000, text: '' }];
		reset();
		void tick().then(() => editor?.focus());
	}

	async function sample() {
		error = '';
		guessed = false;
		load(SAMPLE_SRT, 'sample.srt', null);
		const files = await job.run([], { action: 'sample' }, uiLabel('Making the sample video…'));
		if (files) video = files[0];
	}

	function clear() {
		if (changed && !confirm(tr('Close these subtitles without downloading your changes?'))) return;
		job.stop();
		source = video = undefined;
		cues = kept = [];
		error = status = job.error = '';
		notes = [];
	}

	/** Every change goes through here, so each one can be undone. */
	function commit(
		next: EditCue[],
		where: typeof place,
		message: UiMessage = '',
		step: number | null = null
	) {
		if (step === null || step !== typing) past = [...past.slice(1 - UNDO_STEPS), cues];
		typing = step;
		future = [];
		cues = next;
		place = where;
		status = message;
		error = '';
	}

	function travel(undo: boolean) {
		const [here, there] = undo ? [past, future] : [future, past];
		const target = here.at(-1);
		if (!target) return;
		const at = index;
		if (undo) [past, future] = [here.slice(0, -1), [...there, cues]];
		else [past, future] = [[...there, cues], here.slice(0, -1)];
		cues = target;
		typing = null;
		place = 'lines';
		error = '';
		status = undo ? 'Undone.' : 'Redone.';
		if (!cues.some((c) => c.id === selected)) select(at);
	}

	function retime(change: () => EditCue[], message: UiMessage) {
		try {
			commit(change(), 'timing', message);
		} catch (e) {
			fail(e, 'timing');
		}
	}

	function edit(part: Partial<EditCue>) {
		if (!cue) return;
		const text = part.start === undefined && part.end === undefined;
		const next = cues.map((c) => (c === cue ? { ...c, ...part } : c));
		commit(text ? next : byTime(next), 'line', '', text ? cue.id : null);
		if (!text) void tick().then(() => reveal());
	}

	function reveal(at = index) {
		if (!list) return;
		if (at * ROW < list.scrollTop) list.scrollTop = at * ROW;
		else if ((at + 1) * ROW > list.scrollTop + list.clientHeight)
			list.scrollTop = (at + 1) * ROW - list.clientHeight;
	}

	function select(at: number, seek = true) {
		const wanted = cues[Math.max(0, Math.min(cues.length - 1, at))];
		if (!wanted) return;
		selected = wanted.id;
		typing = null;
		reveal(cues.indexOf(wanted));
		// Show this line over the picture, unless the video is being watched.
		if (seek && player?.paused && player.readyState) player.currentTime = wanted.start / 1000;
	}

	function listKeys(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const page = Math.max(1, Math.floor(view / ROW) - 1);
		const to = {
			ArrowUp: index - 1,
			ArrowDown: index + 1,
			PageUp: index - page,
			PageDown: index + page,
			Home: 0,
			End: cues.length - 1
		}[event.key];
		if (to !== undefined) select(to);
		else if (event.key === 'Enter') editor?.focus();
		else if (event.key === 'Delete') remove();
		else return;
		event.preventDefault();
	}

	function shortcuts(event: KeyboardEvent) {
		if (!(event.ctrlKey || event.metaKey) || event.altKey || !source) return;
		// Text fields have their own undo.
		if ((event.target as HTMLElement).closest('input, textarea')) return;
		const key = event.key.toLowerCase();
		if (key !== 'z' && key !== 'y') return;
		event.preventDefault();
		travel(key === 'z' && !event.shiftKey);
	}

	function insert() {
		if (cues.length >= MAX_CUES)
			return fail(tr('Use a file with up to {count} lines.', { count: most }), 'lines');
		const added = newCue(cues, player ? now : (cue?.start ?? 0), nextId++);
		commit(
			byTime([...cues, added]),
			'line',
			phrase('Line added at {time}.', { time: stamp(added.start, point) })
		);
		selected = added.id;
		void tick().then(() => {
			reveal();
			editor?.focus();
		});
	}

	function remove() {
		if (!cue || cues.length < 2) return;
		const gone = index;
		commit(
			cues.filter((c) => c !== cue),
			'line',
			phrase('Line {index} deleted. Undo brings it back.', { index: gone + 1 })
		);
		select(gone);
	}

	function split() {
		if (!cue || !editor) return;
		try {
			const parts = splitCue(cue, nextId, editor.selectionStart);
			nextId++;
			commit(
				cues.flatMap((c) => (c === cue ? parts : [c])),
				'line',
				uiLabel('Line split in two.')
			);
		} catch (e) {
			fail(e, 'line');
		}
	}

	function join() {
		const next = cues[index + 1];
		if (!cue || !next) return;
		commit(
			cues.flatMap((c) => (c === cue ? [mergeCues(cue, next)] : c === next ? [] : [c])),
			'line',
			uiLabel('Joined with the next line.')
		);
	}

	function tidy() {
		const at = index;
		const done = fixOverlaps(cues);
		commit(
			done.cues,
			'lines',
			phrase('Lines shortened: {trimmed}. Lines joined because they start together: {merged}.', {
				trimmed: done.trimmed,
				merged: done.merged
			})
		);
		if (!cues.some((c) => c.id === selected)) select(at);
	}

	function nextIssue() {
		const after = cues.findIndex((c, i) => i > index && issues.has(c.id));
		select(after < 0 ? cues.findIndex((c) => issues.has(c.id)) : after);
		list?.focus({ preventScroll: true });
	}

	function applyMove() {
		const ms = Math.round(move * 1000);
		retime(
			() => shiftCues(cues, ms, onward ? index : 0),
			move > 0
				? phrase('Moved later by {seconds} s.', { seconds: move })
				: phrase('Moved earlier by {seconds} s.', { seconds: -move })
		);
	}

	function save() {
		place = 'save';
		error = '';
		try {
			const type = format === 'srt' ? 'application/x-subrip' : 'text/vtt';
			const text = saveSubtitles(cues, format, format === 'vtt' ? header : '');
			const base = source?.name.replace(/\.[^.]*$/, '') || 'subtitles';
			downloads.save({ name: `${base}.${format}`, type, blob: new Blob([text], { type }) });
			kept = cues;
			const empty = cues.filter((c) => !c.text.trim()).length;
			status = empty
				? phrase('Subtitles downloaded. Lines left out because they have no text: {count}.', {
						count: empty
					})
				: uiLabel('Subtitles downloaded.');
		} catch {
			error = 'Could not start the download. Check the browser’s download settings.';
		}
	}

	function follow() {
		cancelAnimationFrame(frame);
		if (!player) return;
		now = Math.round(player.currentTime * 1000);
		if (until && now >= until) {
			// Skipping ahead by hand is a choice to keep watching.
			if (now < until + 500) player.pause();
			until = 0;
		}
		if (!player.paused) frame = requestAnimationFrame(follow);
	}

	$effect(() => {
		const element = player;
		if (!element) return;
		const events = ['play', 'pause', 'seeking', 'seeked', 'loadedmetadata'];
		for (const name of events) element.addEventListener(name, follow);
		return () => {
			cancelAnimationFrame(frame);
			until = now = 0;
			for (const name of events) element.removeEventListener(name, follow);
		};
	});

	function playLine() {
		if (!player || !cue) return;
		player.currentTime = cue.start / 1000;
		until = cue.end;
		void player.play().catch(() => {});
	}

	function findNow() {
		const at = cues.findIndex((c) => c.end > now);
		select(at < 0 ? cues.length - 1 : at, false);
	}

	const atTop = (c: EditCue) =>
		/\{\\an[789]\}/.test(c.text) || /(?:^|\s)line:0(?:[%,\s]|$)/.test(c.settings ?? '');

	beforeNavigate((navigation) => {
		if (!changed) return;
		// Closing or reloading the page gets the browser's own question instead.
		if (
			navigation.type === 'leave' ||
			!confirm(tr('Leave without downloading your changes to the subtitles?'))
		)
			navigation.cancel();
	});

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
	});
</script>

<svelte:window onkeydown={shortcuts} />

{#snippet outcome(where: typeof place)}
	<p class="outcome" role="status">{place === where ? tr(status) : ''}</p>
	{#if error && place === where}<p role="alert">{tr(error)}</p>{/if}
{/snippet}

{#snippet moment(label: string, set: (ms: number) => void)}
	{#if player}
		<Button size="sm" icon="timer" onclick={() => set(now)}>{label}</Button>
	{/if}
{/snippet}

<Workspace>
	{#if !source}
		<DropZone
			accept={TEXTS}
			multiple={false}
			paste
			variant="hero"
			title={tr('Open a subtitle file')}
			hint={tr('SRT or VTT, up to 5 MB and {count} lines', { count: most })}
			onfiles={(files: File[]) => void open(files.map(picked))}
			onreject={fail}
			onsample={sample}
			next={() => list}
		>
			{#snippet alternate()}
				<Button size="lg" icon="plus" onclick={start}>{tr('Start new subtitles')}</Button>
			{/snippet}
		</DropZone>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
	{/if}
	{#if source || video}
		<div class="desk" class:empty={!source}>
			<div class="film">
				<Clip
					kind="video"
					title={tr('Video (optional)')}
					choose={tr('Choose video')}
					replace={tr('Replace video')}
					remove={tr('Remove video')}
					hint={tr('Watch your subtitles as you edit')}
					file={video}
					accept={accept.filter((type) => type.startsWith('video/'))}
					disabled={job.busy}
					bind:player
					onfile={(file: TFile) => (video = file)}
					onremove={() => (video = undefined)}
				>
					{#snippet overlay()}
						<!-- The same words are in the list and the text box. -->
						<div class="overlay" aria-hidden="true">
							<div>
								{#each showing.filter(atTop) as c (c.id)}
									<p dir="auto">{visibleText(c)}</p>
								{/each}
							</div>
							<div>
								{#each showing.filter((c) => !atTop(c)) as c (c.id)}
									<p dir="auto">{visibleText(c)}</p>
								{/each}
							</div>
						</div>
					{/snippet}
					{#snippet tools()}
						{#if cue && player}
							<div class="row">
								<Button size="sm" icon="play" onclick={playLine}>{tr('Play this line')}</Button>
								<Button size="sm" icon="arrow-down" onclick={findNow}>
									{tr('Find the line at this moment')}
								</Button>
							</div>
						{/if}
					{/snippet}
				</Clip>
				<Progress {job} label={tr('Sample video progress')} />
			</div>
			{#if source}
				<section class="card panel lines" aria-label={tr('Lines')}>
					<div class="row between">
						<h2>{tr('Lines ({count})', { count: cues.length })}</h2>
						<Button
							size="sm"
							variant="ghost"
							icon="x"
							onclick={() => {
								clear();
								void focusFile();
							}}
						>
							{tr('Close subtitles')}
						</Button>
					</div>
					<div class="row">
						<Button size="sm" icon="undo-2" disabled={!past.length} onclick={() => travel(true)}>
							{tr('Undo')}
						</Button>
						<Button size="sm" icon="redo-2" disabled={!future.length} onclick={() => travel(false)}>
							{tr('Redo')}
						</Button>
						<Button size="sm" icon="plus" onclick={insert}>{tr('Add line')}</Button>
					</div>
					{@render outcome('lines')}
					{#if guessed && source.bytes}
						<div class="tile fields">
							<p>
								{tr(
									'This file doesn’t say how its letters are stored. If they look wrong, choose another alphabet.'
								)}
							</p>
							<label>
								{tr('Alphabet')}
								<select
									class="input"
									value={encoding}
									disabled={!!past.length}
									onchange={(e) => decodeAgain(e.currentTarget.value)}
								>
									{#each encodings as option (option.value)}
										<option value={option.value}>{tr(option.label)}</option>
									{/each}
								</select>
							</label>
						</div>
					{/if}
					{#each notes as note, i (i)}<p class="hint">{tr(note)}</p>{/each}
					<div
						class="list"
						role="listbox"
						tabindex="0"
						aria-label={tr('Subtitle lines')}
						aria-activedescendant={rows.some((c) => c === cue) ? `cue-${selected}` : undefined}
						bind:this={list}
						bind:clientHeight={view}
						style:height="{cues.length * ROW + 2}px"
						onscroll={(e) => (top = e.currentTarget.scrollTop)}
						onkeydown={listKeys}
					>
						<div class="all" role="presentation" style:height="{cues.length * ROW}px">
							{#each rows as c, i (c.id)}
								{@const problems = issues.get(c.id)}
								<!-- svelte-ignore a11y_click_events_have_key_events (the list has the keys) -->
								<div
									id="cue-{c.id}"
									class="cue"
									class:on={player && c.start <= now && now < c.end}
									role="option"
									tabindex="-1"
									aria-selected={c === cue}
									aria-posinset={from + i + 1}
									aria-setsize={cues.length}
									style:top="{(from + i) * ROW}px"
									style:height="{ROW}px"
									onclick={() => select(from + i)}
								>
									<span class="when mono">
										{from + i + 1}
										<span dir="ltr">{brief(c.start)} → {brief(c.end)}</span>
										{#if problems}
											<span class="problem">
												<Icon name="triangle-exclamation-point" size={14} />
												<span class="visually-hidden">
													{problems.map((p) => tr(issueLabels[p])).join('. ')}
												</span>
											</span>
										{/if}
									</span>
									<span class="words" dir="auto">{visibleText(c) || tr('No text')}</span>
								</div>
							{/each}
						</div>
					</div>
					<div class="row between">
						<span class="hint">
							{issues.size
								? tr('Lines to check: {count}', { count: issues.size })
								: tr('No problems found')}
						</span>
						{#if issues.size}
							<Button size="sm" icon="arrow-down" onclick={nextIssue}>{tr('Next problem')}</Button>
						{/if}
						{#if overlaps}
							<Button size="sm" icon="wand-sparkles" onclick={tidy}>
								{tr('Fix overlaps ({count})', { count: overlaps })}
							</Button>
						{/if}
					</div>
				</section>
				<div class="work fields">
					{#if cue}
						<section class="card panel" aria-label={tr('This line')}>
							<div class="row between">
								<h2>{tr('Line {index} of {count}', { index: index + 1, count: cues.length })}</h2>
								<div class="row">
									<Button
										size="sm"
										icon="arrow-up"
										disabled={!index}
										aria-label={tr('Previous line')}
										onclick={() => select(index - 1)}
									/>
									<Button
										size="sm"
										icon="arrow-down"
										disabled={index === cues.length - 1}
										aria-label={tr('Next line')}
										onclick={() => select(index + 1)}
									/>
								</div>
							</div>
							<label>
								{tr('Text')}
								<textarea
									class="input"
									rows="3"
									dir="auto"
									bind:this={editor}
									value={cue.text}
									oninput={(e) => edit({ text: e.currentTarget.value })}></textarea>
							</label>
							<div class="times">
								<div class="fields time">
									<TimeField
										label={tr('Starts')}
										value={cue.start}
										example={stamp(65_500, point)}
										format={(ms: number) => stamp(ms, point)}
										parse={readStamp}
										onset={(start: number) => edit({ start })}
									/>
									{@render moment(tr('Start at video time'), (start) => edit({ start }))}
								</div>
								<div class="fields time">
									<TimeField
										label={tr('Ends')}
										value={cue.end}
										example={stamp(65_500, point)}
										format={(ms: number) => stamp(ms, point)}
										parse={readStamp}
										onset={(end: number) => edit({ end })}
									/>
									{@render moment(tr('End at video time'), (end) => edit({ end }))}
								</div>
							</div>
							<div class="row" role="group" aria-label={tr('Move this line')}>
								{#each [-0.5, -0.1, 0.1, 0.5] as step (step)}
									<Button
										size="sm"
										disabled={cue.start + step * 1000 < 0}
										onclick={() => edit(moveCue(cue, step * 1000))}
									>
										{step < 0
											? tr('{seconds} s earlier', { seconds: -step })
											: tr('{seconds} s later', { seconds: step })}
									</Button>
								{/each}
							</div>
							<div class="row">
								<Button size="sm" icon="scissors" onclick={split}>
									{tr('Split at the cursor')}
								</Button>
								<Button size="sm" disabled={index === cues.length - 1} onclick={join}>
									{tr('Join with the next line')}
								</Button>
								<Button
									size="sm"
									variant="ghost"
									icon="trash"
									disabled={cues.length < 2}
									onclick={remove}
								>
									{tr('Delete line')}
								</Button>
							</div>
							<p class="hint">
								{tr('{seconds} s · {speed} characters a second', {
									seconds: Math.max(0, (cue.end - cue.start) / 1000).toFixed(1),
									speed: cue.end > cue.start ? Math.round(readingSpeed(cue)) : '–'
								})}
							</p>
							{#if issues.get(cue.id)}
								<p class="tile check-this">
									<Icon name="triangle-exclamation-point" size={18} />
									<span>
										{#each issues.get(cue.id) ?? [] as issue (issue)}
											<span>{tr(issueLabels[issue])}</span>
										{/each}
									</span>
								</p>
							{/if}
							{@render outcome('line')}
						</section>
					{/if}
					<section class="card panel" aria-label={tr('Fix timing')}>
						<h2>{tr('Fix timing')}</h2>
						<div>
							<Segmented
								label={tr('How to fix the timing')}
								options={[
									{ value: 'move', label: 'Move all lines' },
									{ value: 'match', label: 'Match two times' },
									{ value: 'rate', label: 'Change frame rate' }
								]}
								bind:value={fix}
							/>
						</div>
						{#if fix === 'move'}
							<label>
								{tr('Seconds to move (− for earlier)')}
								<input class="input" type="number" step="0.1" bind:value={move} />
							</label>
							<label class="check">
								<input type="checkbox" bind:checked={onward} />
								<span>
									{tr('Only line {index} and the ones after it', { index: index + 1 })}
								</span>
							</label>
							<div class="row">
								<Button
									icon="arrow-left-right"
									disabled={!move || !Number.isFinite(move)}
									onclick={applyMove}
								>
									{tr('Move lines')}
								</Button>
							</div>
						{:else if fix === 'match'}
							<p class="hint">
								{tr(
									'For subtitles that drift. Enter when the first and last lines should start, and every line between them follows.'
								)}
							</p>
							{@const [a, z] = [cues[0], cues.at(-1)]}
							{#if a && z}
								<div class="times">
									<div class="fields time">
										<TimeField
											label={tr('First line should start at')}
											live
											value={first ?? a.start}
											example={stamp(65_500, point)}
											format={(ms: number) => stamp(ms, point)}
											parse={readStamp}
											onset={(ms: number) => (first = ms)}
										/>
										<p class="hint quote" dir="auto">{visibleText(a)}</p>
										{@render moment(tr('Use video time for the first line'), (ms) => (first = ms))}
									</div>
									<div class="fields time">
										<TimeField
											label={tr('Last line should start at')}
											live
											value={last ?? z.start}
											example={stamp(65_500, point)}
											format={(ms: number) => stamp(ms, point)}
											parse={readStamp}
											onset={(ms: number) => (last = ms)}
										/>
										<p class="hint quote" dir="auto">{visibleText(z)}</p>
										{@render moment(tr('Use video time for the last line'), (ms) => (last = ms))}
									</div>
								</div>
								<div class="row">
									<Button
										icon="scaling"
										disabled={first === undefined && last === undefined}
										onclick={() => {
											retime(
												() => matchEnds(cues, first ?? a.start, last ?? z.start),
												uiLabel('Every line was moved to fit.')
											);
											if (!error) first = last = undefined;
										}}
									>
										{tr('Stretch to fit')}
									</Button>
								</div>
							{/if}
						{:else}
							<p class="hint">
								{tr(
									'For subtitles made for a copy of the film that ran at another speed, often 25 instead of 23.976.'
								)}
							</p>
							<div class="pair">
								<label>
									{tr('Subtitles were made for')}
									<select class="input" bind:value={made}>
										{#each frameRates as rate (rate)}
											<option value={rate}>{tr('{rate} frames a second', { rate })}</option>
										{/each}
									</select>
								</label>
								<label>
									{tr('Your video runs at')}
									<select class="input" bind:value={plays}>
										{#each frameRates as rate (rate)}
											<option value={rate}>{tr('{rate} frames a second', { rate })}</option>
										{/each}
									</select>
								</label>
							</div>
							<div class="row">
								<Button
									icon="gauge"
									disabled={made === plays}
									onclick={() =>
										retime(
											() => changeRate(cues, made, plays),
											phrase('Timing changed from {made} to {plays} frames a second.', {
												made,
												plays
											})
										)}
								>
									{tr('Convert the timing')}
								</Button>
							</div>
						{/if}
						{@render outcome('timing')}
					</section>
					<section class="card panel" aria-label={tr('Save subtitles')}>
						<h2>{tr('Save subtitles')}</h2>
						<div>
							<Segmented
								label={tr('File format')}
								options={[
									{ value: 'srt', label: 'SRT' },
									{ value: 'vtt', label: 'WebVTT' }
								]}
								bind:value={format}
							/>
						</div>
						<p class="hint">
							{format === 'srt'
								? tr('SRT works in almost every player, TV and video site.')
								: tr('WebVTT is for web pages and some video sites.')}
						</p>
						<div class="row">
							<Button variant="primary" icon="download" onclick={save}>
								{format === 'srt' ? tr('Download SRT') : tr('Download WebVTT')}
							</Button>
							<span class="hint">
								{changed ? tr('You have changes to download.') : ''}
							</span>
						</div>
						{@render outcome('save')}
					</section>
				</div>
			{/if}
		</div>
	{/if}
</Workspace>

<style>
	/* The words wrap beside the box, not under it. */
	.check span {
		flex: 1 1 10rem;
		min-width: 0;
	}
	.desk {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	.film {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 900px) {
		.desk:not(.empty) {
			grid-template-columns: minmax(0, 1fr) minmax(340px, 40%);
			grid-template-rows: auto 1fr;
		}
		.film {
			grid-area: 1 / 1;
		}
		.lines {
			grid-area: 1 / 2 / span 2;
		}
		.work {
			grid-area: 2 / 1;
		}
	}
	.overlay {
		position: absolute;
		inset: 5% 4% max(16%, 4.25rem);
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		container-type: size;
		color: #fff;
		text-align: center;
		pointer-events: none;
	}
	.overlay p {
		width: fit-content;
		margin: 0 auto;
		padding: 0.1em 0.4em;
		background: rgb(0 0 0 / 70%);
		font-size: clamp(0.875rem, 5cqw, 1.75rem);
		font-weight: 600;
		line-height: 1.3;
		white-space: pre-line;
	}
	.list {
		position: relative;
		min-height: 180px;
		max-height: 45vh;
		overflow-y: auto;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
	}
	@media (min-width: 900px) {
		.list {
			max-height: 64vh;
		}
	}
	.all {
		position: relative;
	}
	.cue {
		position: absolute;
		inset-inline: 0;
		display: grid;
		align-content: center;
		gap: 2px;
		padding-inline: var(--s-3);
		border-bottom: 1px solid var(--line);
		border-inline-start: 4px solid transparent;
		cursor: pointer;
	}
	.cue:hover {
		background: var(--tile);
	}
	.cue.on {
		border-inline-start-color: var(--accent);
	}
	.cue[aria-selected='true'] {
		background: var(--tile-hover);
		outline: 2px solid var(--line-strong);
		outline-offset: -2px;
	}
	.when {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.problem {
		display: inline-flex;
		margin-inline-start: auto;
		color: var(--warning);
	}
	.words {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--fs-14);
	}
	.times {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
		gap: var(--s-4);
	}
	.time {
		gap: var(--s-2);
		justify-items: start;
	}
	.time :global(> div) {
		width: 100%;
	}
	.quote {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 100%;
	}
	.outcome {
		font-size: var(--fs-14);
	}
	/* Always there, so news is announced, but without a gap of its own while empty. */
	.outcome:empty {
		position: absolute;
	}
	.check-this {
		display: flex;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	.check-this > span {
		display: grid;
	}
	.check-this :global(svg) {
		flex: none;
		color: var(--warning);
	}
	.work textarea {
		font-family: var(--font-ui);
	}
</style>
