<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel } from '@tiffin/core';
	import { cancelPage } from '@tiffin/tools/security/leaks/advice';
	import { masked, type Place, type Secret } from '@tiffin/tools/security/leaks/collect';
	import { writeReport, type ReportKind } from '@tiffin/tools/security/leaks/report';
	import type { Result } from '@tiffin/tools/security/leaks/run';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { keepFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';

	let {
		result,
		hidden,
		onclear
	}: {
		result: Result;
		/** The browser may have left out hidden files. */
		hidden: boolean;
		onclear: () => void;
	} = $props();

	const downloads = studioDownloads();
	const WEIGHTS = {
		3: { text: uiLabel('High risk'), tone: 'danger' },
		2: { text: uiLabel('Medium risk'), tone: 'warning' },
		1: { text: uiLabel('Low risk'), tone: 'neutral' }
	} as const;
	const REPORTS: Record<ReportKind, string> = {
		csv: 'text/csv',
		json: 'application/json',
		sarif: 'application/sarif+json'
	};
	const PAGE = 50;
	const PLACES = 3;

	let filter = $state('');
	let weight = $state(0);
	let pages = $state(1);
	/** Secrets that somebody wants to see, and lists of places that are open. */
	let shown = $state.raw(new Set<Secret>());
	let opened = $state.raw(new Set<Secret>());
	let list = $state<HTMLElement>();

	const { secrets } = $derived(result);
	const found = $derived.by(() => {
		const words = filter.trim().toLowerCase();
		return secrets.filter(
			(s) =>
				(!weight || s.weight === weight) &&
				(!words ||
					`${tr(s.title)} ${s.rule}`.toLowerCase().includes(words) ||
					s.places.some((p) => `${p.path} ${p.name ?? ''}`.toLowerCase().includes(words)))
		);
	});
	const some = $derived(found.slice(0, pages * PAGE));
	const numbers = $derived(
		[
			result.files > 1 &&
				tr('Files checked: {count}', { count: result.files.toLocaleString('en') }),
			result.versions &&
				tr('Old versions checked: {count}', { count: result.versions.toLocaleString('en') }),
			result.skipped &&
				tr('Left out, such as packages and pictures: {count}', {
					count: result.skipped.toLocaleString('en')
				}),
			result.unread &&
				tr('Couldn’t be read: {count}', { count: result.unread.toLocaleString('en') })
		].filter(Boolean)
	);
	const toggle = (set: Set<Secret>, secret: Secret) =>
		new Set(set.has(secret) ? [...set].filter((s) => s !== secret) : [...set, secret]);
	const day = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
	const place = (p: Place) =>
		p.path ? `${p.path}${p.line ? `:${p.line}` : ''}` : tr('Line {line}', { line: p.line });
	const save = (kind: ReportKind) =>
		downloads.save(
			makeFile(
				`secrets.${kind}`,
				REPORTS[kind],
				writeReport(secrets, kind, (text) => plain(tr(text)))
			)
		);
	async function more() {
		const from = some.length;
		pages++;
		await keepFocus(() => list?.querySelectorAll<HTMLElement>('.secret')[from]);
	}
</script>

<div class="stack">
	<section class="card panel" aria-labelledby="result-h">
		<div class="row between">
			<h2 id="result-h">
				{secrets.length
					? tr('Secrets found: {count}', { count: secrets.length.toLocaleString('en') })
					: tr('No known secrets found')}
			</h2>
			<Button size="sm" icon="refresh-cw" onclick={onclear}>{tr('Start over')}</Button>
		</div>
		{#if numbers.length}<p class="hint">{numbers.join(' · ')}</p>{/if}
		{#if result.stopped}
			<p class="caution">
				<Icon name="triangle-exclamation-point" size={18} />
				<span>{tr('You stopped early, so there can be more.')}</span>
			</p>
		{/if}
		{#if result.historyUnread || result.historyElsewhere}
			<p class="caution">
				<Icon name="triangle-exclamation-point" size={18} />
				<span>
					{result.historyUnread
						? tr('The Git history couldn’t be read completely, so old versions can have more.')
						: tr(
								'The Git history of this project is in another folder, so old versions weren’t checked. Choose the main folder of the project for that.'
							)}
				</span>
			</p>
		{/if}
		{#if hidden}
			<p class="caution">
				<Icon name="triangle-exclamation-point" size={18} />
				<span>
					{tr(
						'No hidden files such as .env and .git were among them. Safari leaves them out. Make a ZIP of the folder and choose that to have them checked, too.'
					)}
				</span>
			</p>
		{/if}
		{#if secrets.length}
			<h3>{tr('Next steps')}</h3>
			<ol class="steps">
				<li>
					{tr(
						'Cancel each key where it was made, then make a new one. Whoever has the old one can use it until then.'
					)}
				</li>
				<li>
					{tr(
						'Keep the new one outside the code, for example in an environment variable or a password manager.'
					)}
				</li>
				<li>
					{tr(
						'Deleting the line isn’t enough. Git keeps all old versions, and so does everybody who has a copy.'
					)}
				</li>
			</ol>
			<div class="row">
				<span class="label">{tr('Save report')}</span>
				{#each Object.keys(REPORTS) as ReportKind[] as kind (kind)}
					<Button
						size="sm"
						icon="download"
						aria-label={tr('Download {name}', { name: kind.toUpperCase() })}
						onclick={() => save(kind)}
					>
						{kind.toUpperCase()}
					</Button>
				{/each}
				<span class="hint">{tr('The secrets are masked in it.')}</span>
			</div>
		{:else}
			<p>
				{tr(
					'That doesn’t prove that there are none. An ordinary word as a password, for example, can’t be told from other text.'
				)}
			</p>
		{/if}
	</section>

	{#if secrets.length}
		<section class="card panel" aria-labelledby="list-h" bind:this={list}>
			<h2 id="list-h">{tr('What was found')}</h2>
			{#if secrets.length > 8}
				<div class="filters">
					<label>
						{tr('File or service')}
						<input
							class="input"
							type="search"
							autocomplete="off"
							spellcheck="false"
							bind:value={() => filter, (v) => ((filter = v), (pages = 1))}
						/>
					</label>
					<label>
						{tr('Severity')}
						<select class="input" bind:value={() => weight, (v) => ((weight = v), (pages = 1))}>
							<option value={0}>{tr('All')}</option>
							{#each [3, 2, 1] as const as w (w)}
								<option value={w}>{tr(WEIGHTS[w].text)}</option>
							{/each}
						</select>
					</label>
				</div>
				<p class="hint" role="status">
					{tr('{count} of {total}', { count: found.length, total: secrets.length })}
				</p>
			{/if}
			<ul class="secrets">
				{#each some as secret (secret)}
					{@const open = shown.has(secret)}
					{@const all = opened.has(secret)}
					{@const page = cancelPage(secret.title)}
					<li class="secret" tabindex="-1">
						<div class="head">
							<strong>{tr(secret.title)}</strong>
							<Chip tone={WEIGHTS[secret.weight].tone}>{tr(WEIGHTS[secret.weight].text)}</Chip>
							{#if secret.places.every((p) => p.old)}
								<Chip>{tr('Only in old versions')}</Chip>
							{/if}
							<code class="rule" dir="ltr">{secret.rule}</code>
						</div>
						{#if secret.note}<p class="hint">{tr(secret.note)}</p>{/if}
						<ul class="places">
							{#each secret.places.slice(0, all ? undefined : PLACES) as p, i (i)}
								<li>
									<p class="path">
										<code dir="ltr">{place(p)}</code>
										{#if p.commit}
											<span class="hint">
												{p.old
													? tr('commit {id}, {date}', {
															id: p.commit.id,
															date: day(p.commit.time)
														})
													: tr('in Git since {date}', { date: day(p.commit.time) })}
											</span>
										{/if}
									</p>
									{#if secret.value}
										<p class="code">
											<code dir="ltr">
												{p.before}<mark>{open ? secret.value : masked(secret)}</mark>{p.after}
											</code>
										</p>
									{/if}
								</li>
							{/each}
						</ul>
						<div class="row">
							{#if secret.value}
								<Button
									size="sm"
									icon={open ? 'eye-off' : 'eye'}
									onclick={() => (shown = toggle(shown, secret))}
								>
									{open ? tr('Hide') : tr('Show')}
								</Button>
							{/if}
							{#if secret.count > PLACES}
								<Button
									size="sm"
									variant="ghost"
									aria-expanded={all}
									onclick={() => (opened = toggle(opened, secret))}
								>
									{all
										? tr('Show fewer places')
										: tr('All places: {count}', { count: secret.count })}
								</Button>
							{/if}
							{#if page}
								<a href={page} target="_blank" rel="noopener noreferrer">
									{tr('Cancel it at {service}', { service: tr(secret.title) })}
								</a>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if found.length > some.length}
				<div>
					<Button onclick={more}>
						{tr('Show more: {count}', { count: found.length - some.length })}
					</Button>
				</div>
			{/if}
			{#if result.full}
				<p class="hint">
					{tr('There are more than {count}. Only these are listed.', {
						count: secrets.length.toLocaleString('en')
					})}
				</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.stack {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	h3 {
		font-size: var(--fs-16);
	}
	.steps {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding-inline-start: 1.4em;
	}
	.label {
		font-weight: 550;
	}
	.caution {
		display: flex;
		gap: var(--s-2);
	}
	.caution :global(svg) {
		flex: none;
		color: var(--warning);
		translate: 0 3px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
	}
	.filters label:first-child {
		flex: 1 1 240px;
	}
	.filters label:last-child {
		flex: 0 1 160px;
	}
	.secrets,
	.places {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.secrets {
		gap: 0;
	}
	.secret {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		padding-block: var(--s-4);
		border-top: 1px solid var(--line);
		outline: none;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
	}
	.rule {
		margin-inline-start: auto;
		font-size: var(--fs-12);
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.secret a {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.path {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--s-2);
		overflow-wrap: anywhere;
	}
	.path code {
		min-width: 0;
		font-weight: 550;
	}
	.code {
		font-size: var(--fs-14);
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	mark {
		white-space: pre-wrap;
		padding-inline: 2px;
		border-radius: 3px;
		background: var(--primary-soft);
		color: var(--text);
	}
</style>
