<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { baseName, messageDescription, phrase, type TFile, type UiMessage } from '@tiffin/core';
	import {
		cardKey,
		cardsCsv,
		cardsFromRows,
		cardsText,
		readCardFile,
		readCards,
		type Card,
		type CardSeparator,
		type CardTable,
		type FoundCards
	} from '@tiffin/tools/lib/flashcards';
	import { fileTitle } from '@tiffin/tools/lib/names';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { fileError } from '#lib/files.js';
	import { holdFocus } from '#lib/focus.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { link } from '#lib/paths.js';
	import { decksKey, removeDeck, saveDeck, savedDecks, type Deck } from '#lib/stores/decks.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk.js';
	import { studioDownloads } from '../downloads.js';
	import { picked } from '../file-selection.js';
	import Workspace from '../publishing/Workspace.svelte';
	import CardPrint from './CardPrint.svelte';
	import CardStudy from './CardStudy.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	const downloads = studioDownloads();
	const example =
		'dog - कुत्ता\ncat - बिल्ली\nwater - पानी\nbook - किताब\ntree - पेड़\nsun - सूरज\nfriend - दोस्त\nschool - विद्यालय';
	const sample = 'dog - कुत्ता\ncapital of France - Paris';
	const tab: CardSeparator = '\t';

	type Mode = 'cards' | 'study' | 'print';
	let mode = $state<Mode>('cards');
	let tabs = $state<HTMLElement>();
	let text = $state('');
	let separator = $state<CardSeparator>('auto');
	let name = $state('');
	/** Cards marked as known, by what's on them, so editing one card doesn't disturb the rest. */
	const known = new SvelteSet<string>();
	const read = $derived(evaluate(() => readCards(text, separator)));
	const cards = $derived<Card[]>(
		(read.result?.cards ?? []).map((c) => ({ ...c, known: known.has(cardKey(c)) }))
	);
	const incomplete = $derived(read.result?.incomplete ?? []);
	/** Cut or damaged before the cards got here. They'd print as they show. */
	const damaged = $derived(text.split('\ufffd').length - 1);

	// An opened file, and its columns if it has any
	let source = '';
	let table = $state.raw<CardTable>();
	/** What an opened file gave. Until something is typed or marked, nothing here is lost: the file is still there. */
	let given = $state('');
	const here = () => JSON.stringify([text, [...known]]);
	/** Puts other cards in place of the ones here, if the answer is yes. */
	let replace = $state.raw<() => void>();
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let turn = 0;

	/** The button that was pressed isn't in the next view, so its tab takes the focus. Study puts it on the card. */
	async function go(next: Mode) {
		mode = next;
		await tick();
		if (next !== 'study') tabs?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
	}

	function show(found: FoundCards) {
		known.clear();
		for (const c of found.cards) if (c.known) known.add(cardKey(c));
		({ text, separator, table } = found);
		given = '';
		replace = undefined;
	}

	/** Show an opened file's cards, but ask first if anything here would be lost. */
	function take(found: FoundCards, opened = () => {}) {
		const use = () => {
			opened();
			show(found);
			given = here();
			status = phrase('Cards from {name}: {count}', { name: source, count: found.cards.length });
		};
		if (unsaved) replace = use;
		else use();
	}

	/** Read the open table with other columns, or its first row as a card. */
	function reread(change: Partial<CardTable>) {
		const { rows, front, back, headed } = { ...table!, ...change };
		error = '';
		try {
			take(cardsFromRows(rows, front, back, headed));
		} catch (e) {
			error = fileError(e);
		}
	}

	async function open(file: TFile) {
		const id = ++turn;
		status = 'Reading the cards…';
		error = '';
		replace = undefined;
		try {
			const found = await readCardFile(file);
			if (id !== turn) return;
			status = '';
			take(found, () => {
				forget();
				source = file.name;
				name = baseName(source);
			});
		} catch (e) {
			if (id !== turn) return;
			status = '';
			error = fileError(e);
		}
	}

	// Decks kept in this browser, only when asked
	let decks = $state.raw<Deck[]>([]);
	let deckError = $state<UiMessage>('');
	let openId = $state<string>();
	let savedAs = $state('');
	let asking = $state<{ id: string; about: 'open' | 'delete' }>();
	const versionOf = (deck: Pick<Deck, 'name' | 'cards'>) => JSON.stringify([deck.name, deck.cards]);
	const changed = $derived(versionOf({ name, cards }) !== savedAs);
	/** The open deck is saved as it is here. Another tab can have saved it differently since. */
	const kept = $derived(
		!changed && decks.some((deck) => deck.id === openId && versionOf(deck) === savedAs)
	);
	/** Typed or marked here and in no saved deck. The sample and an untouched file can go without asking. */
	const unsaved = $derived(
		!!text.trim() && text !== example && here() !== given && (!kept || incomplete.length > 0)
	);

	function guard(action: () => void) {
		deckError = '';
		asking = undefined;
		try {
			action();
			decks = savedDecks();
		} catch (e) {
			deckError =
				e instanceof SyntaxError ? 'Saved decks could not be read.' : messageDescription(e);
		}
	}

	/** What's here is no longer the saved deck it came from. */
	function forget() {
		openId = undefined;
		savedAs = '';
	}

	/** Decks saved or erased in another tab. The cards on the screen stay, but count as unsaved if theirs is gone. */
	function follow(event: StorageEvent) {
		if (event.key !== decksKey && event.key !== null) return;
		guard(() => {});
		if (openId && !decks.some((deck) => deck.id === openId)) forget();
	}

	function save() {
		guard(() => {
			// Never over what another tab has saved since: that one may hold cards this one doesn't.
			const theirs = savedDecks().find((deck) => deck.id === openId);
			const separate = !!theirs && versionOf(theirs) !== savedAs;
			const deck = saveDeck({ id: separate ? undefined : openId, name, cards });
			({ id: openId, name } = deck);
			savedAs = versionOf(deck);
			status = separate
				? 'This deck was changed in another tab, so your version was saved as a separate deck.'
				: phrase('“{name}” is saved in this browser.', { name: deck.name });
		});
	}

	function openDeck(deck: Deck) {
		if (unsaved && asking?.id !== deck.id) {
			asking = { id: deck.id, about: 'open' };
			return;
		}
		turn++;
		asking = undefined;
		show({ cards: deck.cards, text: cardsText(deck.cards), separator: tab });
		({ id: openId, name } = deck);
		savedAs = versionOf(deck);
		status = phrase('Opened “{name}”.', { name: deck.name });
		error = '';
	}

	function clear() {
		turn++;
		downloads.reset();
		text = name = '';
		separator = 'auto';
		known.clear();
		table = replace = undefined;
		status = error = '';
		forget();
	}

	function exportCsv() {
		const file = `${fileTitle(name, 'flashcards')}.csv`;
		// A byte order mark, or Excel reads the text as another alphabet.
		downloads.save(makeFile(file, 'text/csv', `\ufeff${cardsCsv(cards)}`));
	}

	onMount(() => {
		guard(() => {});
		const [file] = takeFiles();
		if (file) void open(file);
		return () => turn++;
	});
</script>

<svelte:window onstorage={follow} />

<Workspace>
	<div class="row" bind:this={tabs}>
		<Segmented
			label={tr('What to do with the cards')}
			bind:value={mode}
			options={[
				{ value: 'cards', label: 'Cards' },
				{ value: 'study', label: 'Study cards' },
				{ value: 'print', label: 'Print' }
			]}
		/>
	</div>
	{#if mode !== 'cards' && !cards.length}
		<div class="card panel">
			<p>{tr('Add a few cards first.')}</p>
			<div class="row">
				<Button variant="primary" onclick={() => go('cards')}>{tr('Add cards')}</Button>
			</div>
		</div>
	{:else if mode === 'study'}
		<CardStudy
			{cards}
			onknown={(card: Card, isKnown: boolean) => {
				if (isKnown) known.add(cardKey(card));
				else known.delete(cardKey(card));
			}}
		/>
	{:else if mode === 'print'}
		<CardPrint {cards} {name} />
	{:else}
		<div class="split">
			<section class="card panel" aria-labelledby="cards-title">
				<h2 id="cards-title">{tr('Your cards')}</h2>
				<label>
					{tr('One card on each line: front, then back')}
					<textarea
						class="input"
						dir="auto"
						rows="12"
						autocomplete="off"
						spellcheck="false"
						placeholder={sample}
						bind:value={text}
						oninput={() => (status = '')}></textarea>
				</label>
				<div class="row between" {@attach holdFocus()}>
					{#if !text}
						<Button icon="play" onclick={() => (text = example)}>{tr('Try a sample')}</Button>
					{/if}
					<p role="status">
						{#if status}
							{tr(status)}
						{:else if cards.length}
							{cards.length === 1 ? tr('1 card') : tr('{count} cards', { count: cards.length })}
						{/if}
					</p>
					{#if text}
						<Button icon="x" variant="ghost" onclick={clear}>{tr('Clear cards')}</Button>
					{/if}
				</div>
				{#if read.error || error}<p role="alert">{tr(read.error || error)}</p>{/if}
				{#if damaged}
					<p role="alert">
						{tr('Letters that are damaged in this file: {count}. They show as �.', {
							count: damaged.toLocaleString(language.intl)
						})}
					</p>
				{/if}
				{#if incomplete.length}
					<p class="hint">
						{incomplete.length === 1
							? tr('1 line has only one side, so it’s left out: {lines}', {
									lines: incomplete[0]
								})
							: tr('{count} lines have only one side, so they’re left out: {lines}', {
									count: incomplete.length,
									lines: incomplete.slice(0, 4).join(' · ') + (incomplete.length > 4 ? '…' : '')
								})}
					</p>
				{/if}
				{#if cards.length}
					<div class="row">
						<Button variant="primary" onclick={() => go('study')}>{tr('Study them')}</Button>
						<Button icon="printer" onclick={() => go('print')}>{tr('Print them')}</Button>
						<Button icon="download" onclick={exportCsv}>{tr('Export CSV')}</Button>
					</div>
				{/if}
			</section>
			<div class="fields">
				<section class="card panel" aria-label={tr('How cards are read')}>
					<DropZone
						accept={['.csv', '.tsv', '.txt', '.xlsx', '.xls', ...accept]}
						multiple={false}
						title={tr('Add a CSV or Excel table')}
						hint={tr('or type and paste cards')}
						onfiles={([file]: File[]) => file && void open(picked(file))}
						onreject={(message: string) => (error = message)}
					/>
					{#if replace}
						<p role="alert">{tr('Replace the cards you haven’t saved?')}</p>
						<div class="row">
							<Button size="sm" onclick={() => replace?.()}>{tr('Replace')}</Button>
							<Button size="sm" variant="ghost" onclick={() => (replace = undefined)}>
								{tr('Cancel')}
							</Button>
						</div>
					{/if}
					{#if table}
						{@const { rows, front, back, headed } = table}
						{#if rows[0]!.length > 2}
							<div class="pair">
								<label>
									{tr('Front column')}
									<select
										class="input"
										value={front}
										onchange={(e) => {
											reread({ front: +e.currentTarget.value });
											e.currentTarget.value = String(table!.front);
										}}
									>
										{#each rows[0]! as heading, i (i)}
											<option value={i}>{heading || i + 1}</option>
										{/each}
									</select>
								</label>
								<label>
									{tr('Back column')}
									<select
										class="input"
										value={back}
										onchange={(e) => {
											reread({ back: +e.currentTarget.value });
											e.currentTarget.value = String(table!.back);
										}}
									>
										{#each rows[0]! as heading, i (i)}
											<option value={i}>{heading || i + 1}</option>
										{/each}
									</select>
								</label>
							</div>
						{/if}
						<label class="check">
							<input
								type="checkbox"
								checked={headed}
								onchange={(e) => {
									reread({ headed: e.currentTarget.checked });
									e.currentTarget.checked = table!.headed;
								}}
							/>
							{tr('The first row is headings')}
						</label>
					{/if}
					<label>
						{tr('Between front and back')}
						<select class="input" bind:value={separator}>
							<option value="auto">{tr('Detect automatically')}</option>
							<option value="-">{tr('Dash with spaces')}</option>
							<option value="=">{tr('Equals sign')}</option>
							<option value=":">{tr('Colon')}</option>
							<option value=",">{tr('Comma')}</option>
							<option value={tab}>{tr('Tab')}</option>
							<option value=";">{tr('Semicolon')}</option>
							<option value="|">{tr('Vertical bar')}</option>
						</select>
					</label>
				</section>
				<section class="card panel" aria-labelledby="decks-title">
					<h2 id="decks-title">{tr('Saved decks')}</h2>
					{#if cards.length}
						<label>
							{tr('Deck name')}
							<input class="input" dir="auto" maxlength="80" autocomplete="off" bind:value={name} />
						</label>
						<div class="row">
							<Button disabled={kept} onclick={save}>
								{openId ? tr('Save changes') : tr('Save in this browser')}
							</Button>
							{#if kept}<span class="hint">{tr('Saved')}</span>{/if}
						</div>
					{/if}
					{#if deckError}<p role="alert">{tr(deckError)}</p>{/if}
					{#if decks.length}
						<ul>
							{#each decks as deck (deck.id)}
								<li>
									<span>
										<strong><bdi>{deck.name}</bdi></strong>
										<span class="hint">
											{tr('{known} of {count} known', {
												known: deck.cards.filter((c) => c.known).length,
												count: deck.cards.length
											})}
										</span>
									</span>
									{#if asking?.id === deck.id}
										<span role="alert">
											{asking.about === 'delete'
												? tr('Delete this deck?')
												: tr('Replace the cards you haven’t saved?')}
										</span>
										<span class="row">
											{#if asking.about === 'delete'}
												<Button
													size="sm"
													variant="danger"
													onclick={() => {
														guard(() => removeDeck(deck.id));
														if (openId === deck.id) forget();
													}}
												>
													{tr('Delete')}
												</Button>
											{:else}
												<Button size="sm" onclick={() => openDeck(deck)}>{tr('Replace')}</Button>
											{/if}
											<Button size="sm" variant="ghost" onclick={() => (asking = undefined)}>
												{tr('Cancel')}
											</Button>
										</span>
									{:else}
										<span class="row">
											<Button
												size="sm"
												aria-label={tr('Open {name}', { name: deck.name })}
												onclick={() => openDeck(deck)}
											>
												{tr('Open')}
											</Button>
											<Button
												size="sm"
												variant="ghost"
												icon="trash"
												aria-label={tr('Delete {name}', { name: deck.name })}
												onclick={() => (asking = { id: deck.id, about: 'delete' })}
											/>
										</span>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
					<p class="hint">
						{tr(
							'Decks stay in this browser until you delete them here or in the Privacy center. Export a CSV to keep a copy.'
						)}
						<a href={link('/privacy')}>{tr('Privacy center')}</a>
					</p>
				</section>
			</div>
		</div>
	{/if}
</Workspace>

<style>
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	li > span:first-child {
		display: grid;
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
