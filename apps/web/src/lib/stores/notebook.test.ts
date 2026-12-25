import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNote, type Note } from '@tiffin/tools/lib/notes';
import type { notesStore } from '#lib/storage/notes.js';
import { Notebook } from './notebook.svelte.js';

/** One browser's saved notes, shared by as many tabs as a test opens. Playwright covers the real database. */
function browser() {
	const saved = new Map<string, Note>();
	const tabs = new Set<(change: 'changed' | 'erased') => void>();
	let broken = false;
	/** Holds the next save open, to act while it's running. */
	let gate: Promise<void> | null = null;
	const tab = () => {
		let own: ((change: 'changed' | 'erased') => void) | null = null;
		const tell = (change: 'changed' | 'erased') => {
			for (const listener of tabs) if (listener !== own) listener(change);
		};
		const step = async <T>(use: () => T): Promise<T> => {
			await gate;
			if (broken) throw new DOMException('full', 'QuotaExceededError');
			return use();
		};
		const store: typeof notesStore = {
			all: () => step(() => [...saved.values()]),
			save: (note, base) =>
				step(() => {
					if ((saved.get(note.id)?.updated ?? null) !== base) return null;
					const written = { ...note, updated: Math.max(note.updated, (base ?? 0) + 1) };
					saved.set(note.id, written);
					tell('changed');
					return written;
				}),
			add: (notes) =>
				step(() => {
					for (const note of notes) saved.set(note.id, note);
					tell('changed');
				}),
			pin: (id, pinned) =>
				step(() => {
					saved.set(id, { ...saved.get(id)!, pinned });
					tell('changed');
				}),
			remove: (id) =>
				step(() => {
					saved.delete(id);
					tell('changed');
				}),
			count: () => step(() => saved.size),
			erase: () =>
				step(() => {
					saved.clear();
					tell('erased');
				}),
			onChange: (listener) => {
				own = listener;
				tabs.add(listener);
				return () => tabs.delete(listener);
			}
		};
		const book = new Notebook(store);
		book.follow();
		return book;
	};
	return {
		saved,
		tab,
		texts: () => [...saved.values()].map((n) => n.text).sort(),
		fail: (on: boolean) => (broken = on),
		hold: () => {
			let open!: () => void;
			gate = new Promise((resolve) => (open = resolve));
			return () => {
				gate = null;
				open();
			};
		}
	};
}
const settle = () => vi.advanceTimersByTimeAsync(1000);

describe('notebook', () => {
	beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2026, 0, 15) }));
	afterEach(() => void vi.useRealTimers());

	it('saves a pause after typing, and never a blank new note', async () => {
		const { tab, texts } = browser();
		const book = tab();
		await book.load();
		await book.create();
		book.edit('   ');
		await settle();
		expect(texts()).toEqual([]);
		book.edit('First');
		expect(book).toMatchObject({ status: 'saving', unsaved: true });
		expect(texts()).toEqual([]);
		await settle();
		expect(texts()).toEqual(['First']);
		expect(book).toMatchObject({ status: 'saved', unsaved: false });
		// Emptying a saved note keeps it, in case that was a slip.
		book.edit('');
		await settle();
		expect(texts()).toEqual(['']);
	});

	it('keeps what’s typed while a save is running', async () => {
		const { tab, texts, hold } = browser();
		const book = tab();
		await book.create();
		book.edit('one');
		const release = hold();
		void book.flush();
		await vi.advanceTimersByTimeAsync(0);
		book.edit('one two');
		release();
		await settle();
		expect(book.text).toBe('one two');
		expect(texts()).toEqual(['one two']);
	});

	it('saves the open note before showing another', async () => {
		const { tab, texts } = browser();
		const book = tab();
		await book.create();
		book.edit('first');
		await book.create();
		book.edit('second');
		await book.select(book.notes.find((n) => n.text === 'first')!.id);
		expect(book.text).toBe('first');
		expect(texts()).toEqual(['first', 'second']);
	});

	it('shows another tab’s change, but never overwrites it', async () => {
		const { tab, texts } = browser();
		const [one, two] = [tab(), tab()];
		await one.create();
		one.edit('shared');
		await settle();
		await two.select([...two.notes][0]!.id);
		one.edit('shared, changed in one');
		await settle();
		expect(two.text).toBe('shared, changed in one');

		// Both type before either is saved.
		one.edit('from one');
		two.edit('from two');
		await settle();
		expect(texts()).toEqual(['from one', 'from two']);
		expect([one.text, two.text]).toEqual(['from one', 'from two']);
		expect(one.notice || two.notice).toMatch(/separate note/);
	});

	it('keeps unsaved text when another tab deletes the note', async () => {
		const { tab, texts } = browser();
		const [one, two] = [tab(), tab()];
		await one.create();
		one.edit('note');
		await settle();
		await two.select(two.notes[0]!.id);
		two.edit('note with more');
		await one.remove();
		await settle();
		expect(texts()).toEqual(['note with more']);
		// Without unsaved text, the note just closes.
		await one.select(one.notes[0]!.id);
		await two.remove();
		await settle();
		expect(one).toMatchObject({ openId: null, text: '' });
		expect(texts()).toEqual([]);
	});

	it('doesn’t bring notes back after another tab erases everything', async () => {
		const { tab, texts, hold } = browser();
		const [one, two] = [tab(), tab()];
		await one.create();
		one.edit('secret');
		await settle();
		await two.select(two.notes[0]!.id);
		two.edit('secret, still typing');
		await one.removeAll();
		await settle();
		expect(texts()).toEqual([]);
		expect(two).toMatchObject({ notes: [], text: '', openId: null, unsaved: false });

		// Not even when that tab was about to save.
		await one.create();
		one.edit('another secret');
		await settle();
		await two.select(two.notes[0]!.id);
		two.edit('another secret, just typed');
		const release = hold();
		const erasing = one.removeAll();
		const saving = two.flush();
		release();
		await Promise.all([erasing, saving]);
		await settle();
		expect(texts()).toEqual([]);
		expect(two).toMatchObject({ text: '', openId: null, unsaved: false });

		// Nor a new note, which has no earlier version that could be missed.
		await two.create();
		two.edit('a secret that was never saved');
		const go = hold();
		const erasingAgain = one.removeAll();
		const savingNew = two.flush();
		go();
		await Promise.all([erasingAgain, savingNew]);
		await settle();
		expect(texts()).toEqual([]);
		expect(two).toMatchObject({ notes: [], text: '', openId: null, unsaved: false });
	});

	it('holds on to text it couldn’t save, and tries again', async () => {
		const { tab, texts, fail } = browser();
		const book = tab();
		await book.create();
		book.edit('important');
		await settle();
		fail(true);
		book.edit('important, and more');
		await settle();
		expect(book).toMatchObject({ status: 'failed', unsaved: true });
		expect(book.problem).toBeTruthy();
		// Opening something else would lose it.
		await book.create();
		expect(book.text).toBe('important, and more');
		fail(false);
		book.edit('important, and more!');
		await settle();
		expect(texts()).toEqual(['important, and more!']);
		expect(book).toMatchObject({ status: 'saved', problem: '' });
	});

	it('puts a deleted note back, and imports all or nothing', async () => {
		const { tab, texts } = browser();
		const book = tab();
		await book.create();
		book.edit('keep me');
		await settle();
		const note = await book.remove();
		expect(texts()).toEqual([]);
		await book.restore(note!);
		expect(texts()).toEqual(['keep me']);
		await expect(
			book.import([
				{ name: 'a.txt', text: 'fine' },
				{ name: 'b.json', text: '{' }
			])
		).rejects.toThrow(/damaged/);
		expect(texts()).toEqual(['keep me']);
		await expect(
			book.import([
				{ name: 'a.txt', text: 'keep me' },
				{ name: 'b.txt', text: 'new' }
			])
		).resolves.toMatchObject({ added: [{ text: 'new' }], skipped: 1 });
		expect(texts()).toEqual(['keep me', 'new']);
		expect(newNote('x').pinned).toBe(false);
	});
});
