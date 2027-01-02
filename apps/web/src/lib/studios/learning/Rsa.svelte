<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError } from '@tiffin/core';
	import {
		belong,
		crypt,
		example,
		fitting,
		keyFrom,
		MOST_DIGITS_TO_SPLIT,
		modulus,
		numbersIn,
		numbersOf,
		split,
		textOf,
		wholeNumber,
		type Key
	} from '@tiffin/tools/security/rsa';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk';
	import Workspace from '../publishing/Workspace.svelte';
	import RsaSteps from './RsaSteps.svelte';

	let from = $state<'primes' | 'modulus'>('primes');
	const typed = $state({ p: '', q: '', e: '', n: '', d: '' });
	let way = $state<'encrypt' | 'decrypt'>('encrypt');
	let message = $state('');
	/** The whole text as one number. Until somebody chooses, that's so for long keys, which take a moment for each number. */
	let whole = $state<boolean>();

	type Field = keyof typeof typed;
	const fields = $derived<{ name: Field; label: string }[]>(
		from === 'primes'
			? [
					{ name: 'p', label: 'First prime number' },
					{ name: 'q', label: 'Second prime number' },
					{ name: 'e', label: 'Public exponent' }
				]
			: [
					{ name: 'n', label: 'Product of both primes' },
					{ name: 'e', label: 'Public exponent' },
					{ name: 'd', label: 'Private exponent, if you have it' }
				]
	);
	const number = (name: Field) => wholeNumber(name, typed[name]);

	/** n and φ(n), for which an e can be chosen. */
	const sizes = $derived(
		evaluate(() => {
			if (from !== 'primes') return;
			const [p, q] = [number('p'), number('q')];
			return p !== undefined && q !== undefined ? modulus(p, q) : undefined;
		})
	);
	interface Keys {
		n: bigint;
		e?: bigint;
		d?: bigint;
		key?: Key;
		/** How long it took to split n. */
		tries?: number;
	}
	const keys = $derived(
		evaluate((): Keys | undefined => {
			const e = number('e');
			if (from === 'primes') {
				const [p, q] = [number('p'), number('q')];
				if (p === undefined || q === undefined || e === undefined) return;
				const key = keyFrom(p, q, e);
				return { ...key, key };
			}
			const [n, d] = [number('n'), number('d')];
			if (n === undefined || (e === undefined && d === undefined)) return;
			if (d === undefined) {
				const { p, q, steps } = split(n);
				const key = keyFrom(p, q, e!);
				return { ...key, key, tries: steps };
			}
			if (n < 6n) throw new ToolError('n must be the product of two different primes.');
			if (e !== undefined && !belong(n, e, d))
				throw new ToolError('This e and this d don’t belong together.');
			return { n, e, d };
		})
	);
	const fits = $derived(sizes.result && !keys.result ? fitting(sizes.result.phi) : []);

	const exponent = $derived(way === 'encrypt' ? keys.result?.e : keys.result?.d);
	const written = $derived(evaluate(() => numbersIn(message)).result ?? undefined);
	/** A text that fits into one number, if it's more than a letter. */
	const fitsWhole = $derived(
		way === 'encrypt' &&
			!written &&
			!!keys.result &&
			numbersOf(message).length > 1 &&
			numbersOf(message, true)[0]! < keys.result.n
	);
	const asOne = $derived(fitsWhole && (whole ?? keys.result!.n > 2n ** 64n));
	const numbers = $derived(
		written ?? (way === 'encrypt' && message ? numbersOf(message, asOne) : undefined)
	);
	const answer = $derived(
		evaluate(() =>
			keys.result && numbers && exponent !== undefined
				? crypt(numbers, exponent, keys.result.n)
				: undefined
		)
	);
	const text = $derived(way === 'decrypt' && answer.result ? textOf(answer.result) : undefined);

	// While somebody still types, half a number isn't a mistake yet.
	let settled = $state(true);
	$effect(() => {
		void [typed.p, typed.q, typed.e, typed.n, typed.d, message, from, way];
		settled = false;
		const timer = setTimeout(() => (settled = true), 600);
		return () => clearTimeout(timer);
	});
	const problem = $derived(settled ? sizes.error || keys.error : '');

	function fill(p: bigint, q: bigint, e: bigint, words: string) {
		const n = p * q;
		Object.assign(typed, from === 'primes' ? { p: `${p}`, q: `${q}` } : { n: `${n}`, d: '' }, {
			e: `${e}`
		});
		whole = undefined;
		way = from === 'primes' ? 'encrypt' : 'decrypt';
		message = way === 'encrypt' ? words : crypt(numbersOf(words), e, n).join(' ');
	}
	function other() {
		const { p, q, e } = example();
		fill(p, q, e, 'TEA');
	}
	function clear() {
		Object.assign(typed, { p: '', q: '', e: '', n: '', d: '' });
		message = '';
	}
	function back() {
		message = text ?? answer.result!.join(' ');
		way = way === 'encrypt' ? 'decrypt' : 'encrypt';
	}
	const all = $derived(
		keys.result
			? Object.entries({
					p: keys.result.key?.p,
					q: keys.result.key?.q,
					n: keys.result.n,
					'φ(n)': keys.result.key?.phi,
					e: keys.result.e,
					d: keys.result.d
				})
					.filter(([, value]) => value !== undefined)
					.map(([name, value]) => `${name} = ${value}`)
					.join('\n')
			: ''
	);
</script>

<Workspace>
	<div class="pair">
		<section class="card panel">
			<Segmented
				options={[
					{ value: 'primes', label: 'From p and q' },
					{ value: 'modulus', label: 'From n and e' }
				]}
				bind:value={from}
				label={tr('What you have')}
			/>
			{#each fields as { name, label } (name)}
				<label>
					<span><i>{name}</i> · {tr(label)}</span>
					<input
						class="input"
						dir="ltr"
						inputmode="numeric"
						autocomplete="off"
						spellcheck="false"
						bind:value={typed[name]}
					/>
				</label>
			{/each}
			{#if fits.length}
				<div class="row">
					<span class="hint">{tr('These fit as e:')}</span>
					{#each fits as value (value)}
						<Button size="sm" onclick={() => (typed.e = `${value}`)}>{value}</Button>
					{/each}
				</div>
			{/if}
			<div class="row">
				<Button size="sm" icon="play" onclick={() => fill(61n, 53n, 17n, 'TEA')}>
					{tr('Try a sample')}
				</Button>
				<Button size="sm" icon="shuffle" onclick={other}>{tr('Other numbers')}</Button>
				{#if Object.values(typed).some(Boolean)}
					<Button size="sm" variant="ghost" onclick={clear}>{tr('Clear')}</Button>
				{/if}
			</div>
		</section>

		<section class="card panel">
			<h2>{tr('Public and private key')}</h2>
			{#if problem}<p role="alert">{tr(problem)}</p>{/if}
			<div class="keys" aria-live="polite">
				{#if keys.result}
					{@const { n, e, d } = keys.result}
					{#if e !== undefined}
						<div class="tile">
							<h3>{tr('Public key')}</h3>
							<p class="number" dir="ltr">{`n = ${n}`}</p>
							<p class="number" dir="ltr">{`e = ${e}`}</p>
							<p class="hint">{tr('Everybody may know it. It encrypts.')}</p>
						</div>
					{/if}
					{#if d !== undefined}
						<div class="tile">
							<h3>{tr('Private key')}</h3>
							<p class="number" dir="ltr">{`d = ${d}`}</p>
							<p class="hint">{tr('It stays secret. It decrypts.')}</p>
						</div>
					{/if}
					<div><CopyButton text={all} /></div>
				{:else if sizes.result}
					<p class="number" dir="ltr">{`n = ${sizes.result.n}`}</p>
					<p class="number" dir="ltr">{`φ(n) = ${sizes.result.phi}`}</p>
					<p class="hint">{tr('Now choose an e that has no common factor with φ(n).')}</p>
				{:else if !problem}
					<p class="hint">
						{from === 'primes'
							? tr('Enter two prime numbers and an e. Then you see n, d and every step.')
							: tr(
									'Enter n and e. If n has up to {most} digits, this page finds both primes, and with them d.',
									{ most: MOST_DIGITS_TO_SPLIT }
								)}
					</p>
				{/if}
			</div>
		</section>
	</div>

	{#if keys.result}
		<section class="card panel">
			<div class="row between">
				<h2>{tr('Message')}</h2>
				<Segmented
					options={[
						{ value: 'encrypt', label: 'Encrypt' },
						{ value: 'decrypt', label: 'Decrypt' }
					]}
					bind:value={way}
					label={tr('What to do')}
					size="sm"
				/>
			</div>
			<label>
				{way === 'encrypt' ? tr('A number or a text') : tr('Encrypted numbers')}
				<textarea
					class="input"
					rows="2"
					dir="auto"
					maxlength="5000"
					spellcheck="false"
					bind:value={message}></textarea>
			</label>
			{#if exponent === undefined}
				<p class="hint">{tr('This needs the e of the public key.')}</p>
			{:else if settled && answer.error}
				<p role="alert">{tr(answer.error)}</p>
			{:else if settled && way === 'decrypt' && message.trim() && !written}
				<p role="alert">{tr('Enter numbers, with a space between them.')}</p>
			{/if}
			{#if !written && numbers && way === 'encrypt'}
				<p class="hint">
					{asOne ? tr('The whole text as a number:') : tr('The text as numbers:')}
					<bdi dir="ltr">{numbers.join(' ')}</bdi>
				</p>
			{/if}
			{#if fitsWhole}
				<label class="check">
					<input type="checkbox" bind:checked={() => asOne, (on: boolean) => (whole = on)} />
					<span>{tr('The whole text as one number')}</span>
				</label>
			{/if}
			<div role="status">
				{#if answer.result}
					<div class="tile result">
						<p class="number large" dir="ltr">{answer.result.join(' ')}</p>
						{#if text}
							<p>
								{tr('As text:')}
								<strong dir="auto">{text}</strong>
							</p>
						{/if}
					</div>
				{/if}
			</div>
			{#if answer.result}
				<div class="row">
					<CopyButton text={text ?? answer.result.join(' ')} />
					{#if (way === 'encrypt' ? keys.result.d : keys.result.e) !== undefined}
						<Button size="sm" icon="arrow-left-right" onclick={back}>
							{way === 'encrypt' ? tr('Decrypt it again') : tr('Encrypt it again')}
						</Button>
					{/if}
				</div>
			{/if}
		</section>

		<section class="card panel">
			<h2>{tr('Step by step')}</h2>
			<RsaSteps
				key={keys.result.key}
				tries={keys.result.tries}
				n={keys.result.n}
				{way}
				{exponent}
				first={answer.result ? numbers?.[0] : undefined}
				result={answer.result?.[0]}
				many={(numbers?.length ?? 0) > 1}
			/>
		</section>
	{/if}

	<section class="card panel">
		<h2>{tr('Why real keys are so long')}</h2>
		<p>
			{tr(
				'Whoever splits n into its two primes can work out d. For the numbers of a lesson, that takes a moment. In September 2026, a number with 270 digits (896 bits) was split. It took about 30 years of computing time, spread over up to 2,048 graphics chips.'
			)}
		</p>
		<p>
			{tr(
				'So today’s keys have at least 2,048 bits, or 617 digits. Real programs also add random numbers to every message, which this page leaves out. That’s why these keys are only for learning.'
			)}
		</p>
	</section>
</Workspace>

<style>
	i {
		font-family: var(--font-mono);
		font-style: normal;
		font-weight: 700;
	}
	label span {
		font-size: var(--fs-14);
	}
	.keys,
	.tile {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: minmax(0, 1fr);
	}
	h3 {
		font-size: var(--fs-16);
	}
	.number {
		font: 600 var(--fs-16) var(--font-mono);
		overflow-wrap: anywhere;
	}
	:global([dir='rtl']) .number {
		text-align: end;
	}
	.large {
		font-size: var(--fs-20);
	}
	.result {
		max-height: 320px;
		overflow: auto;
	}
	[role='status']:empty {
		display: none;
	}
</style>
