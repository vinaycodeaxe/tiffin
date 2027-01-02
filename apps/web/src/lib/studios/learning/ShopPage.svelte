<script lang="ts">
	import { readComment } from '@tiffin/tools/security/lab/comment';
	import { plainSigns, type Part, type ShopPage } from '@tiffin/tools/security/lab/page';
	import Icon from '#lib/ui/Icon.svelte';
	import Flagged from './Flagged.svelte';

	/** A page of the made-up shop. It's in English, like its code. */
	interface Props {
		page: ShopPage;
		/** What's in the boxes of its form. */
		typed: Record<string, string>;
		onopen: (address: string) => void;
		onsend: (form: Extract<Part, { is: 'form' }>) => void;
		onflag: (flag: string) => void;
	}
	let { page, typed = $bindable(), onopen, onsend, onflag }: Props = $props();
	const uid = $props.id();
	const quiet = { autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off' } as const;
</script>

{#each page.parts as part, at (at)}
	{#if part.is === 'heading'}
		<h3>{part.words}</h3>
	{:else if part.is === 'links'}
		<ul class="links">
			{#each part.links as { words, to } (to)}
				<li><button type="button" class="link" onclick={() => onopen(to)}>{words}</button></li>
			{/each}
		</ul>
	{:else if part.is === 'facts'}
		<dl>
			{#each part.facts as [name, value] (name)}
				<div>
					<dt>{name}</dt>
					<dd><Flagged text={value} {onflag} /></dd>
				</div>
			{/each}
		</dl>
	{:else if part.is === 'table'}
		<div class="wide">
			<table>
				<thead>
					<tr>
						{#each part.head as cell (cell)}<th scope="col">{cell}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each part.rows as row, i (i)}
						<tr>
							{#each row as cell, j (j)}<td><Flagged text={cell} {onflag} /></td>{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else if part.is === 'form'}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				onsend(part);
			}}
		>
			{#each part.boxes.filter(({ kind }) => kind !== 'hidden') as { name, beside, kind } (name)}
				{@const id = `${uid}-${name}`}
				<label for={id}>{beside}</label>
				{#if kind === 'long'}
					<textarea
						{id}
						class="input"
						rows="3"
						maxlength="1000"
						{...quiet}
						spellcheck="false"
						bind:value={
							() => typed[name] ?? '', (value: string) => (typed[name] = plainSigns(value))
						}></textarea>
				{:else}
					<!-- A password shows here: it's made up, and the question below shows it, too. -->
					<input
						{id}
						class="input"
						type="text"
						maxlength="300"
						{...quiet}
						spellcheck="false"
						bind:value={
							() => typed[name] ?? '', (value: string) => (typed[name] = plainSigns(value))
						}
					/>
				{/if}
			{/each}
			<button class="send">{part.button}</button>
		</form>
	{:else if part.is === 'file'}
		<div class="file"><Flagged text={part.words} {onflag} /></div>
	{:else if part.is === 'comment'}
		<div class="comment">
			<strong>{part.by}</strong>
			<p>
				{#if part.escaped}{part.written}{:else}{#each readComment(part.written).pieces as piece, i (i)}{#if piece.picture}<span
								class="picture"
							>
								<Icon name="image-off" size={14} />{piece.text}
							</span>{:else}<span
								class:bold={piece.bold}
								class:slanted={piece.slanted}
								class:lined={piece.lined}
							>
								{piece.text}
							</span>{/if}{/each}{/if}
			</p>
		</div>
	{:else if part.is !== 'memo'}
		<p class={part.is}>
			{#if part.is === 'bad'}<Icon name="triangle-exclamation-point" size={18} />{/if}
			<span><Flagged text={part.words} {onflag} /></span>
		</p>
	{/if}
{/each}

<style>
	h3 {
		font-size: var(--fs-24);
	}
	.quiet,
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.good,
	.bad {
		display: flex;
		align-items: flex-start;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.good span,
	.bad span {
		min-width: 0;
	}
	.bad :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--warning);
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-4);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.link {
		min-height: 36px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--accent);
		font: inherit;
		text-align: start;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	dl {
		display: grid;
		gap: var(--s-2);
		margin: 0;
	}
	dl > div {
		display: grid;
		grid-template-columns: minmax(70px, 110px) minmax(0, 1fr);
		gap: var(--s-2);
		align-items: baseline;
	}
	dd {
		margin: 0;
	}
	.wide {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
	}
	th,
	td {
		padding: var(--s-2);
		border-bottom: 1px solid var(--line);
		text-align: start;
		vertical-align: top;
		/* A column is at least as wide as its longest word. */
		overflow-wrap: break-word;
	}
	form {
		display: grid;
		gap: var(--s-1);
		max-width: 420px;
	}
	form .input {
		width: 100%;
		margin-bottom: var(--s-2);
	}
	.send {
		justify-self: start;
		min-height: 44px;
		padding: 0 20px;
		border: 0;
		border-radius: var(--r-input);
		background: var(--primary);
		color: var(--on-primary);
		font: 600 var(--fs-14) var(--font-ui);
		cursor: pointer;
	}
	.file {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font: var(--fs-14) var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.comment {
		padding-inline-start: var(--s-3);
		border-inline-start: 3px solid var(--line-strong);
	}
	.comment p {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.bold {
		font-weight: 700;
	}
	.slanted {
		font-style: italic;
	}
	.lined {
		text-decoration: underline;
	}
	.picture {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 6px;
		border: 1px dashed var(--line-strong);
	}
	@media (pointer: coarse) {
		.link {
			min-height: 44px;
		}
	}
</style>
