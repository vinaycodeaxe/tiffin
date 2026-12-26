<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		documentColours,
		documentLanguages,
		documentPapers
	} from '@tiffin/tools/lib/document-text';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import type { Form } from './work.svelte.js';

	interface Props {
		now: Form;
		designs: readonly { id: string; label: string }[];
		languages: string[];
		/** Whether it would fit on one page. Null when it needs no help with that. */
		fits: boolean | null;
		/** A small picture of a design in a colour. */
		thumb: Snippet<[design: string, colour: string]>;
		onlanguage: (language: string) => void;
	}
	let { now = $bindable(), designs, languages, fits, thumb, onlanguage }: Props = $props();
	const uid = $props.id();
	const colour = $derived(documentColours.find((c) => c.id === now.colour)!.value);
</script>

<section class="card panel" aria-labelledby="{uid}-look">
	<h2 id="{uid}-look">{tr('Design')}</h2>
	<div class="choices">
		<div class="designs" role="radiogroup" aria-labelledby="{uid}-look">
			{#each designs as design (design.id)}
				<label class="design">
					<input type="radio" name="{uid}-design" value={design.id} bind:group={now.design} />
					<span class="face">
						<span class="thumb" aria-hidden="true">{@render thumb(design.id, colour)}</span>
						<span>{tr(design.label)}</span>
					</span>
				</label>
			{/each}
		</div>
		<div class="colours" role="radiogroup" aria-label={tr('Colour')}>
			{#each documentColours as c (c.id)}
				<label class="colour" title={tr(c.label)}>
					<input
						type="radio"
						name="{uid}-colour"
						value={c.id}
						aria-label={tr(c.label)}
						bind:group={now.colour}
					/>
					<span class="dot" style:background={c.value}><Icon name="check" size={16} /></span>
				</label>
			{/each}
		</div>
	</div>
	<div class="settings">
		<label>
			{tr('Paper size')}
			<select class="input" bind:value={now.paper}>
				{#each Object.entries(documentPapers) as [id, paper] (id)}
					<option value={id}>{tr(paper.label)}</option>
				{/each}
			</select>
		</label>
		<label>
			{tr('Language')}
			<select
				class="input"
				value={now.language}
				onchange={(e) => onlanguage(e.currentTarget.value)}
			>
				{#each languages as id (id)}
					<option value={id} lang={id}>{documentLanguages[id]!.name}</option>
				{/each}
			</select>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={now.onePage} />
			{tr('Fit on one page')}
		</label>
	</div>
	<p class="hint" role="status">
		{#if now.onePage && fits === false}
			{tr('There’s too much for one page at a size that’s easy to read.')}
		{/if}
	</p>
</section>

<style>
	.panel {
		gap: var(--s-3);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		align-items: start;
		justify-content: space-between;
		gap: var(--s-3) var(--s-4);
	}
	.designs {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 88px);
		gap: var(--s-2);
	}
	.design,
	.colour {
		position: relative;
	}
	/* The radio button is as large as what stands for it, also for a finger that explores the screen. */
	.design input,
	.colour input {
		position: absolute;
		z-index: 1;
		inset: 0;
		inline-size: 100%;
		block-size: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.face {
		display: grid;
		justify-items: center;
		gap: 6px;
		block-size: 100%;
		padding: 8px 4px 6px;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-12);
		text-align: center;
	}
	.thumb {
		inline-size: 100%;
		max-inline-size: 48px;
		background: #ffffff;
		outline: 1px solid var(--line-strong);
	}
	.design:hover .face {
		background: var(--tile-hover);
	}
	.design input:checked + .face {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	/* In one row, or two beside the designs. */
	.colours {
		flex: 1 1 128px;
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 44px));
	}
	@media (width >= 900px) {
		.colours {
			grid-template-columns: repeat(auto-fit, 44px);
		}
	}
	.dot {
		display: grid;
		place-items: center;
		inline-size: 32px;
		block-size: 32px;
		margin: 4px;
		border-radius: 50%;
		color: transparent;
		/* A dark colour needs an edge on a dark card. */
		box-shadow: 0 0 0 1px var(--line-strong);
	}
	.colour input:checked + .dot {
		color: #ffffff;
		box-shadow:
			0 0 0 2px var(--surface),
			0 0 0 4px var(--accent);
	}
	.design input:focus-visible + .face,
	.colour input:focus-visible + .dot {
		outline: 2px solid var(--focus);
		outline-offset: 4px;
	}
	.settings {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-2) var(--s-3);
		align-items: end;
	}
	.settings .check {
		grid-column: 1 / -1;
	}
	@media (width >= 1100px) {
		.settings {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) fit-content(45%);
		}
		.settings .check {
			grid-column: auto;
		}
	}
	.hint:empty {
		display: none;
	}
	@media (pointer: coarse) {
		.dot {
			inline-size: 36px;
			block-size: 36px;
			margin: 4px auto;
		}
	}
	@media (forced-colors: active) {
		.dot {
			forced-color-adjust: none;
		}
		input:checked + .face {
			outline: 2px solid Highlight;
		}
	}
</style>
