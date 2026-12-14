<script lang="ts">
	import {
		allBases,
		bitLength,
		bitsOf,
		fits,
		flipBit,
		groupDigits,
		parseInteger,
		smallestWidth,
		toBase,
		toSigned,
		toUnsigned
	} from '@tiffin/tools/lib/bases';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let input = $state('0xC0FFEE');
	let base = $state<string>('auto');
	let custom = $state(7);
	let upper = $state(true);
	let width = $state<'8' | '16' | '32' | '64' | '128'>('32');
	let signed = $state(true);

	const parsed = $derived(parseInteger(input, base === 'auto' ? 'auto' : Number(base)));
	const value = $derived(parsed.ok ? parsed.value : 0n);
	const bits = $derived(Number(width));
	const all = $derived(allBases(value, upper));
	const pattern = $derived(toUnsigned(value, bits));
	const inRange = $derived(fits(value, bits, signed));
	const rows = $derived([
		{ id: 'bin', label: 'Binary', base: 2, text: groupDigits(all.bin, 4) },
		{ id: 'oct', label: 'Octal', base: 8, text: all.oct },
		{ id: 'dec', label: 'Decimal', base: 10, text: groupDigits(all.dec, 3, ',') },
		{ id: 'hex', label: 'Hexadecimal', base: 16, text: groupDigits(all.hex, 4) },
		{ id: 'b36', label: 'Base 36', base: 36, text: all.b36 },
		{
			id: 'custom',
			label: `Base ${custom}`,
			base: custom,
			text: toBase(value, Math.max(2, Math.min(36, Math.round(custom) || 2)), upper)
		}
	]);
	const plain = (t: string) => t.replace(/[ ,]/g, '');

	function setFromPattern(p: bigint) {
		const v = signed ? toSigned(p, bits) : p;
		input = v.toString(10);
		base = 'auto';
	}
</script>

<div class="studio">
	<section class="card pane" aria-label="Number">
		<div class="row">
			<label class="field grow">
				<span class="label">Number</span>
				<input
					id="base-input"
					class="input mono big"
					bind:value={input}
					spellcheck="false"
					autocomplete="off"
					aria-invalid={!parsed.ok}
					aria-describedby="base-status"
				/>
			</label>
			<label class="field">
				<span class="label">Written in</span>
				<select class="input" bind:value={base}>
					<option value="auto">Auto (0x, 0o, 0b or decimal)</option>
					<option value="2">Binary (2)</option>
					<option value="8">Octal (8)</option>
					<option value="10">Decimal (10)</option>
					<option value="16">Hex (16)</option>
					<option value="36">Base 36</option>
					{#each Array.from({ length: 35 }, (_, i) => i + 2).filter((b) => ![2, 8, 10, 16, 36].includes(b)) as b (b)}
						<option value={String(b)}>Base {b}</option>
					{/each}
				</select>
			</label>
		</div>
		<p id="base-status" class="status" aria-live="polite">
			{#if !parsed.ok}
				<span class="err"><Icon name="triangle-exclamation-point" size={16} /> {parsed.error}</span>
			{:else}
				<span class="muted">
					{bitLength(value)} significant bit{bitLength(value) === 1 ? '' : 's'}{smallestWidth(
						value,
						value < 0n
					)
						? ` · fits in ${smallestWidth(value, value < 0n)}-bit ${value < 0n ? 'signed' : 'unsigned'}`
						: ''}
				</span>
			{/if}
		</p>
		<label class="check"><input type="checkbox" bind:checked={upper} /> Uppercase letters</label>
		<dl class="kv">
			{#each rows as r (r.id)}
				<div>
					<dt>
						{#if r.id === 'custom'}
							<label class="custom">
								Base
								<input
									class="input mono"
									type="number"
									min="2"
									max="36"
									bind:value={custom}
									aria-label="Custom base"
								/>
							</label>
						{:else}
							{r.label}
						{/if}
					</dt>
					<dd>
						<code>{r.text}</code>
						<CopyButton text={plain(r.text)} variant="ghost" ariaLabel="Copy {r.label}" />
					</dd>
				</div>
			{/each}
		</dl>
	</section>

	<section class="card pane" aria-labelledby="bits-h">
		<h2 id="bits-h" class="h">Bits & two’s complement</h2>
		<div class="row">
			<Segmented
				label="Bit width"
				size="sm"
				bind:value={width}
				options={[
					{ value: '8', label: '8' },
					{ value: '16', label: '16' },
					{ value: '32', label: '32' },
					{ value: '64', label: '64' },
					{ value: '128', label: '128' }
				]}
			/>
			<label class="check"><input type="checkbox" bind:checked={signed} /> Signed</label>
		</div>
		{#if parsed.ok && !inRange}
			<p class="warn">
				<Icon name="triangle-exclamation-point" size={16} />
				{value} doesn't fit in {bits}-bit {signed ? 'signed' : 'unsigned'} — the pattern below keeps the
				low {bits} bits.
			</p>
		{/if}
		<dl class="kv">
			<div>
				<dt>Unsigned</dt>
				<dd><code>{pattern.toString(10)}</code></dd>
			</div>
			<div>
				<dt>Signed (two’s complement)</dt>
				<dd><code>{toSigned(pattern, bits).toString(10)}</code></dd>
			</div>
			<div>
				<dt>Hex pattern</dt>
				<dd>
					<code>0x{groupDigits(toBase(pattern, 16, upper).padStart(bits / 4, '0'), 4, '_')}</code>
				</dd>
			</div>
		</dl>
		{#if bits <= 64}
			<div
				class="bits"
				role="group"
				aria-label="{bits} bits, most significant first. Press a bit to flip it."
			>
				{#each bitsOf(pattern, bits) as b, i (i)}
					{@const index = bits - 1 - i}
					<button
						type="button"
						class="bit"
						class:one={b === 1}
						class:gap={index % 4 === 3 && i !== 0}
						aria-pressed={b === 1}
						title="Bit {index}"
						onclick={() => setFromPattern(flipBit(pattern, index))}
					>
						<span class="visually-hidden">Bit {index}:</span>
						{b}
					</button>
				{/each}
			</div>
		{:else}
			<p class="muted small">The bit grid shows up to 64 bits; 128-bit values are listed above.</p>
		{/if}
	</section>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
	}
	.pane {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
		min-width: 0;
	}
	.h {
		font-size: var(--fs-16);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--s-3);
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.grow {
		flex: 1;
		min-width: min(100%, 260px);
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.big {
		font-size: var(--fs-20);
		min-height: 52px;
	}
	.status {
		min-height: 22px;
		font-size: var(--fs-14);
	}
	.err,
	.warn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
	}
	.warn {
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
		accent-color: var(--primary);
	}
	.kv {
		margin: 0;
		display: grid;
		gap: 4px;
	}
	.kv div {
		display: grid;
		grid-template-columns: minmax(7rem, 12rem) minmax(0, 1fr);
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		border-radius: 10px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.kv dt {
		font-size: var(--fs-12);
		color: var(--muted);
		font-weight: 600;
	}
	.kv dd {
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		min-width: 0;
	}
	.kv code {
		min-width: 0;
		overflow-wrap: anywhere;
		font-size: var(--fs-14);
	}
	.custom {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.custom input {
		width: 72px;
		min-height: 34px;
		padding: 4px 8px;
	}
	.bits {
		display: flex;
		flex-wrap: wrap;
		gap: 3px;
	}
	.bit {
		width: 28px;
		height: 36px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		font-family: var(--font-mono);
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.bit.one {
		background: var(--primary-soft);
		color: var(--text);
		border-color: var(--accent);
		font-weight: 700;
	}
	.bit.gap {
		margin-left: 8px;
	}
	.small {
		font-size: var(--fs-12);
	}
	@media (pointer: coarse) {
		/* Eight to a row on a phone: a byte per line. */
		.bit {
			width: 40px;
			height: 44px;
		}
		.custom input,
		.check {
			min-height: 44px;
		}
	}
</style>
