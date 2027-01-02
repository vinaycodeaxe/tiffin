<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
	import { ShopBrowser, tint, type View } from '@tiffin/tools/security/lab/browser';
	import type { Level, Panel, Question } from '@tiffin/tools/security/lab/levels';
	import { HOST, plainSigns, type Part } from '@tiffin/tools/security/lab/page';
	import { loadError } from '#lib/offline.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { SqlClient } from '../sql-client';
	import Cookies from './Cookies.svelte';
	import Flagged from './Flagged.svelte';
	import PageSource from './PageSource.svelte';
	import ShopPage from './ShopPage.svelte';
	import Told from './Told.svelte';

	/**
	 * A browser that's only drawn here. Nobody's words become HTML or run, and nothing is sent anywhere. Only the database is
	 * real: SQLite in a worker, with the shop's few rows.
	 */
	interface Props {
		level: Level;
		/** Whether the shop has been repaired. */
		fixed: boolean;
		/** The flag is still to be found. */
		wanted: boolean;
		/** Types what the last hint says, when there's something to type. Pressing the button is left to the learner. */
		fill?: () => void;
		onflag: (flag: string) => void;
	}
	let { level, fixed, wanted, fill = $bindable(), onflag }: Props = $props();

	const browser = untrack(() => new ShopBrowser(level, fixed, ask));
	let view = $state.raw<View>();
	let address = $state('');
	let typed = $state<Record<string, string>>({});
	let cookies = $state<Record<string, string>>({});
	let mails = $state.raw(browser.shop.mails);
	let panel = $state<Panel>('page');
	let busy = $state(false);
	let error = $state<UiMessage>('');
	/** What the shop last asked its database, for when the page has no form any more. */
	let asked = $state.raw<Record<string, string>>({});
	let screen = $state<HTMLElement>();

	const form = $derived(view?.page.parts.find((part) => part.is === 'form'));
	const question = $derived(level.asks?.(form ? typed : asked, fixed));
	/** The flag can be seen right now. Notes in the page are only in its source. */
	const flagged = $derived.by(() => {
		if (!wanted || !view || panel === 'cookies') return false;
		const { parts, runs } = view.page;
		const shown = panel === 'source' ? parts : parts.filter((part) => part.is !== 'memo');
		return !!runs || JSON.stringify(shown).includes(level.flag);
	});
	const runs = $derived(view?.page.runs);
	/** What the shop's database says, in English like the rest of the shop. */
	const tooSlow = 'the question took too long';
	const session = 'visit=';
	const names: Record<Panel, string> = {
		page: uiLabel('Page'),
		source: uiLabel('Source code'),
		cookies: uiLabel('Cookies')
	};
	const panels = $derived(level.panels.map((value) => ({ value, label: names[value] })));

	/** One cell can hold millions of characters, and the page would stand still. */
	const short = <T,>(cell: T) =>
		typeof cell === 'string'
			? cell.slice(0, 300)
			: cell instanceof Uint8Array
				? cell.slice(0, 100)
				: cell;
	let client: SqlClient | undefined;
	let closed = false;
	onDestroy(() => {
		closed = true;
		client?.dispose();
	});

	/** Every question gets the shop's tables as they were, whatever the last one did to them. */
	async function serve() {
		if (closed) throw new DOMException('closed', 'AbortError');
		client ??= new SqlClient();
		for (const { table, headers, rows } of level.tables ?? [])
			await client.load(table, headers, rows);
		return client;
	}

	async function ask({ sql, values }: Question) {
		let ready: SqlClient;
		try {
			// An earlier question may still run, or have left something open. Then it starts anew.
			ready = await serve().catch(() => {
				client?.cancel();
				return serve();
			});
		} catch (cause) {
			client?.cancel();
			throw new ToolError(
				"The SQL engine couldn't start in this browser.",
				'Check your connection and try again — it downloads once, then works offline.',
				{ cause }
			);
		}
		let slow = false;
		const timer = setTimeout(() => {
			slow = true;
			ready.cancel();
		}, 3000);
		try {
			const { rows } = await ready.query(sql.join(''), 50, values);
			return rows.map((row) => row.map(short));
		} catch (e) {
			throw slow ? new Error(tooSlow) : e;
		} finally {
			clearTimeout(timer);
		}
	}

	let turn = 0;
	async function show(next: Promise<View>, focus = true) {
		const mine = ++turn;
		busy = true;
		error = '';
		try {
			const shown = await next;
			// By now the next level can have its own window, and the button that fills it.
			if (closed || mine !== turn) return;
			view = shown;
			({ address } = shown);
			const boxes = shown.page.parts.flatMap((part) => (part.is === 'form' ? part.boxes : []));
			typed = Object.fromEntries(boxes.map(({ name, value }) => [name, value ?? '']));
			cookies = { ...browser.shop.cookies };
			({ mails } = browser.shop);
			fill = level.fill(browser.shop) ? () => void fillIn() : undefined;
			panel = 'page';
			if (!focus) return;
			await tick();
			screen?.focus({ preventScroll: true });
			// A long form can leave the start of the next page above the screen.
			if (screen && screen.getBoundingClientRect().top < 60)
				screen.scrollIntoView({ block: 'start' });
		} catch (e) {
			if (mine === turn) error = loadError(e);
		} finally {
			if (mine === turn) busy = false;
		}
	}

	onMount(() => {
		fill = undefined;
		void show(browser.start(), false);
		// The database is there by the time that somebody has typed something.
		if (level.tables) void serve().catch(() => {});
	});

	function send(sent: Extract<Part, { is: 'form' }>) {
		asked = { ...typed };
		void show(browser.send(sent, typed));
	}

	async function fillIn() {
		const what = level.fill(browser.shop)!;
		if (what.boxes && !form) await show(browser.open(level.start), false);
		if (what.address) address = what.address;
		if (what.cookies) setCookies({ ...cookies, ...what.cookies });
		typed = { ...typed, ...what.boxes };
		panel = what.panel ?? 'page';
	}

	function setCookies(next: Record<string, string>) {
		cookies = next;
		browser.shop.cookies = { ...next };
	}
</script>

<div class="browser" role="group" aria-label={tr('Made-up browser')} aria-busy={busy}>
	<form
		class="bar"
		onsubmit={(e) => {
			e.preventDefault();
			void show(browser.open(address));
		}}
	>
		<button
			type="button"
			class="icon back"
			disabled={!view?.back}
			aria-label={tr('Go back')}
			title={tr('Go back')}
			onclick={() => show(browser.back())}
		>
			<Icon name="arrow-right" size={18} />
		</button>
		<button
			type="button"
			class="icon"
			aria-label={tr('Load again')}
			title={tr('Load again')}
			onclick={() => show(browser.reload())}
		>
			<Icon name="rotate-ccw" size={18} />
		</button>
		<span class="host" dir="ltr">{HOST}</span>
		<input
			class="input"
			dir="ltr"
			aria-label={tr('Web address')}
			autocomplete="off"
			autocapitalize="off"
			autocorrect="off"
			spellcheck="false"
			enterkeyhint="go"
			maxlength="2000"
			bind:value={() => address, (value: string) => (address = plainSigns(value))}
		/>
		<Button type="submit" size="sm">{tr('Open')}</Button>
	</form>
	<div class="panels">
		<Segmented options={panels} bind:value={panel} label={tr('Show')} />
	</div>
	<!-- The shop and its code are in English in every language. -->
	<div class="screen" bind:this={screen} tabindex="-1">
		{#if error}
			<p role="alert">{tr(error)}</p>
			<Button onclick={() => show(browser.reload())}>{tr('Try again')}</Button>
		{:else if view}
			{#if panel === 'cookies'}
				<Cookies bind:cookies={() => cookies, setCookies} />
			{:else}
				<div class="content" lang="en" dir="ltr">
					{#if panel === 'page'}
						<ShopPage
							page={view.page}
							bind:typed
							onopen={(to: string) => show(browser.open(to))}
							onsend={send}
							{onflag}
						/>
					{:else}
						<PageSource page={view.page} bind:typed {onflag} />
					{/if}
				</div>
			{/if}
		{/if}
	</div>
</div>

{#if question}
	<section class="tile below">
		<h3>{tr('What the shop asks its database')}</h3>
		<pre dir="ltr" lang="en">{#each tint(question) as { text, typed, kind }, i (i)}<span
					class={kind}
					class:typed>{text}</span
				>{/each}</pre>
		{#if question.values}
			<p class="hint">{tr('Sent beside the question:')}</p>
			<ol dir="ltr" lang="en">
				{#each question.values as value, i (i)}<li><code class="typed">{value}</code></li>{/each}
			</ol>
		{/if}
	</section>
{/if}

{#if level.mail}
	<section class="tile below">
		<h3><Icon name="mail" size={18} /> {tr('Your mailbox')}</h3>
		{#each mails as { words, link } (link)}
			<p lang="en" dir="ltr">
				{words}
				<button type="button" class="link" onclick={() => show(browser.open(link))}>{link}</button>
			</p>
		{:else}
			<p class="hint">{tr('No emails yet')}</p>
		{/each}
	</section>
{/if}

<div role="status">
	{#if view?.page.unfinished}
		<p class="tile below">
			<Told
				text={uiLabel(
					'This script has no end, so a browser wouldn’t run it. It needs {code} at the end.'
				)}
				code={{ code: '</script>' }}
			/>
		</p>
	{/if}
	{#if runs}
		<section class="tile below ran">
			<h3><Icon name="zap" size={18} /> {tr('What a real browser would have done')}</h3>
			<p>
				{runs.some(({ when }) => when === 'open')
					? tr('It would have run this code for everybody who opens the guest book:')
					: tr('It would have run this code for everybody who clicks or touches that place:')}
			</p>
			<pre dir="ltr" lang="en">{runs.map(({ code }) => code).join('\n')}</pre>
			<p>{tr('Such code could have read Meera’s cookie, and with it signed in as her:')}</p>
			<p dir="ltr" lang="en"><code>{session}</code><Flagged text={level.flag} {onflag} /></p>
		</section>
	{/if}
	{#if flagged}
		<p class="nudge"><Icon name="flag" size={18} /> {tr('There’s a flag. Press it to take it.')}</p>
	{/if}
</div>

{#if language.current !== 'en'}
	<p class="hint">{tr('The shop and its code are in English, as most code is.')}</p>
{/if}

<style>
	.browser {
		border: 1px solid var(--line-strong);
		border-radius: var(--r-tile);
		background: var(--surface);
		overflow: hidden;
		container-type: inline-size;
	}
	.bar {
		display: grid;
		grid-template: 'back again host host' auto 'path path path open' auto / auto auto 1fr auto;
		align-items: center;
		gap: var(--s-2);
		padding: var(--s-2);
		background: var(--tile);
		border-bottom: 1px solid var(--line);
	}
	@container (width > 560px) {
		.bar {
			grid-template: 'back again host path open' auto / auto auto auto 1fr auto;
		}
	}
	.host {
		grid-area: host;
		color: var(--muted);
		font: var(--fs-14) var(--font-mono);
	}
	.bar input {
		grid-area: path;
		min-height: 36px;
		padding-block: 6px;
		font: var(--fs-14) var(--font-mono);
	}
	.icon {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: var(--r-input);
		background: none;
		color: var(--text);
		cursor: pointer;
	}
	.icon:hover:not(:disabled) {
		background: var(--tile-hover);
	}
	.icon:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.back :global(svg) {
		rotate: 180deg;
	}
	.back:dir(rtl) :global(svg) {
		rotate: 0deg;
	}
	.panels {
		padding: var(--s-2) var(--s-2) 0;
	}
	.screen {
		display: grid;
		align-content: start;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
		min-height: 220px;
		padding: var(--s-4);
		outline: none;
		scroll-margin-top: calc(var(--header-h) + 8px);
	}
	.content {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
		text-align: start;
	}
	.below {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: minmax(0, 1fr);
	}
	.below h3 {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-16);
	}
	pre {
		margin: 0;
		font: var(--fs-14) / 1.7 var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		text-align: start;
	}
	ol {
		margin: 0;
		padding-inline-start: 2.2em;
	}
	/* How the database reads it: a text, or a note that it skips. */
	.text {
		color: var(--local);
	}
	.note {
		color: var(--muted);
		text-decoration: line-through;
	}
	.typed {
		padding: 2px 0;
		background: var(--primary-soft);
		box-shadow: inset 0 -2px 0 var(--accent);
		font-weight: 650;
	}
	.link {
		min-height: 32px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--accent);
		font: inherit;
		text-align: start;
		text-decoration: underline;
		text-underline-offset: 3px;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	[role='status'] {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	[role='status']:empty {
		display: none;
	}
	.nudge {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-weight: 600;
		color: var(--accent);
	}
	@media (pointer: coarse) {
		.icon {
			width: 44px;
			height: 44px;
		}
		.bar input,
		.link {
			min-height: 44px;
		}
		.bar input {
			font-size: var(--fs-16);
		}
	}
</style>
