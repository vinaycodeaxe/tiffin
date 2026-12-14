<script lang="ts">
	import {
		generatePassphrase,
		generatePassword,
		strength,
		WORDLIST_SIZE
	} from '@tiffin/tools/lib/passwords';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';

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
	function crackTime(b: number): string {
		const sec = 2 ** (b - 1) / 1e10;
		const Y = 31_557_600;
		if (sec < 1) return 'instantly';
		if (sec < 60) return 'seconds';
		if (sec < 3600) return `${Math.round(sec / 60)} minutes`;
		if (sec < 86_400) return `${Math.round(sec / 3600)} hours`;
		if (sec < Y) return `${Math.round(sec / 86_400)} days`;
		if (sec < Y * 1000) return `${Math.round(sec / Y)} years`;
		if (sec < Y * 1e6) return `${Math.round(sec / Y / 1000)} thousand years`;
		if (sec < Y * 1e9) return `${Math.round(sec / Y / 1e6)} million years`;
		if (sec < Y * 1.38e10) return `${Math.round(sec / Y / 1e9)} billion years`;
		return 'longer than the age of the universe';
	}

	// Checker
	let check = $state('');
	let showCheck = $state(false);
	let checked = $state<Awaited<ReturnType<typeof strength>> | null>(null);
	$effect(() => {
		const pw = check;
		if (!pw) {
			checked = null;
			return;
		}
		let stale = false;
		const t = setTimeout(() => {
			void strength(pw).then((r) => {
				if (!stale) checked = r;
			});
		}, 200);
		return () => {
			stale = true;
			clearTimeout(t);
		};
	});
	const SCORE = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
</script>

<div class="studio">
	<div class="card pane main">
		<Segmented
			label="Kind"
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
							<CopyButton text={r.value} label="Copy" />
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
			aria-label="Strength: {rating.label}, {bits} bits"
		>
			<div class="bar {rating.tone}" style:width="{rating.pct}%"></div>
		</div>
		<p class="muted small strength">
			<Chip tone={rating.tone}>{rating.label}</Chip>
			≈ {bits} bits · a well-funded attacker would need about <strong>{crackTime(bits)}</strong> on average.
		</p>

		<div class="actions">
			<Button variant="primary" icon="refresh-cw" onclick={regenerate}>Generate</Button>
			{#if results.length === 1}<CopyButton text={results[0]?.value ?? ''} size="md" />{/if}
			{#if results.length > 1}<CopyButton
					text={results.map((r) => r.value).join('\n')}
					size="md"
					label="Copy all"
				/>{/if}
			<Button
				variant="ghost"
				icon={revealed ? 'eye-off' : 'eye'}
				onclick={() => (revealed = !revealed)}
			>
				{revealed ? 'Hide' : 'Show'}
			</Button>
		</div>
	</div>

	<div class="card pane">
		<h2 class="h">Options</h2>
		{#if mode === 'password'}
			<label class="field">
				<span class="label">Length <output class="mono">{length}</output></span>
				<input type="range" min="8" max="64" bind:value={length} />
			</label>
			<div class="checks">
				<label class="check"><input type="checkbox" bind:checked={lower} /> a–z</label>
				<label class="check"><input type="checkbox" bind:checked={upper} /> A–Z</label>
				<label class="check"><input type="checkbox" bind:checked={digits} /> 0–9</label>
				<label class="check"><input type="checkbox" bind:checked={symbols} /> !@#$</label>
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={avoidAmbiguous} /> Avoid look-alikes
				<span class="muted">(I l 1 O 0)</span>
			</label>
		{:else}
			<label class="field">
				<span class="label">Words <output class="mono">{words}</output></span>
				<input type="range" min="3" max="10" bind:value={words} />
			</label>
			<label class="field">
				<span class="label">Separator</span>
				<select class="input" bind:value={separator}>
					<option value="-">Hyphen (correct-horse)</option>
					<option value=" ">Space (correct horse)</option>
					<option value=".">Dot (correct.horse)</option>
					<option value="_">Underscore (correct_horse)</option>
					<option value="">None (correcthorse)</option>
				</select>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={capitalize} /> Capitalise words
			</label>
			<label class="check"><input type="checkbox" bind:checked={addNumber} /> Add a number</label>
			<p class="muted small">
				Words are drawn from the EFF long wordlist ({WORDLIST_SIZE.toLocaleString()} words, ≈12.9 bits
				each). Passphrases are easier to type and remember at the same strength.
			</p>
		{/if}
		<label class="check"><input type="checkbox" bind:checked={bulk} /> Generate 10 at once</label>
		<p class="muted small">
			<Icon name="shield-check" size={14} /> Made with your device's secure random generator (<code>
				crypto.getRandomValues
			</code>), unbiased, never stored or sent.
		</p>
	</div>

	<div class="card pane wide">
		<h2 class="h">Check a password you already use</h2>
		<div class="row">
			<input
				class="input mono"
				type={showCheck ? 'text' : 'password'}
				bind:value={check}
				placeholder="Type to test — it never leaves this page"
				autocomplete="off"
				spellcheck="false"
				aria-label="Password to check"
			/>
			<Button
				variant="ghost"
				icon={showCheck ? 'eye-off' : 'eye'}
				onclick={() => (showCheck = !showCheck)}
				aria-label={showCheck ? 'Hide password' : 'Show password'}
			></Button>
		</div>
		{#if checked}
			<div class="score" aria-live="polite">
				<div class="pips" aria-hidden="true">
					{#each [0, 1, 2, 3, 4] as i (i)}<span
							class:on={i <= checked.score}
							class="s{checked.score}"
						></span>{/each}
				</div>
				<strong>{SCORE[checked.score]}</strong>
				<span class="muted">· cracked in {checked.crackTime} against a slow-hashed database</span>
			</div>
			{#if checked.warning}<p class="warn">
					<Icon name="triangle-exclamation-point" size={16} />
					{checked.warning}
				</p>{/if}
			{#if checked.suggestions.length}
				<ul class="tips">
					{#each checked.suggestions as s (s)}<li>{s}</li>{/each}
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
		accent-color: var(--primary);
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
		accent-color: var(--primary);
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
	.pips {
		display: flex;
		gap: 4px;
	}
	.pips span {
		width: 28px;
		height: 6px;
		border-radius: 3px;
		background: var(--tile);
	}
	.pips span.on.s0,
	.pips span.on.s1 {
		background: var(--danger);
	}
	.pips span.on.s2 {
		background: var(--warning);
	}
	.pips span.on.s3,
	.pips span.on.s4 {
		background: var(--success);
	}
	.warn {
		display: flex;
		gap: 8px;
		color: var(--warning);
	}
	.tips {
		margin: 0;
		padding-left: 1.2em;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	@media (pointer: coarse) {
		input[type='range'] {
			min-height: 44px;
		}
	}
</style>
