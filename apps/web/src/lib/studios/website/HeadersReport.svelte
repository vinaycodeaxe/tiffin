<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { untrack } from 'svelte';
	import { uiLabel } from '@tiffin/core';
	import {
		checkAnswer,
		nextSteps,
		stepTitle,
		type Check,
		type Report,
		type State
	} from '@tiffin/tools/security/headers/check';
	import type { PolicyNote } from '@tiffin/tools/security/headers/csp';
	import {
		mainAnswer,
		isPage,
		isRedirect,
		type Reading
	} from '@tiffin/tools/security/headers/read';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';
	import HeadersConfig from './HeadersConfig.svelte';

	let {
		reading,
		address,
		onchange,
		onclear
	}: {
		/** Null when somebody only wants the settings. */
		reading: Reading | null;
		address?: string;
		onchange: () => void;
		onclear: () => void;
	} = $props();

	const downloads = studioDownloads();
	let chosen = $state(untrack(() => (reading ? mainAnswer(reading.answers) : 0)));
	let result = $state.raw<Report | null>(null);

	const answer = $derived(reading?.answers[chosen]);
	$effect(() => {
		if (!reading || !answer) return;
		let stale = false;
		void checkAnswer(answer, reading.answers, reading.kind === 'policy').then((next) => {
			if (!stale) result = next;
		});
		return () => (stale = true);
	});

	const STATES: Record<State, { text: string; tone: 'warning' | 'neutral' | 'local' }> = {
		missing: { text: uiLabel('Not sent'), tone: 'warning' },
		weak: { text: uiLabel('Too weak'), tone: 'warning' },
		shown: { text: uiLabel('Visible to all'), tone: 'neutral' },
		old: { text: uiLabel('No longer used'), tone: 'neutral' },
		good: { text: uiLabel('Set well'), tone: 'local' },
		info: { text: uiLabel('Worth knowing'), tone: 'neutral' }
	};
	const checks = $derived(result?.checks ?? []);
	const steps = $derived(nextSteps(checks));
	const groups = $derived(
		[3, 2, 1]
			.map((weight) => ({ weight, list: steps.filter((c) => c.weight === weight) }))
			.filter(({ list }) => list.length)
			.map(({ weight, list }, i) => ({
				title:
					weight === 1
						? uiLabel('When there’s time')
						: i
							? uiLabel('Then this')
							: uiLabel('Do this first'),
				list
			}))
	);
	const rest = $derived([
		{
			title: uiLabel('Already set well: {count}'),
			list: checks.filter((c) => !c.weight && c.state === 'good')
		},
		{
			title: uiLabel('Worth knowing: {count}'),
			list: checks.filter((c) => !c.weight && c.state !== 'good')
		}
	]);
	const host = $derived.by(() => {
		try {
			return new URL(answer?.url ?? address ?? '').hostname;
		} catch {
			return '';
		}
	});
	/** Says why, as long as the rest is closed. */
	const reason = (c: Check) => c.notes[0] ?? c.why;
	const line = (c: Check, value: string) => (c.cookie ? `Set-Cookie: ${value}` : value);
	const notesFor = (name: string) =>
		(result?.policyNotes ?? []).filter((n: PolicyNote) => n.directive === name);
	/** Notes about lines that the policy doesn't have. */
	const absent = $derived(
		(result?.policyNotes ?? []).filter(
			(n) => !result!.policies.some((p) => p.directives.some((d) => d.name === n.directive))
		)
	);

	function asText(): string {
		const part = (c: Check) =>
			[
				`${c.weight ? tr(stepTitle(c)) : c.name} (${tr(STATES[c.state].text)})`,
				...[c.why, ...c.notes].map((t) => `  ${tr(t)}`),
				...c.values.map((v) => `  > ${line(c, v)}`),
				...(c.better ? [`  + ${c.better}`] : [])
			].join('\n');
		return [
			[
				answer?.url,
				answer?.status && `HTTP ${answer.status}`,
				new Date().toISOString().slice(0, 10)
			]
				.filter(Boolean)
				.join(' · '),
			...groups.flatMap(({ title, list }) => [`== ${tr(title)} ==`, ...list.map(part)]),
			...(result?.policyNotes.length
				? [
						'== Content-Security-Policy ==',
						result.policyNotes
							.map((n) => `${[n.directive, n.value].filter(Boolean).join(' ')}: ${tr(n.text)}`)
							.join('\n')
					]
				: []),
			...rest.flatMap(({ title, list }) =>
				list.length ? [`== ${tr(title, { count: list.length })} ==`, ...list.map(part)] : []
			),
			tr('This is about one answer. Good headers don’t prove that a site is safe.')
		].join('\n\n');
	}
</script>

{#snippet code(text: string, label: string)}
	<div class="line tile">
		<code dir="ltr">{text}</code>
		<CopyButton {text} ariaLabel={tr('Copy {label}', { label })} />
	</div>
{/snippet}

{#snippet body(c: Check)}
	<p>{tr(c.why)}</p>
	{#each c.notes as note, i (i)}<p class="note">{tr(note)}</p>{/each}
	{#if c.values.length && c.id !== 'csp'}
		<h4>{tr('What the server sent')}</h4>
		{#each c.values as value, i (i)}<p class="now">
				<code dir="ltr">{line(c, value)}</code>
			</p>{/each}
	{/if}
	{#if c.better}
		<h4>{tr('Send this')}</h4>
		{@render code(c.better, c.name)}
	{/if}
	{#if c.care}
		<p class="care"><Icon name="info" size={16} /> <span>{tr(c.care)}</span></p>
	{/if}
	{#if c.fix}
		<h4><bdi>{c.fix.where}</bdi></h4>
		{@render code(c.fix.code, c.fix.where)}
	{/if}
	{#if c.id === 'csp' && result?.policies.length}
		<p><a href="#policy">{tr('See what’s wrong, line by line')}</a></p>
	{/if}
{/snippet}

{#snippet item(c: Check, open = false)}
	<li>
		<details {open}>
			<summary>
				<span class="toggle"><Icon name="chevron-down" size={18} /></span>
				<strong>{c.weight ? tr(stepTitle(c)) : c.name}</strong>
				<Chip tone={STATES[c.state].tone}>{tr(STATES[c.state].text)}</Chip>
				<span class="reason">{tr(reason(c))}</span>
			</summary>
			<div class="body">{@render body(c)}</div>
		</details>
	</li>
{/snippet}

<div class="stack">
	{#if reading && answer}
		<section class="card panel" aria-labelledby="todo-h">
			<div class="row between">
				<div class="from">
					<h2 id="todo-h">{tr('Next steps')}</h2>
					<p class="hint" dir="ltr">
						{[answer.status && `HTTP ${answer.status}`, answer.url].filter(Boolean).join(' · ')}
					</p>
				</div>
				<div class="row">
					<Button size="sm" icon="refresh-cw" onclick={onchange}>
						{tr('Paste another answer')}
					</Button>
					<Button size="sm" variant="ghost" icon="trash" onclick={onclear}>{tr('Clear')}</Button>
				</div>
			</div>
			{#if reading.answers.length > 1}
				<label>
					{tr('There are several answers. This is about:')}
					<select class="input" dir="ltr" bind:value={chosen}>
						{#each reading.answers as a, i (i)}
							<option value={i}>
								{i + 1}. {[a.status, a.url].filter(Boolean).join(' · ')}
							</option>
						{/each}
					</select>
				</label>
			{/if}
			{#if reading.kind !== 'policy' && !isPage(answer)}
				<p class="hint">
					{isRedirect(answer)
						? tr(
								'This answer only leads to another address. Most headers belong to the page there.'
							)
						: tr(
								'This isn’t a page but a file or data, so headers that protect pages aren’t needed.'
							)}
				</p>
			{/if}
			{#if result}
				{#each groups as { title, list } (title)}
					<h3>{tr(title)}</h3>
					<ol>
						{#each list as c (c.id)}{@render item(c, c === steps[0])}{/each}
					</ol>
				{:else}
					<p role="status">
						{tr(
							'Nothing is missing in this answer. Check other pages too, for example one behind the sign-in.'
						)}
					</p>
				{/each}
				{#each rest as { title, list } (title)}
					{#if list.length}
						<details class="rest">
							<summary>
								<span class="toggle"><Icon name="chevron-down" size={18} /></span>
								<strong>{tr(title, { count: list.length })}</strong>
							</summary>
							<ol>
								{#each list as c (c.id)}{@render item(c)}{/each}
							</ol>
						</details>
					{/if}
				{/each}
				<div class="row">
					<CopyButton text={() => plain(asText())} size="md" label={tr('Copy the report')} />
					<Button
						variant="ghost"
						icon="download"
						onclick={() =>
							downloads.save(
								makeFile(`headers-${host || 'report'}.txt`, 'text/plain', plain(asText()))
							)}
					>
						{tr('Download the report')}
					</Button>
				</div>
			{/if}
		</section>

		{#if result?.policies.length}
			<section class="card panel" id="policy" aria-labelledby="policy-h">
				<h2 id="policy-h">{tr('The policy, line by line')}</h2>
				{#each result.policies as policy, i (i)}
					{#if result.policies.length > 1 || !policy.enforced || policy.where === 'meta'}
						<h3>
							{policy.enforced
								? policy.where === 'meta'
									? tr('In the page itself')
									: tr('In a header')
								: tr('Only reports, blocks nothing')}
						</h3>
					{/if}
					<dl>
						{#each policy.directives as d (d.name)}
							<div>
								<dt>
									<code dir="ltr">{d.name}</code>
									{#if d.label}<span>{tr(d.label)}</span>{/if}
								</dt>
								<dd>
									{#if d.values.length}
										<p class="sources" dir="ltr">
											{#each d.values as value, j (j)}<code>{value}</code>{/each}
										</p>
									{/if}
									{#each notesFor(d.name) as note, j (j)}
										<p class="note" class:strong={note.weight > 1}>
											{#if note.weight > 1}
												<Icon name="triangle-exclamation-point" size={16} label={tr('Too weak')} />
											{:else}<Icon name="info" size={16} />{/if}
											<span>
												{#if note.value && typeof note.text === 'string'}
													<code dir="ltr">{note.value}</code>
												{/if}
												{tr(note.text)}
											</span>
										</p>
									{/each}
								</dd>
							</div>
						{/each}
					</dl>
				{/each}
				{#if absent.length}
					<h3>{tr('Lines to add')}</h3>
					<dl>
						{#each absent as note, i (i)}
							<div>
								<dt><code dir="ltr">{note.directive}</code></dt>
								<dd><p class="note"><span>{tr(note.text)}</span></p></dd>
							</div>
						{/each}
					</dl>
				{/if}
			</section>
		{/if}
	{:else}
		<div class="row">
			<Button size="sm" icon="chevron-left" onclick={onchange}>{tr('Check the headers')}</Button>
		</div>
	{/if}

	{#if !reading || (result && reading.kind !== 'policy')}
		<HeadersConfig report={result} loaded={reading?.loaded ?? []} {host} />
	{/if}
</div>

<style>
	.stack {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	.from {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	h3 {
		margin-top: var(--s-2);
		font-size: var(--fs-16);
	}
	h4 {
		font-size: var(--fs-14);
		color: var(--muted);
		font-weight: 550;
	}
	ol {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	summary {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		min-height: 48px;
		padding: var(--s-2) var(--s-3);
		cursor: pointer;
		overflow-wrap: anywhere;
	}
	summary strong {
		font-weight: 600;
	}
	.reason {
		grid-column: 2 / -1;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	details[open] > summary .reason {
		display: none;
	}
	@media (width < 480px) {
		summary > :global(.chip) {
			grid-column: 2;
			justify-self: start;
		}
	}
	.toggle {
		height: 18px;
		color: var(--muted);
	}
	details[open] > summary .toggle {
		rotate: 180deg;
	}
	.rest > summary {
		padding-inline: 0;
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		padding: 0 var(--s-3) var(--s-3);
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2) var(--s-3);
	}
	.line code {
		flex: 1 1 240px;
		min-width: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.now {
		overflow-wrap: anywhere;
	}
	.care,
	.note {
		display: flex;
		gap: var(--s-2);
	}
	.care {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.care :global(svg),
	.note :global(svg) {
		flex: none;
		translate: 0 3px;
	}
	dl {
		margin: 0;
	}
	dl > div {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-1) var(--s-4);
		padding: var(--s-3) 0;
		border-top: 1px solid var(--line);
	}
	dt {
		display: grid;
		align-content: start;
		gap: 2px;
	}
	dt code {
		justify-self: start;
		font-weight: 650;
	}
	dt span {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		margin: 0;
	}
	@media (width >= 720px) {
		dl > div {
			grid-template-columns: 15rem minmax(0, 1fr);
		}
	}
	.sources {
		display: flex;
		flex-wrap: wrap;
		justify-self: start;
		gap: var(--s-1) var(--s-3);
		overflow-wrap: anywhere;
	}
	dd .note {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd .note.strong {
		color: var(--text);
	}
	.note.strong :global(svg) {
		color: var(--warning);
	}
	.note code {
		margin-inline-end: 4px;
		overflow-wrap: anywhere;
	}
</style>
