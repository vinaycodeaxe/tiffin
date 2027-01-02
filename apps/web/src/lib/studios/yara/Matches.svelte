<script lang="ts">
	import { formatBytes } from '@tiffin/core';
	import { PLACES_MOST, showBytes, type Checked, type Matched } from '@tiffin/tools/lib/yara';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files }: { files: Checked[] } = $props();
	const FILES = 20;
	const MATCHES = 50;
	const PLACES = 8;
	const NAMES = 200;
	let most = $state(FILES);
	/** What is shown in full: files by their number, and matches by that and their own. */
	let open = $state<Record<string, boolean>>({});
	const told = $derived(files.filter(({ matches, failed }) => matches.length || failed));
	const others = $derived(files.filter(({ matches, failed }) => !matches.length && !failed));
	const places = ({ patterns }: Matched) =>
		patterns.flatMap(({ id, places }) => places.map((place) => ({ id, ...place })));
</script>

<ul class="files">
	{#each told.slice(0, most) as { path, size, matches, failed }, i (i)}
		<li>
			<h3>
				<bdi>{path}</bdi> <bdi class="muted">{formatBytes(size)}</bdi>
			</h3>
			{#if failed}
				<p class="failed"><Icon name="triangle-exclamation-point" size={16} /> {tr(failed)}</p>
			{/if}
			{#each matches.slice(0, open[i] ? undefined : MATCHES) as match, j (j)}
				{@const all = places(match)}
				{@const key = `${i} ${j}`}
				<div class="match">
					<p>
						<code class="rule">{match.rule}</code>
						{#each match.tags as tag (tag)}<span class="tag">{tag}</span>{/each}
					</p>
					{#if match.meta.length}
						<dl>
							{#each match.meta as [name, value], k (k)}
								<div>
									<dt><bdi>{name}</bdi></dt>
									<dd><bdi>{value}</bdi></dd>
								</div>
							{/each}
						</dl>
					{/if}
					{#if all.length}
						<ul class="places" dir="ltr">
							{#each all.slice(0, open[key] ? undefined : PLACES) as { id, at, length, bytes }, k (k)}
								{@const { hex, text } = showBytes(bytes)}
								{@const more = length > bytes.length ? '…' : ''}
								<li>
									<code class="id">{id}</code>
									<code class="at">0x{at.toString(16).toUpperCase()}</code>
									<code class="hex">{hex}{more}</code>
									<code class="letters">{text}{more}</code>
								</li>
							{/each}
						</ul>
						{#if all.length > PLACES && !open[key]}
							<Button size="sm" onclick={() => (open[key] = true)}>
								{tr('Show all {count}', { count: all.length })}
							</Button>
						{:else if match.patterns.some(({ more }) => more)}
							<p class="muted">
								{tr('Only the first {count} places of each pattern are listed.', {
									count: PLACES_MOST
								})}
							</p>
						{/if}
					{/if}
				</div>
			{/each}
			{#if matches.length > MATCHES && !open[i]}
				<Button size="sm" onclick={() => (open[i] = true)}>
					{tr('Show all {count}', { count: matches.length })}
				</Button>
			{/if}
		</li>
	{/each}
</ul>
{#if told.length > most}
	<Button onclick={() => (most += FILES)}>
		{tr('Show more ({count} left)', { count: told.length - most })}
	</Button>
{/if}
{#if others.length}
	<details>
		<summary>{tr('Without a match')} <span class="muted">{others.length}</span></summary>
		<ul class="others">
			{#each others.slice(0, NAMES) as { path }, i (i)}<li><bdi>{path}</bdi></li>{/each}
		</ul>
		{#if others.length > NAMES}<p class="muted">… {others.length - NAMES}</p>{/if}
	</details>
{/if}

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.files {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
	.files > li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding: var(--s-4);
		border: 1px solid var(--line);
		border-radius: var(--r-btn);
		overflow-wrap: anywhere;
	}
	h3 {
		font-size: var(--fs-16);
	}
	h3 .muted {
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.failed {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		color: var(--warning);
	}
	.match {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		justify-items: start;
		gap: var(--s-2);
		padding-inline-start: var(--s-3);
		border-inline-start: 3px solid var(--accent);
	}
	.rule {
		margin-inline-end: var(--s-2);
		font-size: var(--fs-16);
		font-weight: 600;
	}
	.tag {
		display: inline-block;
		margin-inline-end: 6px;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-12);
	}
	dl {
		margin: 0;
		font-size: var(--fs-14);
	}
	dl div {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--s-2);
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
	}
	.places {
		width: 100%;
		font-size: var(--fs-14);
	}
	.places li {
		display: flex;
		flex-wrap: wrap;
		gap: 2px var(--s-3);
		padding-block: 6px;
		border-top: 1px solid var(--line);
	}
	@media (min-width: 700px) {
		.places {
			display: grid;
			grid-template-columns: repeat(3, auto) minmax(0, 1fr);
			column-gap: var(--s-5);
		}
		.places li {
			display: grid;
			grid-column: 1 / -1;
			grid-template-columns: subgrid;
			column-gap: var(--s-5);
		}
	}
	.id {
		color: var(--cat-dev);
	}
	.letters {
		color: var(--muted);
		white-space: pre-wrap;
	}
	summary {
		padding-block: var(--s-2);
		cursor: pointer;
	}
	.others {
		display: grid;
		gap: var(--s-1);
		padding-inline-start: var(--s-4);
		overflow-wrap: anywhere;
		font-size: var(--fs-14);
	}
	p {
		margin: 0;
	}
</style>
