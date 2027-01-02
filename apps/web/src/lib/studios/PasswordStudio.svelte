<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { UiMessage } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { generatePassphrase, generatePassword, WORDLIST_SIZE } from '@tiffin/tools/lib/passwords';
	import type { PasswordCheck } from '@tiffin/tools/security/password-check';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import { loadError } from '#lib/offline.js';
	import { link } from '#lib/paths.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import { timeText } from './security/guess-time';
	import Strength from './security/Strength.svelte';

	let mode = $state<'password' | 'passphrase'>('password');
	let length = $state(20);
	let lower = $state(true);
	let upper = $state(true);
	let digits = $state(true);
	let symbols = $state(true);
	let avoidAmbiguous = $state(false);
	let words = $state(5);
	let separator = $state('-');
	let capitalize = $state(true);
	let addNumber = $state(false);
	let bulk = $state(false);

	let results = $state<{ value: string; bits: number }[]>([]);
	let revealed = $state(true);

	function make() {
		return mode === 'password'
			? generatePassword({ length, lower, upper, digits, symbols, avoidAmbiguous })
			: generatePassphrase({ words, separator, capitalize, number: addNumber });
	}

	function regenerate() {
		results = Array.from({ length: bulk ? 10 : 1 }, make);
	}

	$effect(() => {
		// Any option change → fresh results.
		void [
			mode,
			length,
			lower,
			upper,
			digits,
			symbols,
			avoidAmbiguous,
			words,
			separator,
			capitalize,
			addNumber,
			bulk
		];
		regenerate();
	});

	const bits = $derived(results[0]?.bits ?? 0);
	const rating = $derived(
		bits < 45
			? { label: 'Weak', tone: 'danger' as const, pct: 20 }
			: bits < 64
				? { label: 'Fair', tone: 'warning' as const, pct: 45 }
				: bits < 90
					? { label: 'Strong', tone: 'local' as const, pct: 75 }
					: { label: 'Excellent', tone: 'local' as const, pct: 100 }
	);

	/** Average time to guess at 10 billion guesses per second (a large GPU rig vs. a fast hash). */
	const crackSeconds = $derived(2 ** (bits - 1) / 1e10);

	// Checker
	let check = $state('');
	let showCheck = $state(false);
	let checked = $state.raw<PasswordCheck | null>(null);
	const checker = new StudioWorker('password');
	onDestroy(() => checker.close());
	let checkError = $state<UiMessage | null>(null);
	let retries = $state(0);
	$effect(() => {
		void retries;
		const pw = check;
		if (!pw) {
			checked = checkError = null;
			return;
		}
		let stale = false;
		const t = setTimeout(() => {
			checker.run('check', pw).then(
				(r) => {
					if (stale) return;
					checked = r;
					checkError = null;
				},
				(e: unknown) => {
					if (!stale) checkError = loadError(e);
				}
			);
		}, 200);
		return () => {
			stale = true;
			clearTimeout(t);
		};
	});
</script>

<div class="studio">
	<div class="card pane main">
		<Segmented
			label={tr('Kind')}
			bind:value={mode}
			options={[
				{ value: 'password', label: 'Password', icon: 'key-round' },
				{ value: 'passphrase', label: 'Passphrase', icon: 'type' }
			]}
		/>

		<div class="result" aria-live="polite">
			{#if results.length === 1}
				<output class="value mono" class:blur={!revealed}>{results[0]!.value}</output>
			{:else}
				<ol class="bulk mono" class:blur={!revealed}>
					{#each results as r, i (i)}<li>
							<span>{r.value}</span>
							<CopyButton text={r.value} label={tr('Copy')} />
						</li>{/each}
				</ol>
			{/if}
		</div>

		<div
			class="meter"
			role="meter"
			aria-valuemin="0"
			aria-valuemax="128"
			aria-valuenow={bits}
			aria-label={tr('Strength: {label}, {bits} bits', { label: tr(rating.label), bits })}
		>
			<div class="bar {rating.tone}" style:width="{rating.pct}%"></div>
		</div>
		<p class="muted small strength">
			<Chip tone={rating.tone}>{tr(rating.label)}</Chip>
			{#if crackSeconds < 1}
				{tr('Guessing it takes less than a second.')}
			{:else}
				{tr('≈ {bits} bits · a well-funded attacker would need about', { bits })}
				<strong>{timeText(crackSeconds)}</strong>
				{tr('on average.')}
			{/if}
		</p>

		<div class="actions">
			<Button variant="primary" icon="refresh-cw" onclick={regenerate}>{tr('Generate')}</Button>
			{#if results.length === 1}<CopyButton text={results[0]?.value ?? ''} size="md" />{/if}
			{#if results.length > 1}<CopyButton
					text={results.map((r) => r.value).join('\n')}
					size="md"
					label={tr('Copy all')}
				/>{/if}
			<Button
				variant="ghost"
				icon={revealed ? 'eye-off' : 'eye'}
				onclick={() => (revealed = !revealed)}
			>
				{revealed ? tr('Hide') : tr('Show')}
			</Button>
		</div>
	</div>

	<div class="card pane">
		<h2 class="h">{tr('Options')}</h2>
		{#if mode === 'password'}
			<label class="field">
				<span class="label">{tr('Length')} <span class="mono">{length}</span></span>
				<input type="range" min="8" max="64" bind:value={length} />
			</label>
			<div class="checks">
				<label class="check"><input type="checkbox" bind:checked={lower} /> <bdi>a–z</bdi></label>
				<label class="check"><input type="checkbox" bind:checked={upper} /> <bdi>A–Z</bdi></label>
				<label class="check"><input type="checkbox" bind:checked={digits} /> 0–9</label>
				<label class="check"><input type="checkbox" bind:checked={symbols} /> !@#$</label>
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={avoidAmbiguous} />
				{tr('Avoid look-alikes')}
				<span class="muted">{tr('(I l 1 O 0)')}</span>
			</label>
		{:else}
			<label class="field">
				<span class="label">{tr('Words')} <span class="mono">{words}</span></span>
				<input type="range" min="3" max="10" bind:value={words} />
			</label>
			<label class="field">
				<span class="label">{tr('Separator')}</span>
				<select class="input" bind:value={separator}>
					<option value="-">{tr('Hyphen (correct-horse)')}</option>
					<option value=" ">{tr('Space (correct horse)')}</option>
					<option value=".">{tr('Dot (correct.horse)')}</option>
					<option value="_">{tr('Underscore (correct_horse)')}</option>
					<option value="">{tr('None (correcthorse)')}</option>
				</select>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={capitalize} />
				{tr('Capitalise words')}
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={addNumber} />
				{tr('Add a number')}
			</label>
			<p class="muted small">
				{tr(
					'Words are drawn from the EFF long wordlist ({WORDLIST_SIZE} words, ≈12.9 bits each). Passphrases are easier to type and remember at the same strength.',
					{ WORDLIST_SIZE: WORDLIST_SIZE.toLocaleString(language.intl) }
				)}
			</p>
		{/if}
		<label class="check">
			<input type="checkbox" bind:checked={bulk} />
			{tr('Generate 10 at once')}
		</label>
		<p class="muted small">
			<Icon name="shield-check" size={14} />
			{tr("Made with your device's secure random generator (")}<code>
				crypto.getRandomValues
			</code>{tr('), unbiased, never stored or sent.')}
		</p>
	</div>

	<div class="card pane wide">
		<h2 class="h">{tr('Check a password you already use')}</h2>
		<div class="row">
			<input
				class="input mono"
				type={showCheck ? 'text' : 'password'}
				bind:value={check}
				placeholder={tr('Type to test — it never leaves this page')}
				autocomplete="off"
				spellcheck="false"
				aria-label={tr('Password to check')}
			/>
			<Button
				variant="ghost"
				icon={showCheck ? 'eye-off' : 'eye'}
				onclick={() => (showCheck = !showCheck)}
				aria-label={showCheck ? tr('Hide password') : tr('Show password')}
			></Button>
		</div>
		<LoadFailed bind:error={checkError} onretry={() => retries++} />
		{#if checked}
			<div class="score" aria-live="polite">
				<Strength score={checked.score} />
				<span class="muted">
					{#if checked.seconds.slow < 1}
						{tr('Guessing it takes less than a second.')}
					{:else}
						{tr('· cracked in {crackTime} against a slow-hashed database', {
							crackTime: timeText(checked.seconds.slow)
						})}
					{/if}
				</span>
			</div>
			{#if checked.warning}<p class="warn">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(checked.warning)}
				</p>{/if}
			<p>
				<a href={link('/tools/password-strength-checker')}>{tr('Password strength checker')}</a>
			</p>
			{#if checked.suggestions.length}
				<ul class="tips">
					{#each checked.suggestions as s (s)}<li>{tr(s)}</li>{/each}
				</ul>
			{/if}
		{/if}
	</div>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 900px) {
		.studio {
			grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		}
		.wide {
			grid-column: 1 / -1;
		}
	}
	.pane {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.h {
		font-size: var(--fs-16);
	}
	.result {
		min-height: 88px;
		display: flex;
		align-items: center;
	}
	.value {
		display: block;
		width: 100%;
		font-size: clamp(1.1rem, 2.6vw, 1.6rem);
		line-height: 1.35;
		word-break: break-all;
		padding: var(--s-4);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		letter-spacing: 0.02em;
		user-select: all;
	}
	.blur {
		filter: blur(7px);
		user-select: none;
	}
	.bulk {
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: var(--fs-14);
	}
	.bulk li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		padding: 6px 6px 6px 12px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		word-break: break-all;
	}
	.meter {
		height: 8px;
		background: var(--tile);
		border-radius: 999px;
		overflow: hidden;
	}
	.bar {
		height: 100%;
		border-radius: inherit;
		transition: width var(--t-state) var(--ease);
	}
	.bar.danger {
		background: var(--danger);
	}
	.bar.warning {
		background: var(--warning);
	}
	.bar.local {
		background: var(--success);
	}
	.strength {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label {
		display: flex;
		justify-content: space-between;
		font-size: var(--fs-14);
		font-weight: 600;
	}
	input[type='range'] {
		width: 100%;
		min-height: 32px;
	}
	.checks {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0 var(--s-3);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.small {
		font-size: var(--fs-12);
	}
	.row {
		display: flex;
		gap: var(--s-2);
	}
	.score {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.warn {
		display: flex;
		gap: 8px;
		color: var(--warning);
	}
	.tips {
		margin: 0;
		padding-inline-start: 1.2em;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	@media (pointer: coarse) {
		input[type='range'] {
			min-height: 44px;
		}
	}
</style>
