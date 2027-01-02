<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		beforeChange,
		changeBy,
		percentChange,
		percentOf,
		tidy,
		whatPercent,
		wholeFromPart
	} from '@tiffin/tools/lib/percent';
	import { parseAmount } from '@tiffin/tools/lib/money';
	import { readQuery, writeQuery } from '#lib/url-state.js';
	import CalcActions from './CalcActions.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';

	const DEFAULTS = {
		of: ['20', '150'],
		is: ['45', '60'],
		ch: ['50', '65'],
		ad: ['200', '15'],
		wh: ['30', '20'],
		be: ['1180', '18']
	};

	let of = $state([...DEFAULTS.of]);
	let is = $state([...DEFAULTS.is]);
	let ch = $state([...DEFAULTS.ch]);
	let ad = $state([...DEFAULTS.ad]);
	let adDir = $state<'up' | 'down'>('up');
	let wh = $state([...DEFAULTS.wh]);
	let be = $state([...DEFAULTS.be]);
	let beDir = $state<'up' | 'down'>('up');
	let ready = $state(false);

	const pair = (q: URLSearchParams, key: string, fallback: string[]) => {
		const parts = (q.get(key) ?? '').split('_');
		return parts.length >= 2 && parts.slice(0, 2).every((p) => p === '' || parseAmount(p) !== null)
			? parts.slice(0, 2)
			: [...fallback];
	};

	onMount(() => {
		const q = readQuery();
		of = pair(q, 'of', DEFAULTS.of);
		is = pair(q, 'is', DEFAULTS.is);
		ch = pair(q, 'ch', DEFAULTS.ch);
		ad = pair(q, 'ad', DEFAULTS.ad);
		wh = pair(q, 'wh', DEFAULTS.wh);
		be = pair(q, 'be', DEFAULTS.be);
		adDir = q.get('add') === 'down' ? 'down' : 'up';
		beDir = q.get('bed') === 'down' ? 'down' : 'up';
		ready = true;
	});

	$effect(() => {
		const join = (v: string[], d: string[]) =>
			v[0] === d[0] && v[1] === d[1] ? '' : `${v[0]}_${v[1]}`;
		const state = {
			of: join(of, DEFAULTS.of),
			is: join(is, DEFAULTS.is),
			ch: join(ch, DEFAULTS.ch),
			ad: join(ad, DEFAULTS.ad),
			add: adDir === 'down' ? 'down' : '',
			wh: join(wh, DEFAULTS.wh),
			be: join(be, DEFAULTS.be),
			bed: beDir === 'down' ? 'down' : ''
		};
		if (ready) writeQuery(state);
	});

	const v = (s: string | undefined) => parseAmount(s ?? '') ?? Number.NaN;
	const ok = (...n: number[]) => n.every(Number.isFinite);

	const rOf = $derived(ok(v(of[0]), v(of[1])) ? percentOf(v(of[0]), v(of[1])) : null);
	const rIs = $derived(ok(v(is[0]), v(is[1])) ? whatPercent(v(is[0]), v(is[1])) : null);
	const rCh = $derived(ok(v(ch[0]), v(ch[1])) ? percentChange(v(ch[0]), v(ch[1])) : null);
	const rAd = $derived(
		ok(v(ad[0]), v(ad[1])) ? changeBy(v(ad[0]), adDir === 'up' ? v(ad[1]) : -v(ad[1])) : null
	);
	const rWh = $derived(ok(v(wh[0]), v(wh[1])) ? wholeFromPart(v(wh[0]), v(wh[1])) : null);
	const rBe = $derived(
		ok(v(be[0]), v(be[1])) ? beforeChange(v(be[0]), beDir === 'up' ? v(be[1]) : -v(be[1])) : null
	);

	function reset() {
		of = [...DEFAULTS.of];
		is = [...DEFAULTS.is];
		ch = [...DEFAULTS.ch];
		ad = [...DEFAULTS.ad];
		wh = [...DEFAULTS.wh];
		be = [...DEFAULTS.be];
		adDir = 'up';
		beDir = 'up';
	}
</script>

<div class="grid">
	<section class="card q" aria-labelledby="p-of">
		<h2 id="p-of" class="h">{tr('Percent of a number')}</h2>
		<p class="sentence">
			{tr('What is')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={of[0]}
				aria-label={tr('Percentage')}
			/>
			{tr('% of')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={of[1]}
				aria-label={tr('Number')}
			/>?
		</p>
		<p class="answer" aria-live="polite">
			= <output class="mono" dir="ltr" data-testid="pct-of">{tidy(rOf)}</output>
		</p>
		<p class="how mono"><bdi dir="ltr">{of[0] || '?'} × {of[1] || '?'} ÷ 100</bdi></p>
	</section>

	<section class="card q" aria-labelledby="p-is">
		<h2 id="p-is" class="h">{tr('What percent is it?')}</h2>
		<p class="sentence">
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={is[0]}
				aria-label={tr('Part')}
			/>
			{tr('is what % of')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={is[1]}
				aria-label={tr('Whole')}
			/>?
		</p>
		<p class="answer" aria-live="polite">
			= <output class="mono" dir="ltr" data-testid="pct-is">{tidy(rIs)}%</output>
		</p>
		<p class="how mono">
			{tr('{value} ÷ {value2} × 100 · e.g. marks out of total', {
				value: is[0] || '?',
				value2: is[1] || '?'
			})}
		</p>
	</section>

	<section class="card q" aria-labelledby="p-ch">
		<h2 id="p-ch" class="h">{tr('Percentage change')}</h2>
		<p class="sentence">
			<label>
				{tr('Old value')}
				<input dir="ltr" class="inl mono" inputmode="decimal" bind:value={ch[0]} />
			</label>
			<label>
				{tr('New value')}
				<input dir="ltr" class="inl mono" inputmode="decimal" bind:value={ch[1]} />
			</label>
		</p>
		<p class="answer" aria-live="polite">
			= <output class="mono" dir="ltr" data-testid="pct-change">
				{rCh === null ? '—' : `${rCh > 0 ? '+' : ''}${tidy(rCh)}%`}
			</output>
			{#if rCh !== null && rCh !== 0}<span class="tag" class:down={rCh < 0}>
					{rCh > 0 ? tr('increase') : tr('decrease')}
				</span>{/if}
		</p>
		<p class="how mono">
			<bdi dir="ltr">({ch[1] || '?'} − {ch[0] || '?'}) ÷ |{ch[0] || '?'}| × 100</bdi>
		</p>
	</section>

	<section class="card q" aria-labelledby="p-ad">
		<h2 id="p-ad" class="h">{tr('Add or take off a percentage')}</h2>
		<Segmented
			label={tr('Direction')}
			size="sm"
			bind:value={adDir}
			options={[
				{ value: 'up', label: 'Increase' },
				{ value: 'down', label: 'Decrease / discount' }
			]}
		/>
		<p class="sentence">
			{adDir === 'up' ? tr('Increase') : tr('Decrease')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={ad[0]}
				aria-label={tr('Number')}
			/>
			{tr('by')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={ad[1]}
				aria-label={tr('Percentage')}
			/>%
		</p>
		<p class="answer" aria-live="polite">
			= <output class="mono" dir="ltr" data-testid="pct-add">{tidy(rAd)}</output>
		</p>
		<p class="how mono">
			<bdi dir="ltr">
				{ad[0] || '?'} × (100 {adDir === 'up' ? '+' : '−'}
				{ad[1] || '?'}) ÷ 100
			</bdi>
		</p>
	</section>

	<section class="card q" aria-labelledby="p-wh">
		<h2 id="p-wh" class="h">{tr('Find the whole')}</h2>
		<p class="sentence">
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={wh[0]}
				aria-label={tr('Part')}
			/>
			{tr('is')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={wh[1]}
				aria-label={tr('Percentage')}
			/>{tr('% of what?')}
		</p>
		<p class="answer" aria-live="polite">
			= <output class="mono" dir="ltr" data-testid="pct-whole">{tidy(rWh)}</output>
		</p>
		<p class="how mono"><bdi dir="ltr">{wh[0] || '?'} × 100 ÷ {wh[1] || '?'}</bdi></p>
	</section>

	<section class="card q" aria-labelledby="p-be">
		<h2 id="p-be" class="h">{tr('Reverse percentage')}</h2>
		<Segmented
			label={tr('The value went')}
			size="sm"
			bind:value={beDir}
			options={[
				{ value: 'up', label: 'Up (e.g. tax added)' },
				{ value: 'down', label: 'Down (e.g. discount)' }
			]}
		/>
		<p class="sentence">
			{tr('After {value}', { value: beDir === 'up' ? tr('adding') : tr('taking off') })}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={be[1]}
				aria-label={tr('Percentage')}
			/>{tr('% it is')}
			<input
				dir="ltr"
				class="inl mono"
				inputmode="decimal"
				bind:value={be[0]}
				aria-label={tr('Final value')}
			/>{tr('. What was it before?')}
		</p>
		<p class="answer" aria-live="polite">
			= <output class="mono" dir="ltr" data-testid="pct-before">{tidy(rBe)}</output>
		</p>
		<p class="how mono">
			<bdi dir="ltr">
				{be[0] || '?'} × 100 ÷ (100 {beDir === 'up' ? '+' : '−'}
				{be[1] || '?'})
			</bdi>
		</p>
	</section>
</div>
<div class="foot"><CalcActions onreset={reset} /></div>

<style>
	.grid {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
	}
	.q {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
		break-inside: avoid;
	}
	.h {
		font-size: var(--fs-16);
	}
	.sentence,
	.sentence label {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-16);
	}
	.sentence:has(label) {
		column-gap: var(--s-4);
	}
	.inl {
		width: 7.5em;
		min-height: 44px;
		padding: 0 10px;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		font-size: var(--fs-16);
	}
	.inl:focus {
		outline: none;
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	.answer {
		display: flex;
		align-items: baseline;
		gap: 10px;
		flex-wrap: wrap;
		font-size: var(--fs-24);
		font-weight: 700;
	}
	.answer output {
		color: var(--accent);
		word-break: break-all;
	}
	.tag {
		font-size: var(--fs-12);
		font-weight: 600;
		padding: 2px 10px;
		border-radius: 999px;
		background: var(--local-soft);
		color: var(--local);
	}
	.tag.down {
		background: var(--danger-soft);
		color: var(--danger);
	}
	.how {
		color: var(--muted);
		font-size: var(--fs-12);
	}
	.foot {
		margin-top: var(--s-4);
	}
</style>
