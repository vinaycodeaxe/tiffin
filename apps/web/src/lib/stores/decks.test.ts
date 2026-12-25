import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { decksKey, maxDecks, removeDeck, saveDeck, savedDecks } from './decks';

const card = (front: string, back = 'back', known = false) => ({ front, back, known });
let data: Record<string, string>;
let room = Infinity;

beforeEach(() => {
	data = {};
	room = Infinity;
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => data[key] ?? null,
		setItem(key: string, value: string) {
			if (value.length > room) throw new DOMException('Full', 'QuotaExceededError');
			data[key] = value;
		},
		removeItem: (key: string) => void delete data[key]
	});
	vi.useFakeTimers({ now: 1000 });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('keeps a deck with what is known, updates it in place and lists the newest first', () => {
	expect(savedDecks()).toEqual([]);
	const verbs = saveDeck({
		name: ' Verbs ',
		cards: [card('go', 'जाना', true), card('eat', 'line\ntwo')]
	});
	vi.setSystemTime(2000);
	const maths = saveDeck({ name: 'Maths', cards: [card('2 × 3', '6')] });
	expect(savedDecks().map((d) => d.name)).toEqual(['Maths', 'Verbs']);
	expect(savedDecks()[1]).toEqual({ ...verbs, name: 'Verbs', saved: 1000 });
	vi.setSystemTime(3000);
	saveDeck({ id: verbs.id, name: 'Verbs 2', cards: [card('run')] });
	expect(savedDecks().map((d) => [d.id, d.name, d.cards.length])).toEqual([
		[verbs.id, 'Verbs 2', 1],
		[maths.id, 'Maths', 1]
	]);
});

it('erases one deck or all of them, and leaves nothing behind', () => {
	data['tiffin:prefs'] = 'other';
	const one = saveDeck({ name: 'One', cards: [card('a')] });
	const two = saveDeck({ name: 'Two', cards: [card('b')] });
	removeDeck(one.id);
	expect(savedDecks().map((d) => d.id)).toEqual([two.id]);
	removeDeck(two.id);
	expect(data).toEqual({ 'tiffin:prefs': 'other' });
	saveDeck({ name: 'Three', cards: [card('c')] });
	removeDeck();
	expect(data).toEqual({ 'tiffin:prefs': 'other' });
});

it('refuses decks without a name, cards or room, and keeps what was saved before', () => {
	const kept = saveDeck({ name: 'Kept', cards: [card('a')] });
	expect(() => saveDeck({ name: '  ', cards: [card('b')] })).toThrow('name');
	expect(() => saveDeck({ name: 'Empty', cards: [] })).toThrow('at least one card');
	room = 100;
	expect(() => saveDeck({ name: 'Big', cards: [card('x'.repeat(400))] })).toThrow('no room');
	room = Infinity;
	const many = Array.from({ length: 500 }, () => card('x'.repeat(500), 'y'.repeat(500)));
	for (let i = 0; i < 3; i++) saveDeck({ name: `Large ${i}`, cards: many });
	expect(() => saveDeck({ name: 'Too large', cards: many })).toThrow('no room');
	expect(savedDecks().map((d) => d.id)).toContain(kept.id);
	removeDeck();
	for (let i = 0; i < maxDecks; i++) saveDeck({ name: `Deck ${i}`, cards: [card('a')] });
	expect(() => saveDeck({ name: 'One more', cards: [card('a')] })).toThrow('up to 50 decks');
	expect(() => saveDeck({ ...savedDecks()[0]!, name: 'Renamed' })).not.toThrow();
});

it('won’t guess at damaged data, but can still erase it', () => {
	for (const bad of [
		'{}',
		'[1]',
		'[["id","name",1,[["front"]]]]',
		'[["id","name",1,[["","back",0]]]]',
		'not json'
	]) {
		data[decksKey] = bad;
		expect(() => savedDecks(), bad).toThrow();
		removeDeck();
		expect(savedDecks()).toEqual([]);
	}
});
