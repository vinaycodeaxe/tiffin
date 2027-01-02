<script lang="ts">
	import { clearLanguages, language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { formatBytes } from '@tiffin/core';
	import { R2_PACKS } from '../../../security.config.js';
	import { link, packsOrigin } from '#lib/paths.js';
	import { tab } from '#lib/run/tab.svelte.js';
	import { pageTitle, publicUrl, SITE } from '#lib/site.js';
	import { ledger } from '#lib/stores/ledger.svelte.js';
	import { removeCode, savedCodes } from '#lib/stores/checklists.js';
	import { removeDeck, savedDecks, type Deck } from '#lib/stores/decks.js';
	import { keptPractice, removePractice } from '#lib/stores/practice.js';
	import { forgetAside, removeDraft, savedDrafts } from '#lib/stores/form-drafts.js';
	import { clearToolSettings, prefs, toolSettingKeys } from '#lib/stores/prefs.svelte.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { stats } from '#lib/stores/stats.svelte.js';
	import { notesStore } from '#lib/storage/notes.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import { PACK_CACHE, SHARE_CACHE } from '#lib/cache-names.js';
	import { idb } from '#lib/storage/idb.js';
	import { eraseWork, workBytes } from '#lib/storage/work-files.js';
	import {
		clearInvoices,
		eraseInvoices,
		onInvoices,
		savedInvoices
	} from '#lib/storage/invoices.js';
	import CheckedByOthers from '#lib/ui/CheckedByOthers.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import ConfirmButton from '#lib/ui/ConfirmButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import StoredRow from '#lib/ui/StoredRow.svelte';

	let usage = $state<{ used: number; quota: number } | null>(null);
	let persisted = $state<boolean | null>(null);
	let packsBytes = $state(0);
	/** What tasks have stored, those of other open tabs too: copies for after a refresh, and results too large for memory. */
	let work = $state(0);
	/** 2FA accounts the user chose to remember (see the 2FA code generator), or null when they can't be read. */
	let otpAccounts = $state<number | null>(0);
	/** Drafts of the Invoice generator, and whether it keeps business details. */
	let invoices = $state.raw<{ drafts: number; details: boolean } | null>({
		drafts: 0,
		details: false
	});
	/** Notes in the Private notepad. */
	let notes = $state<number | null>(0);
	let savedRequirements = $state<number | null>(0);
	let savedSettings = $state<number | null>(0);
	/** Flashcards kept on request, or null when they can't be read. */
	let decks = $state.raw<Deck[] | null>([]);
	/** Drafts of a resume or a biodata, also kept on request. */
	let drafts = $state<number | null>(0);
	/** Levels of the practice lab, if somebody chose to keep their progress. */
	let practice = $state<number | null>(0);

	const crossRequests = $derived(ledger.crossOrigin.reduce((n, c) => n + c.requests, 0));
	/** Host name of Tiffin's own model host (PACKS_URL on another site), if this build uses one. */
	const packHost = packsOrigin ? new URL(packsOrigin).host : null;
	const clean = $derived(crossRequests === 0 && ledger.uploads === 0);
	/**
	 * What people wrote or set up here themselves has no other copy, so erasing it takes a second tap. So does
	 * anything that can't be counted.
	 */
	const lost = $derived.by(() => {
		const own: [string, number | null][] = [
			[tr('Tasks'), tab.tasks?.precious ? null : 0],
			[tr('Private notepad'), notes],
			[tr('Flashcard decks'), decks && decks.length],
			[tr('Resume and biodata drafts'), drafts],
			[tr('Web security practice lab'), practice],
			[tr('Invoice generator'), invoices && (invoices.drafts || (invoices.details ? null : 0))],
			[tr('Your recipes'), recipes.items.length],
			[tr('Application requirements'), savedRequirements],
			[tr('2FA accounts'), otpAccounts]
		];
		const list = own
			.filter(([, count]) => count !== 0)
			.map(([name, count]) => (count === null ? name : `${name} (${count})`));
		return new Intl.ListFormat(language.current, { type: 'conjunction' }).format(list);
	});

	let deckList = $state<HTMLUListElement>();
	let heading: HTMLHeadingElement;

	onMount(() => {
		void refresh();
		const stops = [
			notesStore.onChange(() => void countNotes()),
			onInvoices(() => void countInvoices())
		];
		return () => stops.forEach((stop) => stop());
	});

	// Files go 3 seconds after nobody needs them any more (work-files.ts), such as those of a task that somebody has just left.
	$effect(() => {
		void tab.tasks?.items;
		const timer = setTimeout(() => void countWork(), 4000);
		return () => clearTimeout(timer);
	});
	async function countWork() {
		work = await workBytes().catch(() => 0);
	}

	async function countNotes() {
		notes = await notesStore.count().catch(() => null);
	}

	async function countInvoices() {
		invoices = await savedInvoices().catch(() => null);
	}

	/** Counts again at the last moment. What can't be counted soon, as when another tab holds it, may be there. */
	async function anythingLost() {
		readSaved();
		const counted = await Promise.race([
			Promise.all([countNotes(), countInvoices()]).then(() => true),
			new Promise<boolean>((done) => setTimeout(done, 2000, false))
		]);
		if (!counted) notes = invoices = null;
		return !!lost;
	}

	/** Everything in localStorage, where null means that it can't be read. */
	function readSaved() {
		const read = <T,>(get: () => T): T | null => {
			try {
				return get();
			} catch {
				return null;
			}
		};
		savedSettings = read(() => toolSettingKeys().length);
		savedRequirements = read(() => savedCodes().length);
		decks = read(savedDecks);
		drafts = read(() => savedDrafts().length);
		practice = read(() => keptPractice()?.found.length ?? 0);
		const accounts = read(() => JSON.parse(localStorage.getItem('tiffin:totp') ?? '[]') as unknown);
		otpAccounts = Array.isArray(accounts) ? accounts.length : null;
	}

	async function refresh() {
		void countNotes();
		void countInvoices();
		readSaved();
		await countWork();
		const est = await navigator.storage?.estimate?.();
		if (est) usage = { used: est.usage ?? 0, quota: est.quota ?? 0 };
		persisted = (await navigator.storage?.persisted?.()) ?? null;
		if ('caches' in globalThis) {
			const c = await caches.open(PACK_CACHE);
			let n = 0;
			for (const r of await c.keys())
				n += Number((await c.match(r))?.headers.get('content-length') ?? 0);
			packsBytes = n;
		}
	}

	async function clear(
		what:
			| 'shelf'
			| 'work'
			| 'notes'
			| 'invoices'
			| 'recipes'
			| 'checklists'
			| 'settings'
			| 'decks'
			| 'drafts'
			| 'practice'
			| 'stats'
			| 'packs'
			| 'otp'
			| 'all',
		deck?: string
	) {
		try {
			if (what === 'all') await eraseAll();
			if (what === 'shelf') await shelf.clear();
			if (what === 'work') {
				tab.tasks?.clear(({ safe, holds }) => safe || holds.some((file) => file.blob.stored));
				shelf.remove(shelf.items.filter((item) => item.blob.stored).map((item) => item.id));
				await eraseWork();
			}
			if (what === 'notes') await notesStore.erase();
			if (what === 'invoices') await clearInvoices();
			if (what === 'recipes') recipes.clear();
			if (what === 'stats') stats.reset();
			if (what === 'packs') await deleteCaches(PACK_CACHE);
			if (what === 'settings') clearToolSettings();
			if (what === 'checklists') removeCode();
			if (what === 'decks') removeDeck(deck);
			if (what === 'drafts') removeDraft();
			if (what === 'practice') removePractice();
			if (what === 'otp') localStorage.removeItem('tiffin:totp');
		} catch {
			toasts.show({
				kind: 'error',
				title: 'Could not erase browser storage',
				body: 'Check your browser storage settings.'
			});
			await refresh();
			return;
		}
		toasts.show({
			kind: 'success',
			title: what === 'all' ? 'Everything erased from this browser' : 'Cleared'
		});
		await refresh();
	}

	/** The button is gone with its deck, so the next one gets the focus. */
	async function deleteDeck(id: string, at: number) {
		await clear('decks', id);
		await tick();
		const buttons = deckList?.querySelectorAll('button');
		(buttons?.[Math.min(at, buttons.length - 1)] ?? heading).focus();
	}

	/** One part failing doesn't stop the others, but then this fails too: something may be left. */
	async function eraseAll() {
		tab.tasks?.clear();
		shelf.hide();
		recipes.clear();
		stats.reset();
		prefs.reset();
		forgetAside();
		const parts = await Promise.allSettled([
			// The shelf's files are in the same database.
			eraseInvoices(() => idb.destroy()),
			eraseWork(),
			notesStore.erase(),
			deleteCaches(PACK_CACHE, SHARE_CACHE),
			clearLanguages(),
			new Promise<void>((done) => {
				for (const storage of [localStorage, sessionStorage])
					for (const k of Object.keys(storage)) if (k.startsWith('tiffin:')) storage.removeItem(k);
				done();
			})
		]);
		const failed = parts.find((part) => part.status === 'rejected');
		if (failed) throw failed.reason;
	}

	async function deleteCaches(...names: string[]) {
		if ('caches' in globalThis) for (const name of names) await caches.delete(name);
	}
</script>

<!-- Another tab saved or erased something. -->
<svelte:window
	onstorage={() => {
		readSaved();
		void countInvoices();
	}}
/>

<svelte:head>
	<title>{pageTitle(tr('Privacy center — proof that nothing is uploaded'))}</title>
	<meta
		name="description"
		content="See live evidence that Tiffin never uploads your files: a request ledger, the enforced security policy, and what is stored on your device, which you can erase at any time."
	/>
	<link rel="canonical" href={publicUrl('/privacy')} />
</svelte:head>

<div class="container page">
	<header class="head">
		<p class="eyebrow">{tr('Privacy center')}</p>
		<h1>{tr("Don't trust us. Check.")}</h1>
		<p class="muted lede">
			{tr(
				"Tiffin is built so your files can't leave your device: the tools run in this tab, and the browser limits downloads to Tiffin's own sites. Here's the live evidence."
			)}
		</p>
	</header>

	<section class="card ledger" class:clean aria-labelledby="ledger-h" aria-live="polite">
		<div class="ledger-head">
			<Icon name={clean ? 'shield-check' : 'triangle-exclamation-point'} size={28} />
			<div>
				<h2 id="ledger-h">
					{clean ? tr('Nothing has left this device') : tr('Unexpected network activity')}
				</h2>
				<p class="muted">
					{tr('Live, since this tab opened{value}.', {
						value: ledger.online ? '' : ' ' + tr('· you are offline')
					})}
				</p>
			</div>
		</div>
		<dl class="nums">
			<div>
				<dt>{tr('Uploads')}</dt>
				<dd class="mono">{ledger.uploads}</dd>
			</div>
			<div>
				<dt>{tr('Requests to other sites')}</dt>
				<dd class="mono">{crossRequests}</dd>
			</div>
			<div>
				<dt>{tr('Blocked by policy')}</dt>
				<dd class="mono">{ledger.blocked}</dd>
			</div>
			<div>
				<dt>{tr('Loads from Tiffin itself')}</dt>
				<dd class="mono">
					{ledger.sameOrigin}
					<span class="muted small">
						{tr('· {sameOriginBytes} down', {
							sameOriginBytes: formatBytes(ledger.sameOriginBytes)
						})}
					</span>
				</dd>
			</div>
			{#if packHost}
				<div>
					<dt>{tr("Models from Tiffin's model host")}</dt>
					<dd class="mono">
						{ledger.packHost}
						<span class="muted small">
							{tr('· {packHostBytes} down', { packHostBytes: formatBytes(ledger.packHostBytes) })}
						</span>
					</dd>
				</div>
			{/if}
		</dl>
		{#if ledger.crossOrigin.length}
			<ul class="origins">
				{#each ledger.crossOrigin as c (c.origin)}<li class="mono">
						{tr('{origin} — {requests} request(s)', { origin: c.origin, requests: c.requests })}
					</li>{/each}
			</ul>
		{/if}
		{#if ledger.lastBlocked}<p class="muted small mono">
				{tr('Last blocked: {lastBlocked}', { lastBlocked: ledger.lastBlocked })}
			</p>{/if}
		<p class="muted small">
			{tr("“Loads from Tiffin itself” are the app's own code, engines{value} being", {
				value: packHost ? '' : ' ' + tr('and AI models')
			})}
			<em>{tr('downloaded')}</em>
			{tr('to you{value}. Nothing goes the other way.', {
				value: packHost
					? tr(
							"; AI models and the Office engine come from Tiffin's own model host ({packHost}) the first time you use them",
							{ packHost }
						)
					: ''
			})}
		</p>
	</section>

	<div class="grid">
		{#if SITE.checked}<CheckedByOthers />{/if}
		<section class="card block" aria-labelledby="enf-h">
			<h2 id="enf-h"><Icon name="lock" size={20} /> {tr("How it's enforced")}</h2>
			<ul class="list">
				<li>
					<strong>{tr('Security policy:')}</strong>
					{tr('every page is served with')}
					<code>connect-src 'self'{packsOrigin ? ` ${packsOrigin}` : ''}</code>
					{tr(
						'— the browser blocks any fetch, upload or beacon to any other server, even if our code tried.{value}',
						{
							value: packHost
								? ' ' + tr("The one extra entry is Tiffin's read-only model host.")
								: ''
						}
					)}
				</li>
				<li>
					<strong>{tr('No tracking:')}</strong>
					{tr(
						'no analytics, ads or trackers. Tiffin hosts its own fonts, engines and AI models{value}. Model and engine downloads are pinned by SHA-256.',
						{
							value: packHost
								? ' ' + tr('(AI models from {packHost}, the Office engine too)', { packHost })
								: ''
						}
					)}
					{#if packsOrigin === new URL(R2_PACKS).origin}
						{tr(
							'Cloudflare delivers these public files for Tiffin. It sees ordinary download requests, including your IP address, not the files you open.'
						)}
					{/if}
					{tr('The Office engine opens your documents on this device.')}
				</li>
				<li>
					<strong>{tr('No cookies, no accounts.')}</strong>
					{tr('There is nothing to log in to and no server-side database.')}
				</li>
				<li>
					<strong>{tr('Isolated workers:')}</strong>
					{tr(
						'heavy tools run in sandboxed workers; untrusted patterns (regex, SQL) can be stopped at any time.'
					)}
				</li>
				{#if SITE.source}
					<li>
						<strong>{tr('Open source:')}</strong>
						{tr('the code is')}
						<a href={SITE.source} rel="noopener noreferrer">{tr('public')}</a>
						{tr('under AGPL-3.0, so anyone can audit it.')}
					</li>
				{/if}
			</ul>
		</section>

		<!-- Next to the card for the checks, this one would be alone in its row. -->
		<section class="card block" class:wide={SITE.checked} aria-labelledby="check-h">
			<h2 id="check-h"><Icon name="search" size={20} /> {tr('Verify it yourself')}</h2>
			<ol class="list">
				<li>
					{tr("Open your browser's developer tools →")} <em>{tr('Network')}</em>
					{tr("tab, then use any tool. You'll only see downloads from this site{value}.", {
						value: packHost
							? ' ' +
								tr("and, for AI models and Office, Tiffin's model host ({packHost})", { packHost })
							: ''
					})}
				</li>
				<li>{tr('Use a tool once, then turn on airplane mode. It keeps working.')}</li>
				<li>
					{tr(
						'Install Tiffin (Add to Home Screen). Download the code and packs you need in Settings → Offline, then disconnect.'
					)}
				</li>
			</ol>
		</section>

		<section class="card block wide" aria-labelledby="chrome-ai-h">
			<h2 id="chrome-ai-h"><Icon name="cpu" size={20} /> {tr('AI built into Chrome')}</h2>
			<p class="muted">
				<strong>{tr('Translate text')}</strong>
				{tr('and')} <strong>{tr('Summarize text')}</strong>
				{tr(
					"use models that are part of Google Chrome (Translator, Language Detector and Gemini Nano). Chrome itself downloads, updates and stores those models — that download is between Chrome and Google, not this page, so it doesn't appear in the ledger above. Your text stays on this device: it's processed by Chrome locally and never sent anywhere. In other browsers these two tools simply aren't available."
				)}
			</p>
		</section>

		<section class="card block wide" aria-labelledby="assistants-h">
			<h2 id="assistants-h">
				<Icon name="sparkles" size={20} />
				{tr('AI assistants in browsers')}
			</h2>
			<p class="muted">
				{tr(
					"If your browser has an AI assistant, it can ask Tiffin to find a tool and to open it with settings. Tiffin gives it no access to your files, results, notes or anything you type. The assistant may still see what's on your screen: that depends on your browser."
				)}
			</p>
		</section>
	</div>

	<section class="card block" aria-labelledby="data-h">
		<div class="row">
			<h2 id="data-h" bind:this={heading} tabindex="-1">
				<Icon name="hard-drive" size={20} />
				{tr("What's stored on this device")}
			</h2>
			{#if usage}<Chip>
					{tr('{used} used{value}', {
						used: formatBytes(usage.used),
						value: persisted ? ' ' + tr('· protected') : ''
					})}
				</Chip>{/if}
		</div>
		<p class="muted">
			{tr('Anyone who can use this browser can see this data. You can erase it at any time.')}
		</p>
		<ul class="stored">
			<StoredRow title={tr('Shelf')} empty={!shelf.items.length} onerase={() => clear('shelf')}>
				{tr('— files you opened or made ({count}, {bytes}). {value}', {
					count: shelf.items.length,
					bytes: formatBytes(shelf.bytes),
					value: prefs.keepShelf
						? tr('Kept between visits.')
						: tr('Forgotten when you close the tab.')
				})}
			</StoredRow>
			<StoredRow
				title={tr('Tasks')}
				ask={tab.tasks?.precious}
				empty={!work}
				onerase={() => clear('work')}
			>
				{tr(
					"— {size}. Copies of files and results, so that a refresh doesn't lose them. Deleted when you clear them or after you close the tab.",
					{ size: formatBytes(work) }
				)}
			</StoredRow>
			<StoredRow
				title={tr('Private notepad')}
				ask
				empty={notes === 0}
				onerase={() => clear('notes')}
			>
				{tr('— {value}. They exist only here, so export any you need first.', {
					value: notes === null ? tr('Storage unavailable') : tr('{notes} saved', { notes })
				})}
				<a href={link('/tools/private-notepad')}>{tr('Open notes')}</a>
			</StoredRow>
			<StoredRow
				title={tr('Invoice generator')}
				ask
				empty={!!invoices && !invoices.drafts && !invoices.details}
				onerase={() => clear('invoices')}
			>
				{#if invoices?.details}
					{tr('— {value}. Also your business and bank details, logo, signature and last numbers.', {
						value: tr('{count} saved', { count: invoices.drafts })
					})}
				{:else}
					— {invoices ? tr('{count} saved', { count: invoices.drafts }) : tr('Storage unavailable')} ·
				{/if}
				<a href={link('/tools/invoice-generator')}>{tr('Open invoices')}</a>
			</StoredRow>
			<StoredRow
				title={tr('Your recipes')}
				ask
				empty={!recipes.items.length}
				onerase={() => clear('recipes')}
			>
				{tr('— {count} saved. Passwords are never stored.', { count: recipes.items.length })}
			</StoredRow>
			<StoredRow
				title={tr('Application requirements')}
				ask
				empty={savedRequirements === 0}
				onerase={() => clear('checklists')}
			>
				{tr('— {value}. Only the rules, never your files or their results.', {
					value:
						savedRequirements === null
							? tr('Storage unavailable')
							: tr('{savedRequirements} saved', { savedRequirements })
				})}
			</StoredRow>
			<StoredRow
				title={tr('Saved tool settings')}
				empty={savedSettings === 0}
				onerase={() => clear('settings')}
			>
				{tr('— {value}. Only display and export choices you saved, never file contents.', {
					value:
						savedSettings === null
							? tr('Storage unavailable')
							: tr('{savedSettings} saved', { savedSettings })
				})}
			</StoredRow>
			<StoredRow
				title={tr('Flashcard decks')}
				ask
				empty={decks?.length === 0}
				onerase={() => clear('decks')}
			>
				{tr('— {value}. Only the decks you chose to save.', {
					value:
						decks === null
							? tr('Storage unavailable')
							: tr('{count} saved', { count: decks.length })
				})}
				{#snippet parts()}
					{#if decks?.length}
						<ul class="decks" aria-label={tr('Flashcard decks')} bind:this={deckList}>
							{#each decks as deck, i (deck.id)}
								<li>
									<span>
										<bdi>{deck.name}</bdi>
										<span class="muted">
											{deck.cards.length === 1
												? tr('1 card')
												: tr('{count} cards', { count: deck.cards.length })}
										</span>
									</span>
									<ConfirmButton
										size="sm"
										icon="trash"
										aria-label={tr('Delete {name}', { name: deck.name })}
										confirm={tr('Delete')}
										onconfirm={() => deleteDeck(deck.id, i)}
									/>
								</li>
							{/each}
						</ul>
					{/if}
				{/snippet}
			</StoredRow>
			<StoredRow
				title={tr('Resume and biodata drafts')}
				ask
				empty={drafts === 0}
				onerase={() => clear('drafts')}
			>
				{tr('— {value}. Only the drafts you chose to keep.', {
					value:
						drafts === null ? tr('Storage unavailable') : tr('{count} saved', { count: drafts })
				})}
			</StoredRow>
			<StoredRow
				title={tr('Web security practice lab')}
				ask
				empty={practice === 0}
				onerase={() => clear('practice')}
			>
				{tr('— {value}. Only the levels you solved, and only if you chose to keep them.', {
					value:
						practice === null ? tr('Storage unavailable') : tr('{count} saved', { count: practice })
				})}
			</StoredRow>
			<StoredRow
				title={tr('Impact counters, pins and recent tools')}
				action={tr('Reset')}
				empty={!stats.data.runs && !stats.data.pinnedTools.length && !stats.data.recentTools.length}
				onerase={() => clear('stats')}
			>
				{tr('— {runs} runs. Shortcuts remember tool IDs, not file names.', {
					runs: stats.data.runs
				})}
			</StoredRow>
			<StoredRow
				title={tr('Offline engines & AI models')}
				action={tr('Remove')}
				empty={!packsBytes}
				onerase={() => clear('packs')}
			>
				{tr('— {packsBytes} downloaded for offline use.', {
					packsBytes: formatBytes(packsBytes)
				})}
			</StoredRow>
			<StoredRow
				title={tr('2FA accounts')}
				action={tr('Remove')}
				ask
				empty={otpAccounts === 0}
				onerase={() => clear('otp')}
			>
				{tr('— {otpAccounts} remembered{value}', {
					otpAccounts: otpAccounts ?? '?',
					value: otpAccounts
						? ' ' + tr('(secret keys, unencrypted, because you turned on “Remember”)')
						: tr('. Keys are only saved if you choose to.')
				})}
			</StoredRow>
			<StoredRow title={tr('Settings')}>
				{tr('— theme, calm mode and other preferences.')}
			</StoredRow>
			<StoredRow title={tr('Pages and tool code')}>
				{tr(
					'— Tiffin itself, so that it opens offline. Nothing from your files. “Erase everything” leaves this; your browser’s settings can delete it.'
				)}
			</StoredRow>
		</ul>
		<ConfirmButton
			variant="danger"
			icon="trash"
			label={tr('Erase everything')}
			confirm={tr('Erase everything')}
			ask={anythingLost}
			question={tr('This also deletes: {list}. Nobody can recover it.', { list: lost })}
			onconfirm={() => clear('all')}
		/>
	</section>
</div>

<style>
	.page {
		padding-top: var(--s-6);
		display: flex;
		flex-direction: column;
		gap: var(--s-5);
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	h1 {
		font-size: var(--fs-40);
	}
	.lede {
		max-width: 66ch;
	}
	.ledger {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		border-color: var(--warning);
		color: var(--text);
	}
	.ledger.clean {
		border-color: color-mix(in srgb, var(--local) 50%, var(--line));
		background: linear-gradient(180deg, var(--local-soft), transparent 70%), var(--surface);
	}
	.ledger-head {
		display: flex;
		gap: var(--s-3);
		align-items: center;
		color: var(--local);
	}
	.ledger:not(.clean) .ledger-head {
		color: var(--warning);
	}
	.ledger-head h2 {
		color: var(--text);
		font-size: var(--fs-24);
	}
	.nums {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		align-items: end;
		gap: var(--s-4);
		margin: 0;
	}
	@media (width < 600px) {
		.nums {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--s-3);
		}
		.nums dd {
			font-size: var(--fs-24);
		}
		/* A fifth one, for the model host, has a line of its own. */
		.nums > :nth-child(5) {
			grid-column: 1 / -1;
		}
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 4px 0 0;
		font-size: var(--fs-32);
		font-weight: 650;
	}
	.small {
		font-size: var(--fs-12);
		font-weight: 400;
	}
	.origins {
		margin: 0;
		color: var(--warning);
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	@media (min-width: 900px) {
		.grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.grid > .wide {
			grid-column: 1 / -1;
		}
	}
	.block {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		box-shadow: none;
		align-items: flex-start;
	}
	.block h2 {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-20);
	}
	.list {
		margin: 0;
		padding-inline-start: 1.2em;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		color: var(--muted);
	}
	.list strong {
		color: var(--text);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		width: 100%;
		flex-wrap: wrap;
	}
	.stored {
		list-style: none;
		margin: 0;
		padding: 0;
		width: 100%;
	}
	.stored a {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.decks {
		flex-basis: 100%;
		margin: 0;
		padding: 0;
		padding-inline-start: var(--s-4);
		list-style: none;
	}
	.decks li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-1) 0;
		border-bottom: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	.decks li:last-child {
		border-bottom: 0;
	}
</style>
