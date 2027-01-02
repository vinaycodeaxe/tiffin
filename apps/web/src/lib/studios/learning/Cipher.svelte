<script lang="ts">
	import { language as spoken, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { extFromMime, sniffMime, uiLabel } from '@tiffin/core';
	import { fold } from '@tiffin/tools/security/cipher/fold';
	import type { Progress } from '@tiffin/tools/security/cipher/find';
	import type { Language } from '@tiffin/tools/security/cipher/language';
	import {
		asBytes,
		asText,
		follow,
		methodFor,
		readable,
		type Step,
		type Value
	} from '@tiffin/tools/security/cipher/methods';
	import { loadAhead } from '#lib/ahead.js';
	import { link } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { studioDownloads } from '../downloads';
	import Workspace from '../publishing/Workspace.svelte';
	import type { Answer, Search } from './cipher.worker';
	import { keyOf, nameOf } from './cipher-names';
	import { samples } from './cipher-samples';
	import CipherSteps from './CipherSteps.svelte';
	import LetterChart from './LetterChart.svelte';

	const LANGUAGE: Record<Language, string> = {
		en: uiLabel('English'),
		de: uiLabel('German'),
		fr: uiLabel('French'),
		es: uiLabel('Spanish'),
		id: uiLabel('Indonesian'),
		nl: uiLabel('Dutch'),
		pl: uiLabel('Polish'),
		pt: uiLabel('Portuguese'),
		tr: uiLabel('Turkish'),
		vi: uiLabel('Vietnamese')
	};
	/** In a sentence, some languages write it in another way than on its own: “inglés”. */
	const inSentence = (language: Language) =>
		new Intl.DisplayNames([spoken.current], { type: 'language' }).of(language) ?? language;
	const LONGEST = 50_000;
	const EXAMPLE = 'Khoor, zruog!';

	let way = $state<'decode' | 'encode'>('decode');
	let pasted = $state('');
	let message = $state('');
	/** Steps that somebody chose or changed. Until then, the likeliest ones count. */
	let own = $state.raw<Step[]>();
	let hiding = $state.raw<Step[]>([{ id: 'caesar', settings: { places: 3 } }]);
	let progress = $state.raw<Progress>();
	let usual = $state.raw<Record<Language, number[]>>();
	let searching = $state(false);
	let failed = $state(false);
	let sample = 0;
	const downloads = studioDownloads();

	let worker: Worker | undefined;
	let id = 0;
	/** The search and the text that `progress` belongs to. */
	let answered = 0;
	let searched = '';
	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => {
		clearTimeout(timer);
		worker?.terminate();
	});

	function begin() {
		if (worker) return worker;
		const made = new Worker(new URL('./cipher.worker.ts', import.meta.url), {
			type: 'module',
			name: 'tiffin-cipher'
		});
		made.onmessage = ({ data }: MessageEvent<Answer>) => {
			if (data.id !== id) return;
			if ('failed' in data) return fail();
			({ progress, usual } = data);
			answered = id;
			searching = data.progress.done < 1;
		};
		made.onerror = (event) => {
			event.preventDefault();
			fail();
		};
		return (worker = made);
	}
	// Before somebody has typed something, also for using it offline later.
	onMount(() =>
		loadAhead(() => {
			begin().postMessage({ id: 0, text: '', load: true } satisfies Search);
			return Promise.resolve();
		})
	);
	function fail() {
		worker?.terminate();
		worker = undefined;
		searching = false;
		failed = true;
	}
	function search(after: number) {
		clearTimeout(timer);
		failed = false;
		own = undefined;
		id++;
		// While somebody types, the last reading stays until the next one. It says nothing about another text.
		if (!pasted.startsWith(searched) && !searched.startsWith(pasted)) progress = undefined;
		searched = pasted;
		searching = !!pasted.trim();
		if (!searching) {
			progress = undefined;
			worker?.postMessage({ id: 0, text: '' } satisfies Search);
			return;
		}
		const now = id;
		timer = setTimeout(
			() => begin().postMessage({ id: now, text: pasted, spoken: spoken.current } satisfies Search),
			after
		);
	}
	function stop() {
		clearTimeout(timer);
		if (answered !== id) progress = undefined;
		id++;
		worker?.postMessage({ id: 0, text: '' } satisfies Search);
		searching = false;
	}
	function read(text: string) {
		way = 'decode';
		pasted = text;
		search(0);
	}

	const findings = $derived(progress?.findings ?? []);
	/** Below zero, chance explains the text better than any reading, so there's no answer. */
	const best = $derived(findings[0] && findings[0].evidence >= 0 ? findings[0] : undefined);
	const steps = $derived(own ?? best?.steps ?? []);
	const input = $derived(pasted.trim());
	/** Mostly letters other than A to Z, which no cipher here changes. */
	const foreign = $derived.by(() => {
		if (own || steps.length) return false;
		const all = input.match(/\p{L}/gu) ?? [];
		return all.filter((letter) => !/\p{Script=Latin}/u.test(letter)).length > all.length / 2;
	});
	const reading = $derived(follow(input, steps, 'decode'));
	const result = $derived(
		reading.stuck === undefined ? (reading.values.at(-1) ?? input) : undefined
	);
	/** The finding that's shown, if it is one. */
	const shown = $derived(own ? findings.find((finding) => finding.steps === own) : best);
	const evidence = $derived(shown?.evidence ?? 0);
	const lettersOf = (value: Value) =>
		asText(value)
			.replace(/[^a-z]/gi, '')
			.toUpperCase();
	const before = $derived([input, ...reading.values].slice(0, steps.length));

	/** What people would call it, such as “Base64 → ROT13”. */
	const title = $derived(steps.map(nameOf).join(' → '));
	const keys = $derived(steps.map(keyOf).filter(Boolean).join(' · '));
	/** How much better it is than chance, and than another reading. */
	const sure = $derived(shown ? Math.min(evidence, shown.lead) : 0);
	const language = $derived(
		shown?.language && !shown.formed && sure >= 10 && lettersOf(result ?? '').length > 11
			? tr(LANGUAGE[shown.language])
			: ''
	);
	/** How sure it is. Of 700 hidden pieces of 2 to 16 words, from unknown books, 99 of 100 were right from 10 on, and 7 of 10 from 3 on. */
	const sureness = $derived(
		sure >= 10
			? tr('Very likely')
			: sure >= 3
				? tr('Likely')
				: sure >= 0
					? tr('Too short to be sure')
					: tr('Less likely')
	);
	const own26 = $derived.by(() => {
		const last = steps.at(-1);
		const cipher = last && methodFor(last.id).group === 'cipher' && last.id !== 'xor';
		const text = lettersOf(cipher ? before.at(-1)! : steps.length ? '' : input);
		if (text.length < 20) return;
		const counts = new Array<number>(26).fill(0);
		for (const letter of text) counts[letter.charCodeAt(0) - 65]! += 1 / text.length;
		return counts;
	});
	/** Why it's this one, in sentences that are true for this text. */
	const reasons = $derived.by(() => {
		const last = steps.at(-1);
		if (!shown || foreign || evidence < 0 || result === undefined) return [];
		if (!last) return [tr('It’s a readable text already.')];
		const out: string[] = [];
		const code = steps.find(({ id }) => methodFor(id).group !== 'cipher');
		if (code)
			out.push(
				shown.binary
					? tr(
							'It has only characters that {name} uses, and the bytes that come out begin like a known kind of file.',
							{ name: nameOf(code) }
						)
					: shown.language || shown.formed
						? tr(
								'It has only characters that {name} uses, and decoded it’s a text, not random data.',
								{ name: nameOf(code) }
							)
						: tr(
								'It has only characters that {name} uses. But the letters that come out make no words. So another cipher may be under it, or it had a key word.',
								{ name: nameOf(code) }
							)
			);
		if (methodFor(last.id).group !== 'cipher') return out;
		const in_ = { language: inSentence(shown.language ?? 'en') };
		/** 1 when all letters are equally common, and about 1.7 in a language. */
		const uneven = own26 && 26 * own26.reduce((sum, share) => sum + share * share, 0);
		if (/^(?:rails|columns|reverse)$/.test(last.id))
			out.push(
				tr('The letters are as common as in {language}, but in an order that makes no words.', in_)
			);
		else if (/^(?:vigenere|beaufort|autokey)$/.test(last.id) && uneven && uneven < 1.45)
			out.push(
				tr(
					'All letters are nearly equally common. That’s what a key word does. With this one, the text reads like {language}.',
					in_
				)
			);
		else if (/^(?:caesar|affine|atbash|substitution)$/.test(last.id) && uneven && uneven > 1.5)
			out.push(
				tr(
					'A few letters are much more common than others, as in {language}. So each letter always stands for the same one.',
					in_
				)
			);
		else out.push(tr('With this key, the text reads like {language}.', in_));
		return out;
	});
	/** Only what could nearly as well be true: 10 bits are a thousand times less likely. */
	const others = $derived(
		findings
			.filter(
				(finding) =>
					!foreign &&
					finding !== shown &&
					finding.steps.length &&
					(!best || (!finding.binary && finding.lead > -10))
			)
			.slice(0, 5)
	);
	/** All moves of the alphabet, for the text before the last one. */
	const moves = $derived.by(() => {
		const last = steps.at(-1);
		const text = asText(last?.id === 'caesar' ? before.at(-1)! : input);
		if (lettersOf(text).length < 2) return [];
		const first = last?.id === 'caesar' ? steps.slice(0, -1) : [];
		return Array.from({ length: 25 }, (_, i) => {
			const step = { id: 'caesar', settings: { places: i + 1 } };
			return {
				steps: [...first, step],
				places: i + 1,
				text: asText(methodFor('caesar').decode(text.slice(0, 80), step.settings))
			};
		});
	});
	const hash = $derived(
		/^(?:[\da-f]{32}|[\da-f]{40}|[\da-f]{56}|[\da-f]{64}|[\da-f]{96}|[\da-f]{128})$/i.test(input)
	);

	const hidden = $derived(follow(message, hiding, 'encode'));
	const puzzle = $derived(hidden.stuck === undefined ? (hidden.values.at(-1) ?? message) : '');
	/** What the first code has no sign for, such as digits in a tap code. */
	const missing = $derived.by(() => {
		const first = hiding[0];
		if (!first || methodFor(first.id).group !== 'code') return '';
		const has = (sign: string) => {
			try {
				return !!asText(methodFor(first.id).encode(sign, first.settings)).trim();
			} catch {
				return false;
			}
		};
		return [...new Set(message.replace(/\s/g, ''))].filter((sign) => !has(sign)).join(' ');
	});
	const hex = (value: Value) =>
		Array.from(asBytes(value).subarray(0, 512), (byte) => byte.toString(16).padStart(2, '0')).join(
			' '
		);
	const showable = (value: Value) => readable(value) ?? hex(value);
	const spaced = (text: string) => fold(text).length > 0;

	function trySample() {
		const next = samples[sample++ % samples.length]!;
		read(asText(follow(next.text, next.steps, 'encode').values.at(-1)!));
	}
	function saveBytes(value: Value) {
		const bytes = asBytes(value);
		const type = sniffMime(bytes.subarray(0, 4096));
		downloads.save({
			name: `decoded.${extFromMime(type) || 'bin'}`,
			type,
			blob: new Blob([bytes as BlobPart], { type })
		});
	}
</script>

<Workspace>
	<div>
		<Segmented
			options={[
				{ value: 'decode', label: 'Decode' },
				{ value: 'encode', label: 'Encode' }
			]}
			bind:value={way}
			label={tr('What to do')}
		/>
	</div>
	<div class="pair">
		<section class="card panel">
			{#if way === 'decode'}
				<label>
					{tr('Encoded or secret text')}
					<textarea
						class="input"
						rows="4"
						dir="auto"
						autocomplete="off"
						autocapitalize="off"
						autocorrect="off"
						spellcheck="false"
						maxlength={LONGEST}
						placeholder={EXAMPLE}
						bind:value={
							() => pasted,
							(text: string) => {
								pasted = text;
								search(250);
							}
						}></textarea>
				</label>
				<div class="row">
					<Button size="sm" icon="play" onclick={trySample}>{tr('Try a sample')}</Button>
					{#if pasted}
						<Button size="sm" variant="ghost" onclick={() => read('')}>{tr('Clear')}</Button>
					{/if}
				</div>
			{:else}
				<label>
					{tr('Your message')}
					<textarea class="input" rows="4" dir="auto" maxlength={LONGEST} bind:value={message}
					></textarea>
				</label>
			{/if}
		</section>

		<section class="card panel" aria-busy={way === 'decode' && searching}>
			{#if way === 'encode'}
				<h2>{tr('Your puzzle')}</h2>
				{#if puzzle.length}
					<div class="reading" dir="auto">{showable(puzzle)}</div>
					{#if readable(puzzle) === null}
						<p class="hint">
							{tr('These bytes aren’t text, so they’re written in hexadecimal here.')}
						</p>
					{/if}
					{#if missing}
						<p class="hint">
							{tr('Left out, because this code has no sign for it:')}
							<bdi>{missing}</bdi>
						</p>
					{/if}
					<div class="row">
						<CopyButton text={showable(puzzle)} />
						<Button size="sm" icon="search" onclick={() => read(showable(puzzle))}>
							{tr('Decode')}
						</Button>
					</div>
				{:else}
					<p class="hint">{tr('Write a message, then choose how to hide it.')}</p>
				{/if}
			{:else if failed}
				<p role="alert">
					{tr('Check your connection and try again — it downloads once, then works offline.')}
				</p>
				<div><Button onclick={() => search(0)}>{tr('Try again')}</Button></div>
			{:else if !input}
				<h2>{tr('Decoded text')}</h2>
				<p class="hint">
					{tr('Paste a text. You’ll see what it probably is, and what it says.')}
				</p>
			{:else}
				<div role="status">
					{#if steps.length || own}
						<h2>
							{title ? ltr(title) : tr('Decoded text')}
							{#if keys && !(own && !shown)}<code class="keys" dir="ltr">{keys}</code>{/if}
						</h2>
					{:else if foreign}
						<h2>{tr('These letters aren’t A to Z')}</h2>
					{:else if best}
						<h2>{tr('Not hidden')}</h2>
					{:else}
						<h2>{searching ? tr('Working…') : tr('Nothing readable found')}</h2>
					{/if}
				</div>
				{#if shown && !foreign}
					<div class="row">
						<Chip tone={sure >= 10 ? 'accent' : 'neutral'}>{sureness}</Chip>
						{#if language}<Chip>{language}</Chip>{/if}
					</div>
				{/if}
				{#if result !== undefined && (own || (best && !foreign))}
					<div class="reading" dir="auto">{showable(result)}</div>
					{#if readable(result) === null}
						<p class="hint">
							{tr('These bytes aren’t text, so they’re written in hexadecimal here.')}
							<span dir="ltr">{sniffMime(asBytes(result).subarray(0, 4096))}</span>
						</p>
						<div>
							<Button size="sm" icon="download" onclick={() => saveBytes(result)}>
								{tr('Download')}
							</Button>
						</div>
					{:else}
						<div><CopyButton text={showable(result)} /></div>
					{/if}
				{/if}
				{#each reasons as reason (reason)}<p class="hint">{reason}</p>{/each}
				{#if shown && steps.at(-1)?.id === 'substitution'}
					<p class="hint">
						{tr('Rare letters can still be wrong. If a word looks odd, change its letter below.')}
					</p>
				{/if}
				{#if foreign}
					<p>
						{tr(
							'The ciphers here only change the letters A to Z. So this page can’t tell whether the text is hidden.'
						)}
					</p>
				{:else if !searching && !own && !best}
					<p>
						{tr(
							'The text may be too short, its cipher may need a key, or this page doesn’t know its language. If you know the cipher and the key, add a step below.'
						)}
					</p>
				{/if}
				{#if hash}
					<p class="hint">
						{tr(
							'{count} hexadecimal digits are often a hash, such as MD5 or SHA-256. Nobody can turn a hash back into its text.',
							{ count: input.length }
						)}
					</p>
				{/if}
				{#if searching}
					<div class="row">
						<progress max="1" value={progress?.done ?? 0} aria-label={tr('Trying more ciphers')}
						></progress>
						<span class="hint">{tr('Trying more ciphers')}</span>
						<Button size="sm" onclick={stop}>{tr('Stop')}</Button>
					</div>
				{/if}
			{/if}
		</section>
	</div>

	{#if way === 'encode' || input}
		<div class="pair">
			<section class="card panel">
				<h2>{tr('Steps')}</h2>
				{#if way === 'encode'}
					<CipherSteps
						bind:steps={hiding}
						{way}
						stuck={hidden.stuck}
						letters={[message, ...hidden.values].map(lettersOf)}
					/>
				{:else}
					<CipherSteps
						bind:steps={() => steps, (next: Step[]) => (own = next)}
						{way}
						stuck={reading.stuck}
						letters={before.map(lettersOf)}
					/>
					{#if own && own !== best?.steps}
						<div>
							<Button size="sm" variant="ghost" icon="undo-2" onclick={() => (own = undefined)}>
								{tr('Back to what was found')}
							</Button>
						</div>
					{/if}
				{/if}
			</section>

			{#if way === 'decode' && (others.length || moves.length || own26)}
				<section class="card panel">
					{#if others.length}
						<h2>{tr('Other possible solutions')}</h2>
						<ul class="others">
							{#each others as finding (finding)}
								<li>
									<button type="button" onclick={() => (own = finding.steps)}>
										<span class="hint">{ltr(finding.steps.map(nameOf).join(' → '))}</span>
										<bdi>
											{finding.binary
												? hex(follow(input, finding.steps, 'decode').values.at(-1) ?? '').slice(
														0,
														60
													)
												: finding.text.slice(0, 80)}
										</bdi>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
					{#if moves.length}
						<details>
							<summary>{tr('All 25 moves of the alphabet')}</summary>
							<ol class="others moves" dir="ltr">
								{#each moves as { places, text, steps } (places)}
									<li>
										<button type="button" onclick={() => (own = steps)}>
											<code>{places}</code>
											<span>{text}</span>
										</button>
									</li>
								{/each}
							</ol>
						</details>
					{/if}
					{#if own26 && spaced(input)}
						<details>
							<summary>{tr('How common each letter is')}</summary>
							<LetterChart
								own={own26}
								usual={usual?.[shown?.language ?? 'en']}
								language={tr(LANGUAGE[shown?.language ?? 'en'])}
							/>
						</details>
					{/if}
				</section>
			{/if}
		</div>
	{/if}
	<p class="hint">
		{tr(
			'Ciphers like these are for puzzles and lessons. They keep nothing secret, as anybody can read them.'
		)}
		<a href={link('/tools/encrypted-note')}>{tr('Encrypted note')}</a>
	</p>
</Workspace>

<style>
	textarea {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.reading {
		padding: var(--s-4);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-20);
		line-height: var(--lines, 1.5);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 45vh;
		overflow-y: auto;
	}
	h2 {
		overflow-wrap: anywhere;
	}
	.keys {
		padding: 2px 8px;
		border-radius: 8px;
		background: var(--tile);
		font-size: 0.85em;
		font-weight: 550;
	}
	progress {
		flex: 1 1 120px;
		max-width: 220px;
		accent-color: var(--accent);
	}
	.others {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.others button {
		display: grid;
		gap: 2px;
		width: 100%;
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.others button:hover {
		background: var(--tile-hover);
	}
	.moves {
		gap: 0;
		margin-top: var(--s-2);
	}
	.moves button {
		grid-template-columns: 3ch minmax(0, 1fr);
		gap: var(--s-3);
		min-height: 40px;
		align-items: baseline;
		border: 0;
		border-bottom: 1px solid var(--line);
		border-radius: 0;
		font-size: var(--fs-14);
	}
	.moves span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	summary {
		min-height: 36px;
		font-weight: 600;
		cursor: pointer;
	}
</style>
