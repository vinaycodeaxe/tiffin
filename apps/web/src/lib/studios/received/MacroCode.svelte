<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { readable } from '@tiffin/tools/security/macros/code';
	import type { Place } from '@tiffin/tools/security/macros/meaning';
	import { paint } from '@tiffin/tools/security/macros/paint';
	import type { Module } from '@tiffin/tools/security/macros/vba';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import SearchField from '#lib/ui/SearchField.svelte';
	import Pager from '../data/Pager.svelte';
	import Places from './Places.svelte';

	let {
		modules,
		names,
		spot,
		onback
	}: {
		modules: Module[];
		/** What each module is called on the page. */
		names: string[];
		/** A line that somebody wants to see. A new object each time, also for the same line. */
		spot: Place | null;
		/** Returns to where that was clicked. */
		onback?: () => void;
	} = $props();

	const PAGE = 200;
	const MANY = 100;
	/** Letters of one line, and of all lines on a page. VBA has no line over 1023, and a page with millions would stand still. */
	const WIDE = 2000;
	const ROOM = 100_000;
	const id = $props.id();

	let chosen = $state(0);
	let first = $state(0);
	let marked = $state(0);
	let query = $state('');

	const module = $derived(modules[chosen]);
	const lines = $derived(module?.code.split('\n') ?? []);
	const shown = $derived.by(() => {
		let left = ROOM;
		return lines.slice(first, first + PAGE).map((line) => {
			const size = Math.min(line.length, WIDE, left);
			left -= size;
			return readable(line.slice(0, size)) + (size < line.length ? ' …' : '');
		});
	});
	const painted = $derived(
		module?.kind === 'texts'
			? shown.map((text) => [{ kind: '' as const, text }])
			: paint(shown.join('\n'), module?.kind === 'sheet')
	);
	const found = $derived.by(() => {
		const words = query.trim().toLowerCase();
		const out: Place[] = [];
		if (words.length < 2) return null;
		for (const [i, { code }] of modules.entries()) {
			if (!code.toLowerCase().includes(words)) continue;
			for (const [n, text] of code.split('\n').entries()) {
				if (!text.toLowerCase().includes(words)) continue;
				if (out.length > MANY) return out;
				out.push({ module: i, line: n + 1, code: text.trim().slice(0, 300) });
			}
		}
		return out;
	});

	function turn(to: number) {
		first = to;
		marked = 0;
	}

	export async function show({ module: number, line }: Place) {
		chosen = number;
		first = Math.floor((line - 1) / PAGE) * PAGE;
		marked = line;
		await tick();
		const target = document.getElementById(`${id}-${line}`);
		target?.focus({ preventScroll: true });
		target?.scrollIntoView({ block: 'center' });
	}
	$effect(() => {
		if (spot) untrack(() => void show(spot));
	});
</script>

<div class="top">
	{#if modules.length > 1}
		<label>
			{tr('Modules')}
			<select class="input" bind:value={chosen} onchange={() => turn(0)}>
				{#each names as name, i (i)}<option value={i}>{name}</option>{/each}
			</select>
		</label>
	{/if}
	<SearchField
		bind:value={query}
		label={tr('Search the code')}
		placeholder={tr('Search the code')}
		controls="{id}-found"
	/>
</div>
<div id="{id}-found" role="status" class="found">
	{#if found}
		<p class="hint">
			{found.length
				? tr('Lines found: {count}', {
						count: found.length > MANY ? `${MANY}+` : found.length
					})
				: tr('No matches')}
		</p>
	{/if}
</div>
{#if found?.length}
	<Places places={found.slice(0, MANY)} {names} few={5} onpick={show} />
{/if}

{#if module}
	{#if !module.code}
		<p>{tr('This module is empty.')}</p>
	{:else}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="scroll mono"
			dir="ltr"
			role="region"
			aria-label={tr('Code of {name}', { name: names[chosen] ?? '' })}
			tabindex="0"
		>
			<ol start={first + 1}>
				{#each painted as pieces, i (first + i)}
					<li id="{id}-{first + i + 1}" class:marked={marked === first + i + 1} tabindex="-1">
						<!-- prettier-ignore -->
						<code>{#each pieces as { kind, text }, n (n)}{#if kind}<span class={kind}>{text}</span>{:else}{text}{/if}{/each}</code>
					</li>
				{/each}
			</ol>
		</div>
		{#if lines.length > PAGE}
			<Pager {first} count={shown.length} size={PAGE} total={lines.length} onturn={turn} />
		{/if}
		<div class="actions">
			{#if onback}<Button size="sm" icon="undo-2" onclick={onback}>{tr('Go back')}</Button>{/if}
			<CopyButton
				text={module.code}
				ariaLabel={tr('Copy {label}', { label: names[chosen] ?? '' })}
			/>
		</div>
	{/if}
{/if}

<style>
	.top {
		display: grid;
		gap: var(--s-3);
	}
	.found:empty {
		display: none;
	}
	.scroll {
		max-height: 32rem;
		background: var(--tile);
		font-size: var(--fs-12);
		line-height: 1.7;
	}
	ol {
		box-sizing: border-box;
		min-width: max-content;
		margin: 0;
		padding: var(--s-2) 0;
		padding-inline-start: 4.5em;
		text-align: start;
	}
	li {
		padding-inline: var(--s-2);
		scroll-margin: var(--s-4);
		/* The numbers stay in sight. */
		scroll-margin-inline-start: 5em;
	}
	li::marker {
		color: var(--muted);
	}
	li.marked {
		background: var(--primary-soft);
		box-shadow: inset 3px 0 var(--accent);
	}
	li:focus {
		outline: none;
	}
	li:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}
	code {
		font: inherit;
		white-space: pre;
	}
	.key {
		color: var(--accent);
		font-weight: 600;
	}
	.text {
		color: var(--local);
	}
	.note {
		color: var(--muted);
		font-style: italic;
	}
</style>
