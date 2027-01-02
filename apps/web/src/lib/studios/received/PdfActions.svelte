<script lang="ts">
	import { baseName, formatBytes, renderMessage, uiLabel, type TFile } from '@tiffin/core';
	import { portableName } from '@tiffin/tools/lib/names';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { defanged } from '@tiffin/tools/security/addresses';
	import {
		HALF,
		ITSELF,
		type Action,
		type Kind,
		type Link,
		type Place,
		type Report,
		type Sign,
		type When
	} from '@tiffin/tools/security/pdf/actions';
	import type { Said } from '@tiffin/tools/security/pdf/links';
	import { ABILITIES, type Ability } from '@tiffin/tools/security/pdf/scripts';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';

	/** What a PDF can do, by itself and with a click. */
	let {
		file,
		report,
		told,
		signs,
		answer,
		checking,
		unsure,
		sha256
	}: {
		file: TFile;
		report: Report;
		/** What each link says, in the order of the links. */
		told: Said[];
		/** Of the report and the links. */
		signs: Sign[];
		answer: string;
		/** The links aren't known yet, so nothing is called harmless. */
		checking: boolean;
		/** They couldn't be checked. */
		unsure: boolean;
		sha256: string;
	} = $props();

	const DOES: Record<Kind, string> = {
		script: uiLabel('Runs a script'),
		program: uiLabel('Starts a program, or opens a file with one'),
		web: uiLabel('Opens a web page'),
		send: uiLabel('Sends what’s filled in'),
		file: uiLabel('Opens another file'),
		inside: uiLabel('Opens a file that’s inside it'),
		fill: uiLabel('Fills in fields from a file'),
		load: uiLabel('Takes part of what it shows from another file')
	};
	const WHEN: Record<When, string> = {
		open: uiLabel('When it’s opened'),
		page: uiLabel('When a page is shown'),
		print: uiLabel('When it’s printed'),
		save: uiLabel('When it’s saved'),
		close: uiLabel('When it’s closed'),
		over: uiLabel('When the pointer is on a field'),
		type: uiLabel('When a field is filled in'),
		click: uiLabel('When somebody clicks'),
		mark: uiLabel('When somebody clicks a bookmark'),
		loose: uiLabel('Nothing in the file leads to it')
	};
	const FEW = 5;
	const MANY = 200;

	/** What a form does with its own fields, which is nothing to worry about. */
	const TAME: ReadonlySet<Ability> = new Set<Ability>(['fields', 'message', 'print', 'show']);
	const isTame = ({ when, script }: Action) =>
		!ITSELF.has(when) && !!script?.can.length && script.can.every((one) => TAME.has(one));
	/** The more it can do, the earlier it comes. Some scripts use nothing that this knows. */
	const reach = ({ script }: Action) =>
		!script ? 0 : script.can.every((one) => TAME.has(one)) ? (script.can.length ? 3 : 2) : 1;
	const byReach = (a: Action, b: Action) => reach(a) - reach(b);

	const downloads = studioDownloads();
	const itself = $derived(report.actions.filter(({ when }) => ITSELF.has(when)).sort(byReach));
	const asked = $derived(
		report.actions.filter((action) => !ITSELF.has(action.when) && !isTame(action)).sort(byReach)
	);
	const tame = $derived(report.actions.filter(isTame));
	type Row = Said & { link: Link };
	/** What's odd comes first. */
	const odd = ({ link, lie, remarks }: Row) =>
		lie || remarks.some(({ isTelling }) => isTelling) ? 2 : link.covers > HALF ? 1 : 0;
	const ordered: Row[] = $derived(
		report.links
			.map((link, i) => ({ link, ...told[i]! }))
			.sort((a, b) => odd(b) - odd(a) || b.remarks.length - a.remarks.length)
	);
	const anything = $derived(
		signs.length + report.actions.length + report.links.length + report.files.length > 0
	);

	const where = ({ page, name }: Place) =>
		[page === null ? '' : tr('Page {page}', { page }), name].filter(Boolean).join(' · ');
	function places(all: Place[], count: number): string {
		const own = [...new Set(all.map(where))].filter(Boolean);
		const rest = Math.max(count, own.length) - 3;
		return (
			own.slice(0, 3).join(', ') +
			(own.length > 3 ? ` ${tr('and {count} more', { count: rest })}` : '')
		);
	}
	const pagesOf = ({ places: all }: Link) =>
		places(
			all.map(({ page, name }) => (page === null ? { page, name } : { page, name: '' })),
			0
		);

	function save(kind: 'txt' | 'json') {
		const name = `${portableName(baseName(file.name))}-report.${kind}`;
		if (kind === 'json') {
			const json = {
				file: file.name,
				size: file.blob.size,
				sha256,
				signs: [...new Set(signs.map(({ id }) => id))],
				linksChecked: !unsure,
				actions: report.actions.map(({ text, script, ...own }) => ({
					...own,
					byItself: ITSELF.has(own.when),
					...(script
						? { can: script.can, addresses: script.addresses.map(defanged), code: text }
						: { target: defanged(text) })
				})),
				links: ordered.map(({ link: { address, places: all, count, covers }, ...own }) => ({
					address: defanged(address),
					says: own.words,
					namesAnotherSite: !!own.lie,
					remarks: own.remarks.map(({ title }) => renderMessage(title)),
					pages: [...new Set(all.flatMap(({ page }) => page ?? []))],
					count,
					coversPage: Math.round(covers * 100) / 100
				})),
				files: report.files,
				unreadableParts: report.unread,
				closedParts: report.sealed,
				incomplete: report.cut
			};
			downloads.save(makeFile(name, 'application/json', JSON.stringify(json, null, 2)));
			return;
		}
		const section = (title: string, lines: string[]) =>
			lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [];
		const line = ({ kind: own, when, text, script, places: all, count }: Action) =>
			[
				tr(DOES[own]),
				tr(WHEN[when]),
				places(all, count),
				script ? script.can.map((one) => tr(ABILITIES[one])).join('; ') : defanged(text)
			]
				.filter(Boolean)
				.join(' | ');
		const lines = [
			file.name,
			tr(answer),
			`SHA-256: ${sha256}`,
			...section(
				tr('Signs of a harmful file'),
				signs.length
					? signs.map(({ title, text }) => (title ? `${tr(title)}: ${tr(text)}` : tr(text)))
					: [tr('No warning signs found.')]
			),
			...section(tr('What it does by itself'), itself.map(line)),
			...section(tr('What it does when somebody clicks or types'), [...asked, ...tame].map(line)),
			...section(
				tr('Where its links go'),
				ordered.map(({ link, words, lie, remarks }) =>
					[
						defanged(link.address),
						words?.join(' / '),
						pagesOf(link),
						lie && tr('Its text names another address'),
						...remarks.map(({ title }) => tr(title))
					]
						.filter(Boolean)
						.join(' | ')
				)
			),
			...section(
				tr('Files inside it'),
				report.files.map(({ name: own, size }) =>
					[own || tr('No name'), size === null ? '' : formatBytes(size)].filter(Boolean).join(' | ')
				)
			),
			...report.actions.flatMap(({ text, script, when }) =>
				script ? ['', `===== ${tr(WHEN[when])} =====`, text] : []
			)
		];
		downloads.save(makeFile(name, 'text/plain', `${lines.join('\n')}\n`));
	}
</script>

{#snippet code(title: string, text: string)}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<pre class="scroll mono" dir="ltr" role="region" aria-label={title} tabindex="0">{text}</pre>
{/snippet}

{#snippet rows(actions: Action[])}
	{#each actions as { kind, when, text, script, places: all, count }, i (i)}
		<div class="block">
			<h3>{tr(DOES[kind])}</h3>
			<p class="hint">
				{[tr(WHEN[when]), places(all, count)].filter(Boolean).join(' · ')}
			</p>
			{#if script}
				{#if script.can.length}
					<p class="hint">
						{tr('It can:')}
						{script.can.map((one) => tr(ABILITIES[one])).join(' · ')}
					</p>
				{/if}
				{#each script.addresses as address (address)}
					<bdi class="mono" dir="ltr">{defanged(address)}</bdi>
				{/each}
				<details>
					<summary>{tr('Show the code')}</summary>
					{@render code(tr('Code'), text)}
					{#if script.plain}
						<p class="hint">{tr('The same code, with its encoded parts as letters:')}</p>
						{@render code(tr('Code'), script.plain)}
					{/if}
					<div class="actions"><CopyButton {text} /></div>
				</details>
			{:else if text}
				<bdi class="mono" dir="ltr">{defanged(text)}</bdi>
			{/if}
		</div>
	{/each}
{/snippet}

{#snippet limit(count: number)}
	{#if count > MANY}
		<p class="hint">{tr('There are more than this list can show.')}</p>
	{/if}
{/snippet}

{#snippet list(actions: Action[])}
	{@render rows(actions.slice(0, FEW))}
	{#if actions.length > FEW}
		<details class="block">
			<summary>{tr('and {count} more', { count: actions.length - FEW })}</summary>
			{@render rows(actions.slice(FEW, MANY))}
			{@render limit(actions.length)}
		</details>
	{/if}
{/snippet}

{#snippet links(shown: Row[])}
	<ul class="links">
		{#each shown as { link, words, lie, name, remarks } (link.address)}
			<li>
				{#if words?.length}<strong><bdi>{words.join(' / ')}</bdi></strong>{/if}
				<span>
					<bdi class="mono" dir="ltr">{defanged(link.address)}</bdi>
					{#if name}<bdi class="hint">({name})</bdi>{/if}
				</span>
				<span class="hint">
					{pagesOf(link)}{words && !words.length
						? ` · ${tr('Without text, for example on a picture')}`
						: ''}
				</span>
				{#if lie || link.covers > HALF || remarks.length}
					<span class="chips">
						{#if lie}<Chip tone="warning">{tr('Its text names another address')}</Chip>{/if}
						{#if link.covers > HALF}<Chip tone="warning">{tr('Covers most of a page')}</Chip>{/if}
						{#each remarks.slice(0, 5) as { title, isTelling }, i (i)}
							<Chip tone={isTelling ? 'warning' : 'neutral'}>{tr(title)}</Chip>
						{/each}
					</span>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<section class="card pane" aria-labelledby="pdf-signs">
	<h2 id="pdf-signs">
		{tr('Signs of a harmful file')}
		{#if signs.length}<span class="count">{signs.length}</span>{/if}
	</h2>
	{#if signs.length}
		<ul class="signs">
			{#each signs as { title, text }, i (i)}
				<li>
					<Icon name="triangle-exclamation-point" size={18} />
					<span>
						{#if title}<strong>{tr(title)}</strong>{/if}
						{tr(text)}
					</span>
				</li>
			{/each}
		</ul>
	{:else if checking}
		<p>{tr('Checking the file…')}</p>
	{:else if !unsure}
		<p>
			<strong>{tr('No warning signs found.')}</strong>
			{report.links.length
				? tr(
						'That doesn’t prove it’s safe. Most harmful PDFs only have a link, so look where it goes.'
					)
				: anything
					? tr('That doesn’t prove it’s safe.')
					: tr('It has no scripts, no links and no files in it. That doesn’t prove it’s safe.')}
		</p>
	{/if}
	{#if unsure}
		<p class="hint">{tr('The links couldn’t be checked. Look at each one below.')}</p>
	{/if}
	{#if report.unread}
		<p class="hint">
			{tr('Damaged parts that can’t be read: {count}', {
				count: report.unread
			})}
		</p>
	{/if}
	{#if report.sealed}
		<p class="hint">
			{tr('Some parts can’t be opened here. There could be scripts, links or files in them.')}
		</p>
	{/if}
	{#if report.cut}
		<p class="hint">{tr('There are more than this list can show.')}</p>
	{/if}

	{#if signs.length}
		<h3>{tr('What to do now')}</h3>
		<ul class="todo">
			<li>
				{tr(
					'Click nothing in it before you know where it leads. Open the website of your bank or shop yourself instead.'
				)}
			</li>
			<li>
				{tr(
					'Ask the sender by phone. A mail can come from somebody else, even if you know the name.'
				)}
			</li>
			<li>
				{tr(
					'If you’ve already typed a password on a page that it opened: change that password now.'
				)}
			</li>
		</ul>
	{/if}
	{#if anything}
		<p class="hint">
			{tr(
				'To see what virus scanners say, search for its SHA-256 on virustotal.com. That sends the number, and not the file.'
			)}
		</p>
		{#if sha256}
			<div class="hash">
				<span class="mono" dir="ltr">{sha256}</span>
				<CopyButton text={sha256} label={tr('Copy {label}', { label: 'SHA-256' })} />
			</div>
		{/if}
	{/if}
</section>

{#if anything}
	<section class="card pane" aria-labelledby="pdf-itself">
		<h2 id="pdf-itself">{tr('What it does by itself')}</h2>
		{#if itself.length}
			{@render list(itself)}
		{:else}
			<p>
				{tr('Nothing. No script runs, and nothing is opened or sent unless somebody clicks.')}
			</p>
		{/if}
	</section>
{/if}

{#if asked.length || tame.length}
	<section class="card pane" aria-labelledby="pdf-asked">
		<h2 id="pdf-asked">{tr('What it does when somebody clicks or types')}</h2>
		{@render list(asked)}
		{#if tame.length}
			<details class="block">
				<summary>
					{tr('Scripts that check or fill in fields, show messages or print')}
					<span class="muted">{tame.length}</span>
				</summary>
				{@render rows(tame.slice(0, MANY))}
				{@render limit(tame.length)}
			</details>
		{/if}
	</section>
{/if}

{#if report.links.length}
	<section class="card pane" aria-labelledby="pdf-links">
		<h2 id="pdf-links">
			{tr('Where its links go')}
			<span class="count">{report.links.length}</span>
		</h2>
		{@render links(ordered.slice(0, FEW))}
		{#if report.links.length > FEW}
			<details>
				<summary>{tr('and {count} more', { count: report.links.length - FEW })}</summary>
				{@render links(ordered.slice(FEW, MANY))}
				{@render limit(report.links.length)}
			</details>
		{/if}
	</section>
{/if}

{#if report.files.length}
	<section class="card pane" aria-labelledby="pdf-files">
		<h2 id="pdf-files">
			{tr('Files inside it')}
			<span class="count">{report.files.length}</span>
		</h2>
		<ul class="links">
			{#each report.files.slice(0, MANY) as { name, size, runs, page }, i (i)}
				<li>
					<strong><bdi>{name || tr('No name')}</bdi></strong>
					{#if size !== null}<bdi class="hint">{formatBytes(size)}</bdi>{/if}
					{#if page !== null}<span class="hint">{tr('Page {page}', { page })}</span>{/if}
					{#if runs}<Chip tone="warning">{tr('Can run something')}</Chip>{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

{#if anything}
	<section class="card pane" aria-labelledby="pdf-report">
		<h2 id="pdf-report">{tr('Save a report')}</h2>
		<div class="actions">
			<Button icon="download" disabled={!sha256 || checking} onclick={() => save('txt')}>
				{tr('Save as text')}
			</Button>
			<Button icon="download" disabled={!sha256 || checking} onclick={() => save('json')}>
				{tr('Save as JSON')}
			</Button>
		</div>
	</section>
{/if}

<style>
	.block,
	.links li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		justify-items: start;
		gap: var(--s-1);
	}
	.block {
		gap: var(--s-2);
	}
	.block + .block {
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.block > details,
	details.block {
		justify-self: stretch;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.count {
		padding: 0 var(--s-2);
		border-radius: 999px;
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.signs li {
		display: flex;
		gap: var(--s-2);
	}
	.signs :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--warning);
	}
	.todo {
		padding-inline-start: 1.2em;
		list-style: disc;
	}
	.links {
		gap: 0;
	}
	.links li {
		padding-block: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.links li:first-child {
		padding-top: 0;
		border-top: 0;
	}
	.links strong {
		font-size: var(--fs-14);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1);
	}
	bdi.mono {
		font-size: var(--fs-12);
		text-align: start;
	}
	.hash {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.hash span {
		flex: 1 1 16rem;
		font-size: var(--fs-12);
	}
	summary {
		padding-block: var(--s-3);
		font-size: var(--fs-14);
		cursor: pointer;
	}
	pre {
		max-height: 20rem;
		margin: 0 0 var(--s-2);
		padding: var(--s-3);
		font-size: var(--fs-12);
		line-height: 1.5;
		text-align: start;
		white-space: pre-wrap;
	}
</style>
