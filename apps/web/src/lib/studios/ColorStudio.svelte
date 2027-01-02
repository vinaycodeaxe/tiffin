<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		contrastRatio,
		formatAll,
		formatRatio,
		inGamut,
		parseColor,
		readableOn,
		suggestPassing,
		toHex,
		WCAG,
		wcagResults,
		type Rgba
	} from '@tiffin/tools/lib/color';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	// ── Converter ──
	let input = $state('#c6f432');
	const parsed = $derived(parseColor(input));
	let last = $state<Rgba>({ r: 0.776, g: 0.957, b: 0.196, alpha: 1 });
	$effect(() => {
		if (parsed) last = parsed;
	});
	const color = $derived(parsed ?? last);
	const formats = $derived(formatAll(color));
	const outside = $derived(!!parsed && !inGamut(parsed));
	const rows = $derived([
		{ label: 'HEX', value: formats.hex },
		{ label: 'RGB', value: formats.rgb },
		{ label: 'HSV / HSB', value: formats.hsv },
		{ label: 'sRGB', value: formats.srgb },
		{ label: 'Linear sRGB', value: formats.linear },
		{ label: 'HSL', value: formats.hsl },
		{ label: 'HWB', value: formats.hwb },
		{ label: 'OKLCH', value: formats.oklch },
		{ label: 'OKLab', value: formats.oklab },
		{ label: 'CMYK (approx.)', value: formats.cmyk },
		...(formats.name ? [{ label: 'CSS name', value: formats.name }] : [])
	]);
	const pickerHex = $derived(toHex(color, false));

	function setAlpha(a: number) {
		input = toHex({ ...color, alpha: a }, a < 1);
	}

	// ── Contrast ──
	let fgText = $state('#5b6472');
	let bgText = $state('#ffffff');
	const fg = $derived(parseColor(fgText));
	const bg = $derived(parseColor(bgText));
	const ratio = $derived(fg && bg ? contrastRatio(fg, bg) : null);
	const results = $derived(ratio ? wcagResults(ratio) : null);
	let target = $state<'4.5' | '3' | '7'>('4.5');
	let adjust = $state<'text' | 'background'>('text');
	const suggestions = $derived.by(() => {
		if (!fg || !bg || !ratio) return [];
		const t = Number(target);
		if (Math.floor(ratio * 100) / 100 >= t) return [];
		return adjust === 'text'
			? suggestPassing(fg, bg, t, 'text')
			: suggestPassing(bg, fg, t, 'background');
	});

	function swap() {
		[fgText, bgText] = [bgText, fgText];
	}

	function useSuggestion(hex: string) {
		if (adjust === 'text') fgText = hex;
		else bgText = hex;
	}

	const css = (c: Rgba | null) => (c ? formatAll(c).rgb : 'transparent');
</script>

<div class="studio">
	<section class="card pane" aria-labelledby="conv-h">
		<h2 id="conv-h" class="h">{tr('Convert a colour')}</h2>
		<div class="convert">
			<div class="swatch" aria-hidden="true">
				<span style:background={css(color)}></span>
			</div>
			<div class="fields">
				<label class="field">
					<span class="label">
						{tr('Colour (HEX, rgb(), hsl(), hsv(), color(), oklch(), cmyk(), name…)')}
					</span>
					<input
						dir="ltr"
						id="color-input"
						class="input mono"
						bind:value={input}
						spellcheck="false"
						autocomplete="off"
						aria-invalid={!parsed}
						aria-describedby="color-status"
					/>
				</label>
				<div class="row">
					<label class="pick">
						<input
							type="color"
							value={pickerHex}
							oninput={(e) =>
								(input =
									color.alpha < 1
										? toHex({ ...parseColor(e.currentTarget.value)!, alpha: color.alpha }, true)
										: e.currentTarget.value)}
						/>
						<span>{tr('Pick')}</span>
					</label>
					<label class="alpha">
						<span>
							{tr('Opacity')}
							<span class="mono"><bdi dir="ltr">{Math.round(color.alpha * 100)}%</bdi></span>
						</span>
						<input
							type="range"
							min="0"
							max="100"
							value={Math.round(color.alpha * 100)}
							oninput={(e) => setAlpha(Number(e.currentTarget.value) / 100)}
						/>
					</label>
				</div>
				<p id="color-status" class="status" aria-live="polite">
					{#if !parsed}
						<Icon name="triangle-exclamation-point" size={16} />
						{tr("That isn't a colour yet — showing the last valid one.")}
					{:else if outside}
						<Icon name="info" size={16} />
						{tr('Outside the sRGB gamut; screen formats show the nearest displayable colour.')}
					{/if}
				</p>
			</div>
		</div>
		<dl class="formats">
			{#each rows as r (r.label)}
				<div>
					<dt>{tr(r.label)}</dt>
					<dd>
						<code>{r.value}</code>
						<CopyButton
							text={r.value}
							variant="ghost"
							ariaLabel={tr('Copy {label} {value}', { label: tr(r.label), value: r.value })}
						/>
					</dd>
				</div>
			{/each}
		</dl>
	</section>

	<section class="card pane" aria-labelledby="contrast-h">
		<h2 id="contrast-h" class="h">{tr('Contrast checker (WCAG 2.2)')}</h2>
		<div class="pair">
			<div class="field">
				<label class="label" for="fg-input">{tr('Text colour')}</label>
				<span class="combo">
					<input
						type="color"
						aria-label={tr('Pick text colour')}
						value={fg ? toHex(fg, false) : '#000000'}
						oninput={(e) => (fgText = e.currentTarget.value)}
					/>
					<input
						dir="ltr"
						id="fg-input"
						class="input mono"
						bind:value={fgText}
						spellcheck="false"
						autocomplete="off"
						aria-invalid={!fg}
					/>
				</span>
			</div>
			<Button
				variant="ghost"
				icon="arrow-left-right"
				onclick={swap}
				aria-label="{tr('Swap')}: {tr('Text colour')}, {tr('Background')}"
			>
				{tr('Swap')}
			</Button>
			<div class="field">
				<label class="label" for="bg-input">{tr('Background')}</label>
				<span class="combo">
					<input
						type="color"
						aria-label={tr('Pick background colour')}
						value={bg ? toHex(bg, false) : '#ffffff'}
						oninput={(e) => (bgText = e.currentTarget.value)}
					/>
					<input
						dir="ltr"
						id="bg-input"
						class="input mono"
						bind:value={bgText}
						spellcheck="false"
						autocomplete="off"
						aria-invalid={!bg}
					/>
				</span>
			</div>
		</div>

		{#if ratio && results && fg && bg}
			<div class="result">
				<div class="sample" style:background={css(bg)} style:color={css(fg)}>
					<p class="big">{tr('Large text 24px')}</p>
					<p>{tr('Normal body text at 16 pixels reads like this.')}</p>
					<span class="ui" style:border-color={css(fg)}>UI</span>
				</div>
				<div class="score">
					<p class="ratio mono" aria-live="polite">
						<span class="visually-hidden">{tr('Contrast ratio')}</span>{formatRatio(ratio)}
					</p>
					<table>
						<caption class="visually-hidden">{tr('WCAG results')}</caption>
						<tbody>
							{#each WCAG as w (w.id)}
								<tr class:pass={results[w.id]}>
									<th scope="row">{tr(w.label)}</th>
									<td class="mono">{w.min}:1</td>
									<td>
										<span class="verdict">
											<Icon name={results[w.id] ? 'circle-check' : 'x'} size={16} />
											{results[w.id] ? tr('Pass') : tr('Fail')}
										</span>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>

			<div class="fix">
				<div class="row">
					<Segmented
						label={tr('Target')}
						size="sm"
						bind:value={target}
						options={[
							{ value: '3', label: '3:1 large / UI' },
							{ value: '4.5', label: '4.5:1 AA' },
							{ value: '7', label: '7:1 AAA' }
						]}
					/>
					<Segmented
						label={tr('Adjust')}
						size="sm"
						bind:value={adjust}
						options={[
							{ value: 'text', label: 'Adjust text' },
							{ value: 'background', label: 'Adjust background' }
						]}
					/>
				</div>
				{#if Math.floor(ratio * 100) / 100 >= Number(target)}
					<p class="ok">
						<Icon name="circle-check" size={16} />
						{tr('These colours already reach {target}:1.', { target })}
					</p>
				{:else if suggestions.length}
					<p class="muted small">
						{tr('Closest colours that reach {target}:1 (same hue, only lightness changes):', {
							target
						})}
					</p>
					<ul class="suggest">
						{#each suggestions as s (s.hex)}
							<li>
								<span class="dot" style:background={s.hex} style:color={readableOn(s.color)}>
									Aa
								</span>
								<code>{s.hex}</code>
								<span class="muted small">{tr(s.direction)} · {formatRatio(s.ratio)}</span>
								<Button size="sm" onclick={() => useSuggestion(s.hex)}>{tr('Use')}</Button>
								<CopyButton
									text={s.hex}
									variant="ghost"
									ariaLabel={tr('Copy {hex}', { hex: s.hex })}
								/>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="muted">
						{tr(
							'No colour with this hue reaches {target}:1 here — try adjusting the other colour.',
							{ target }
						)}
					</p>
				{/if}
			</div>
		{:else}
			<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr('Enter two valid colours to compare.')}
			</p>
		{/if}
	</section>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
	}
	@media (min-width: 1000px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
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
	.convert {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr);
		gap: var(--s-3);
		align-items: start;
	}
	.swatch {
		width: 96px;
		height: 96px;
		border-radius: 16px;
		overflow: hidden;
		border: 1px solid var(--line);
		background-image:
			linear-gradient(45deg, #ccc 25%, transparent 25%),
			linear-gradient(-45deg, #ccc 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #ccc 75%),
			linear-gradient(-45deg, transparent 75%, #ccc 75%);
		background-size: 16px 16px;
		background-color: #fff;
	}
	.swatch span {
		display: block;
		width: 100%;
		height: 100%;
	}
	.fields {
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	.field {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-3);
	}
	.pick {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
	}
	input[type='color'] {
		width: 44px;
		height: 44px;
		padding: 3px;
		border: 1px solid var(--line-strong);
		border-radius: 10px;
		background: var(--surface);
		cursor: pointer;
		flex: none;
	}
	.alpha {
		display: grid;
		gap: 2px;
		flex: 1;
		min-width: 160px;
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.alpha input {
		accent-color: var(--accent);
	}
	.status {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 20px;
		font-size: var(--fs-12);
		color: var(--warning);
	}
	.formats {
		margin: 0;
		display: grid;
		gap: 4px;
	}
	.formats div {
		display: grid;
		grid-template-columns: 9rem minmax(0, 1fr);
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		border-radius: 10px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.formats dt {
		font-size: var(--fs-12);
		color: var(--muted);
		font-weight: 600;
	}
	.formats dd {
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		min-width: 0;
	}
	.formats code {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.pair {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: end;
		gap: var(--s-2);
	}
	@media (max-width: 560px) {
		.pair {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.combo {
		display: flex;
		gap: 6px;
	}
	.result {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 640px) {
		.result {
			grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
		}
	}
	.sample {
		padding: var(--s-4);
		border-radius: 14px;
		border: 1px solid var(--line);
		display: grid;
		gap: 8px;
		align-content: start;
	}
	.sample .big {
		font-size: 24px;
		font-weight: 600;
	}
	.sample .ui {
		justify-self: start;
		padding: 4px 12px;
		border: 2px solid;
		border-radius: 8px;
		font-weight: 600;
	}
	.score {
		display: grid;
		gap: 6px;
		align-content: start;
	}
	.ratio {
		font-size: var(--fs-32);
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
	}
	th {
		text-align: start;
		font-weight: 500;
	}
	td,
	th {
		padding: 5px 4px;
		border-top: 1px solid var(--line);
	}
	.verdict {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
		font-weight: 600;
		overflow-wrap: break-word;
	}
	tr.pass .verdict {
		color: var(--success);
	}
	.fix {
		display: grid;
		gap: 8px;
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.ok {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--success);
	}
	.small {
		font-size: var(--fs-12);
	}
	.suggest {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.suggest li {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		padding: 6px 8px;
		border-radius: 10px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.dot {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 10px;
		font-weight: 700;
		font-size: var(--fs-12);
		border: 1px solid var(--line);
	}
	.err {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
	}
</style>
