<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { power, type Key, type Power } from '@tiffin/tools/security/rsa';

	/** How each number comes about, written out as in an exercise book. */
	interface Props {
		key?: Key;
		tries?: number;
		n: bigint;
		way: 'encrypt' | 'decrypt';
		exponent?: bigint;
		/** The first number of the message, and what it becomes. */
		first?: bigint;
		result?: bigint;
		many: boolean;
	}
	let { key, tries, n, way, exponent, first, result, many }: Props = $props();

	const GOAL = 'e × d mod φ(n) = 1';
	/** Longer tables help nobody. */
	const MOST_ROWS = 40;
	/** What's squared, and what it's multiplied by. */
	const calculation = ({ from, times }: Power, base: bigint) =>
		`${from}² ${times ? `× ${base} ` : ''}`;
	const rowsOf = (base: bigint, by: bigint) => {
		const rows: Power[] = [];
		power(base, by, n, rows);
		return rows;
	};
	const minus = (value: bigint) => String(value).replace('-', '−');
	const last = $derived(key?.rows.at(-1)?.multiple ?? 1n);
</script>

{#snippet raised(before: string, base: string, by: string, after: string)}
	{before}{base}<span class="visually-hidden">^</span><sup>{by}</sup>{after}
{/snippet}

{#snippet powers(
	letters: string,
	base: string,
	by: string,
	from: bigint,
	to: bigint,
	count: bigint
)}
	{@const binary = count.toString(2)}
	<p class="formula" dir="ltr">{@render raised(`${letters} = `, base, by, ' mod n')}</p>
	<p class="formula" dir="ltr">
		{@render raised(`${letters} = `, String(from), String(count), ` mod ${n} = ${to}`)}
	</p>
	{#if binary.length <= MOST_ROWS}
		<details open={binary.length <= 8}>
			<summary>{tr('Square and multiply')}</summary>
			<p>
				{tr(
					'In binary, {exponent} is {binary}. Start with 1. For each digit, square. For a 1, also multiply by {base}. Each time, only the remainder after dividing by n stays.',
					{ exponent: String(count), binary, base: String(from) }
				)}
			</p>
			<table dir="ltr">
				<thead>
					<tr>
						<th scope="col">{tr('Binary digit')}</th>
						<th scope="col">{tr('Calculation')}</th>
						<th scope="col">{tr('Remainder')}</th>
					</tr>
				</thead>
				<tbody>
					{#each rowsOf(from, count) as row, i (i)}
						<tr><td>{row.bit}</td><td>{calculation(row, from)}</td><td>{row.to}</td></tr>
					{/each}
				</tbody>
			</table>
		</details>
	{:else}
		<p class="hint">
			{tr('The exponent has {count} binary digits, so a table of each step would be too long.', {
				count: binary.length.toLocaleString(language.current)
			})}
		</p>
	{/if}
{/snippet}

<ol>
	{#if key}
		{@const { p, q, phi, lambda, e, d, shorter, rows } = key}
		<li>
			{#if tries === undefined}
				<h3>{tr('Multiply both primes')}</h3>
				<p class="formula" dir="ltr">{`n = p × q = ${p} × ${q} = ${n}`}</p>
				<p>{tr('n belongs to both keys.')}</p>
			{:else}
				<h3>{tr('Split n into its two primes')}</h3>
				<p class="formula" dir="ltr">{`n = ${n} = ${p} × ${q}`}</p>
				<p>
					{tr('That took {count} steps here. For a real key, nobody can do it.', {
						count: tries.toLocaleString(language.current)
					})}
				</p>
			{/if}
		</li>
		<li>
			<h3>{tr('Work out φ(n)')}</h3>
			<p class="formula" dir="ltr">
				{`φ(n) = (p − 1) × (q − 1) = ${p - 1n} × ${q - 1n} = ${phi}`}
			</p>
			<p>
				{tr(
					'That’s how many numbers below n have no common factor with n. Only somebody who knows p and q can work this out.'
				)}
			</p>
		</li>
		<li>
			<h3>{tr('Check e')}</h3>
			<p class="formula" dir="ltr">{`${tr('gcd')}(e, φ(n)) = ${tr('gcd')}(${e}, ${phi}) = 1`}</p>
			<p>{tr('The greatest common divisor is 1, so there’s a d.')}</p>
			{#if e > phi}
				<p>
					{tr('This e is larger than φ(n). It does the same as its remainder, {rest}.', {
						rest: String(e % phi)
					})}
				</p>
			{/if}
		</li>
		<li>
			<h3>{tr('Find d')}</h3>
			<p class="formula" dir="ltr">{GOAL}</p>
			{#if rows.length > MOST_ROWS}
				<p>{tr('The extended Euclidean algorithm finds it.')}</p>
			{:else if rows.length}
				<p>
					{tr(
						'Divide φ(n) by e, then e by the remainder, and so on, until the remainder is 1. Write each remainder as a multiple of e. Here ≡ means that multiples of φ(n) don’t count. This is the extended Euclidean algorithm.'
					)}
				</p>
				<table dir="ltr">
					<thead>
						<tr>
							<th scope="col">{tr('Division with remainder')}</th>
							<th scope="col">{tr('Remainder as a multiple of e')}</th>
						</tr>
					</thead>
					<tbody>
						{#each rows as { a, b, times, rest, multiple }, i (i)}
							<tr>
								<td>{`${a} = ${times} × ${b} + ${rest}`}</td>
								<td>{`${rest} ≡ ${minus(multiple)} × ${e}`}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
			<p class="formula" dir="ltr">
				{last < 0n ? `d = ${minus(last)} + ${phi} = ${d}` : `d = ${d}`}
			</p>
			<p class="formula" dir="ltr">
				{`${e} × ${d} = ${e * d} = ${(e * d) / phi} × ${phi} + 1`}
			</p>
			{#if shorter !== d}
				<p>
					{tr(
						'Some books use λ(n) = {lambda} in place of φ(n). It’s the least common multiple of p − 1 and q − 1. Their d is {d}, and it decrypts just as well.',
						{ lambda: String(lambda), d: String(shorter) }
					)}
				</p>
			{/if}
		</li>
	{/if}
	{#if first !== undefined && result !== undefined && exponent !== undefined}
		<li>
			<h3>{way === 'encrypt' ? tr('Encrypt') : tr('Decrypt')}</h3>
			{#if many}
				<p>{tr('For the first number, {number}:', { number: String(first) })}</p>
			{/if}
			{#if way === 'encrypt'}
				{@render powers('c', 'm', 'e', first, result, exponent)}
			{:else}
				{@render powers('m', 'c', 'd', first, result, exponent)}
			{/if}
		</li>
		{#if way === 'encrypt' && key}
			<li>
				<h3>{tr('Decrypt')}</h3>
				{@render powers('m', 'c', 'd', result, first, key.d)}
			</li>
		{/if}
	{/if}
</ol>

<style>
	ol {
		display: grid;
		gap: var(--s-5);
		margin: 0;
		padding-inline-start: var(--s-5);
		grid-template-columns: minmax(0, 1fr);
	}
	li::marker {
		font-weight: 700;
	}
	h3 {
		font-size: var(--fs-16);
	}
	li > :global(*) + :global(*) {
		margin-top: var(--s-2);
	}
	.formula,
	td {
		font: 600 var(--fs-16) / 1.5 var(--font-mono);
		overflow-wrap: anywhere;
	}
	:global([dir='rtl']) .formula {
		text-align: end;
	}
	sup {
		font-size: 0.75em;
		line-height: 0;
	}
	table {
		border-collapse: collapse;
		max-width: 100%;
	}
	th,
	td {
		padding: 6px var(--s-4) 6px 0;
		border-bottom: 1px solid var(--line);
		text-align: left;
		vertical-align: top;
	}
	th {
		font-size: var(--fs-14);
	}
	td {
		font-size: var(--fs-14);
		font-weight: 500;
	}
	summary {
		min-height: 32px;
		cursor: pointer;
		font-weight: 600;
	}
	details p {
		margin-bottom: var(--s-2);
	}
</style>
