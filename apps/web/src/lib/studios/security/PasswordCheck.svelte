<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { randomInt } from '@tiffin/tools/lib/random';
	import type { Kind, PasswordCheck } from '@tiffin/tools/security/password-check';
	import { loadAhead } from '#lib/ahead.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { loadError } from '#lib/offline.js';
	import { link } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import PrivacyPanel from '../PrivacyPanel.svelte';
	import { timeText } from './guess-time';
	import Strength from './Strength.svelte';

	const ANY = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#$%&*+-=?@_';
	/** What people build passwords from, to try that out with something made up. */
	const PIECES: [label: string, choices: string[] | (() => string)][] = [
		[
			uiLabel('First name'),
			['Rahul', 'Priya', 'Maria', 'David', 'Fatima', 'Anna', 'Amit', 'Lucas']
		],
		[uiLabel('A place'), ['Mumbai', 'Delhi', 'Paris', 'Berlin', 'Cairo', 'Lagos', 'Tokyo', 'Goa']],
		[uiLabel('A word'), ['tiger', 'sunshine', 'cricket', 'coffee', 'dragon', 'flower', 'summer']],
		[uiLabel('A year'), () => String(1960 + randomInt(65))],
		[uiLabel('A number'), ['7', '12', '47', '99', '123', '143', '2580']],
		[uiLabel('A symbol'), ['@', '#', '!', '_', '$', '&', '*']],
		[uiLabel('Random'), () => Array.from({ length: 4 }, () => ANY[randomInt(ANY.length)]).join('')]
	];
	/** Where somebody guesses, and how long that takes. */
	const PLACES: [label: string, where: keyof PasswordCheck['seconds']][] = [
		[uiLabel('On the website, with 100 tries an hour'), 'site'],
		[uiLabel('From a stolen list, well protected'), 'slow'],
		[uiLabel('From a stolen list, badly protected'), 'fast']
	];
	/** More parts than this say nothing new. */
	const SHOWN = 30;

	const worker = new StudioWorker('password');
	let field: HTMLInputElement | undefined = $state();
	let password = $state('');
	let visible = $state(false);
	/** It was put together here, so it's nobody's own. */
	let built = $state(false);
	let checked = $state.raw<PasswordCheck & { of: string }>();
	let failed = $state<UiMessage | null>(null);
	let tries = $state(0);

	$effect(() => {
		void tries;
		const text = password;
		if (!text) {
			checked = undefined;
			return;
		}
		let stale = false;
		const timer = setTimeout(() => {
			worker.run('check', text).then(
				(result) => {
					if (!stale) checked = { ...result, of: text };
				},
				(e: unknown) => {
					if (!stale) failed = loadError(e);
				}
			);
		}, 100);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});
	onMount(() => loadAhead(() => worker.run('ready', undefined)));

	/** Leaves nothing behind, in the worker either. */
	function clear() {
		password = '';
		checked = undefined;
		visible = built = false;
		failed = null;
		worker.close();
	}
	onDestroy(clear);

	/** How many characters came in at once. */
	function addedTo(before: string, after: string): number {
		let [start, end] = [0, 0];
		while (start < before.length && before[start] === after[start]) start++;
		const most = Math.min(before.length, after.length) - start;
		while (end < most && before.at(-1 - end) === after.at(-1 - end)) end++;
		return after.length - start - end;
	}
	function build(choices: string[] | (() => string)) {
		const piece = typeof choices === 'function' ? choices() : choices[randomInt(choices.length)]!;
		// Nobody's own password becomes part of it, or visible.
		password = built ? password + piece : piece;
		built = visible = true;
	}

	const has = (...kinds: Kind[]) => !!checked?.parts.some((part) => kinds.includes(part.kind));
	const advice = $derived.by((): string[] => {
		if (!checked) return [];
		const { score, parts, better } = checked;
		return [
			score < 2 && !built && tr('If you use this password elsewhere, you should change it.'),
			has('names', 'places', 'famous', 'year', 'date') &&
				tr('Leave out names, places, dates and years. They are tried first.'),
			parts.some((part) => part.how.length) &&
				tr("Avoid predictable letter substitutions like '@' for 'a'."),
			has('repeat') && tr('Avoid repeated words and characters.'),
			has('sequence', 'wordSequence', 'spatial') && tr('Avoid common character sequences.'),
			score < 4 &&
				tr(
					'Take five words drawn by lot, such as “{words}”. Guessing them takes {time}, even from a badly protected list.',
					{ words: better.words, time: timeText(better.seconds) }
				),
			tr('Use a different password for every account. A password manager remembers them for you.')
		].filter((text) => text !== false);
	});
</script>

<!-- Going back to a page can bring it back as it was. -->
<svelte:window onpagehide={clear} />

<PrivacyPanel
	label={tr('Password strength checker')}
	onclear={password || failed
		? () => {
				clear();
				field?.focus();
			}
		: undefined}
>
	<div class="field">
		<label for="password-check">{tr('Password to check')}</label>
		<div class="row">
			<input
				bind:this={field}
				id="password-check"
				class="input mono"
				type={visible ? 'text' : 'password'}
				dir="ltr"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				spellcheck="false"
				translate="no"
				data-1p-ignore
				data-bwignore
				data-lpignore="true"
				data-form-type="other"
				aria-describedby="password-check-hint"
				value={password}
				oninput={(e) => {
					const next = e.currentTarget.value;
					// Somebody begins anew, perhaps with one of their own, or has pasted it.
					if (built && (next.length < 2 || addedTo(password, next) > 1)) built = visible = false;
					password = next;
				}}
			/>
			<Button
				icon={visible ? 'eye-off' : 'eye'}
				aria-label={visible ? tr('Hide password') : tr('Show password')}
				onclick={() => (visible = !visible)}
			></Button>
		</div>
		<p class="hint" id="password-check-hint">
			{tr('It isn’t sent or saved, and it’s gone when you leave this page.')}
		</p>
	</div>
	<div class="build" role="group" aria-labelledby="password-build">
		<p id="password-build">
			{tr('Rather not type your own? Build one like it:')}
		</p>
		<div class="chips">
			{#each PIECES as [label, choices] (label)}
				<Button size="sm" icon="plus" onclick={() => build(choices)}>{tr(label)}</Button>
			{/each}
			{#if !password}
				<Button
					size="sm"
					icon="play"
					onclick={() => {
						password = 'Rahul@1995';
						built = visible = true;
					}}
				>
					{tr('Try a sample')}
				</Button>
			{/if}
		</div>
	</div>
	<LoadFailed bind:error={failed} onretry={() => tries++} />

	<div aria-live="polite">
		{#if checked}<Strength score={checked.score} />{/if}
	</div>
	{#if checked}
		<div>
			<h2>{tr('How long guessing takes')}</h2>
			<dl class="readings">
				{#each PLACES as [label, where] (where)}
					<div>
						<dt>{tr(label)}</dt>
						<dd>{timeText(checked.seconds[where])}</dd>
					</div>
				{/each}
			</dl>
		</div>
		<div>
			<h2>{tr('What it’s made of')}</h2>
			<ol class="parts" dir="ltr">
				{#each checked.parts.slice(0, SHOWN) as part (part.from)}
					{@const text = checked.of.slice(part.from, part.to)}
					<li class:easy={part.isEasy}>
						<span class="text mono" translate="no" aria-hidden={!visible}>
							{visible ? text : '•'.repeat(Math.min(text.length, 40))}
						</span>
						<span class="what">
							{[part.what, ...part.how].map((label) => tr(label)).join(' · ')}
							{#if part.isEasy}<br /><small>{tr('tried first')}</small>{/if}
						</span>
					</li>
				{/each}
			</ol>
		</div>
		<div>
			<h2>{tr('Tips')}</h2>
			<ul>
				{#each advice as text (text)}<li>{text}</li>{/each}
			</ul>
		</div>
		<p><a href={link('/tools/password-generator')}>{tr('Password generator')}</a></p>
	{/if}
</PrivacyPanel>

<style>
	.field,
	.build {
		display: grid;
		gap: var(--s-2);
	}
	label {
		font-weight: 600;
	}
	.row {
		display: flex;
		gap: var(--s-2);
	}
	.row .input {
		flex: 1;
		font-size: max(16px, var(--fs-16));
	}
	.hint {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	h2 {
		margin-block-end: var(--s-2);
	}
	.parts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3) var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.parts li {
		display: grid;
		align-content: start;
		gap: var(--s-1);
		max-inline-size: 100%;
	}
	.text {
		padding: var(--s-1) var(--s-2);
		border-block-end: 3px dashed var(--line-strong);
		border-radius: 6px 6px 0 0;
		background: var(--tile);
		font-size: var(--fs-20);
		white-space: pre-wrap;
		text-align: center;
	}
	.easy .text {
		border-block-end: 3px solid var(--warning);
	}
	.what {
		font-size: var(--fs-14);
		text-align: center;
	}
	small {
		color: var(--muted);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-inline-start: 1.2em;
	}
</style>
