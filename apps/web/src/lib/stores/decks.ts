import { phrase, ToolError } from '@tiffin/core';
import type { Card } from '@tiffin/tools/lib/flashcards';
import { maxCards, maxCardSide } from '@tiffin/tools/lib/print-limits';

/** Flashcard decks someone chose to keep. The Privacy center lists and erases them without the studio. */
export const decksKey = 'tiffin:flashcards';
export const maxDecks = 50;
/** Browsers allow a site about five million characters in all, and other tools need some of them. */
const maxLength = 2_000_000;

export interface Deck {
	id: string;
	name: string;
	/** Milliseconds since 1970. */
	saved: number;
	cards: Card[];
}

type Stored = [
	id: string,
	name: string,
	saved: number,
	cards: [front: string, back: string, known: 0 | 1][]
];

function isStored(item: unknown): item is Stored {
	if (!Array.isArray(item) || item.length !== 4) return false;
	const [id, name, saved, cards] = item as unknown[];
	const side = (text: unknown) => typeof text === 'string' && !!text && text.length <= maxCardSide;
	return (
		typeof id === 'string' &&
		typeof name === 'string' &&
		Number.isFinite(saved) &&
		Array.isArray(cards) &&
		cards.length <= maxCards &&
		cards.every((c: unknown) => Array.isArray(c) && side(c[0]) && side(c[1]))
	);
}

/** Newest first. */
export function savedDecks(): Deck[] {
	const raw = localStorage.getItem(decksKey);
	if (raw === null) return [];
	const items: unknown = JSON.parse(raw);
	if (!Array.isArray(items) || !items.every(isStored))
		throw new ToolError('Saved decks could not be read.');
	return items
		.map(([id, name, saved, cards]) => ({
			id,
			name,
			saved,
			cards: cards.map(([front, back, known]) => ({ front, back, known: known === 1 }))
		}))
		.sort((a, b) => b.saved - a.saved);
}

function write(decks: Deck[]) {
	if (!decks.length) {
		localStorage.removeItem(decksKey);
		return;
	}
	const items = decks.map(({ id, name, saved, cards }): Stored => [
		id,
		name,
		saved,
		cards.map(({ front, back, known }) => [front, back, known ? 1 : 0])
	]);
	const text = JSON.stringify(items);
	const full = () =>
		new ToolError(
			'There’s no room for this deck in your browser.',
			'Delete a saved deck, or export this one as a CSV instead.'
		);
	if (text.length > maxLength) throw full();
	try {
		localStorage.setItem(decksKey, text);
	} catch {
		throw full();
	}
}

/** Add a deck, or replace the saved one with the same id. */
export function saveDeck(deck: { id?: string; name: string; cards: Card[] }): Deck {
	const name = deck.name.trim().slice(0, 80);
	if (!name) throw new ToolError('Give the deck a name first.');
	if (!deck.cards.length) throw new ToolError('Add at least one card with both sides.');
	const others = savedDecks().filter((d) => d.id !== deck.id);
	if (others.length >= maxDecks)
		throw new ToolError(
			phrase('You can keep up to {most} decks. Delete one first.', { most: maxDecks })
		);
	const saved: Deck = {
		id: deck.id ?? crypto.randomUUID(),
		name,
		saved: Date.now(),
		cards: deck.cards.map(({ front, back, known }) => ({ front, back, known }))
	};
	write([saved, ...others]);
	return saved;
}

/** Remove one deck, or all of them, even if they can't be read. */
export function removeDeck(id?: string): void {
	if (id === undefined) localStorage.removeItem(decksKey);
	else write(savedDecks().filter((d) => d.id !== id));
}
