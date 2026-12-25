import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { newNote, NOTE_LIMITS, type Note } from '@tiffin/tools/lib/notes';
import type { notesStore } from '#lib/storage/notes.js';
import { Notebook } from './notebook.svelte.js';

/** One browser's saved notes, shared by as many tabs as a test opens. Playwright covers the real database. */
function browser() {
	const saved = new Map<string, Note>();
	const tabs = new Set<(change: 'changed' | 'erased') => void>();
	/** How each notepad is left for another page, and how one is opened again in that tab. */
	const visits = new Map<Notebook, { stop: () => void; open: () => Notebook }>();
	let broken = false;
	/** No room for new text, though notes can still be read and deleted. */
	let full = false;
	/** Holds the next save open, to act while it's running. */
	let gate: Promise<void> | null = null;
	const tab = () => {
		let own: ((change: 'changed' | 'erased') => void) | null = null;
		const tell = (change: 'changed' | 'erased') => {
			for (const listener of tabs) if (listener !== own) listener(change);
		};
		const step = async <T>(use: () => T): Promise<T> => {
			await gate;
			if (broken) throw new DOMException('off', 'UnknownError');
			return use();
		};
		const write = <T>(use: () => T) =>
			step(() => {
				if (full) throw new DOMException('full', 'QuotaExceededError');
				return use();
			});
		const store: typeof notesStore = {
			all: () => step(() => [...saved.values()]),
			save: (note, base) =>
				write(() => {
					if ((saved.get(note.id)?.updated ?? null) !== base) return null;
					const written = { ...note, updated: Math.max(note.updated, (base ?? 0) + 1) };
					saved.set(note.id, written);
					tell('changed');
					return written;
				}),
			add: (notes) =>
				write(() => {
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
		const open = () => {
			const book = new Notebook(store);
			visits.set(book, { stop: book.follow(), open });
			return book;
		};
		return open();
	};
	return {
		saved,
		tab,
		leave: (book: Notebook) => visits.get(book)!.stop(),
		reopen: (book: Notebook) => visits.get(book)!.open(),
		texts: () => [...saved.values()].map((n) => n.text).sort(),
		fail: (on: boolean) => (broken = on),
		fill: (on: boolean) => (full = on),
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
const id = (book: Notebook, text: string) => book.notes.find((n) => n.text === text)!.id;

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
		// Closing the tab now could still lose it.
		expect(book.unsaved).toBe(true);
		book.edit('one two');
		release();
		await settle();
		expect(book.text).toBe('one two');
		expect(texts()).toEqual(['one two']);
	});

	it('saves the open note before showing another', async () => {
		const { tab, texts, hold } = browser();
		const book = tab();
		await book.create();
		book.edit('first');
		await book.create();
		book.edit('second');
		await book.select(id(book, 'first'));
		expect(book.text).toBe('first');
		expect(texts()).toEqual(['first', 'second']);

		// Even what's typed while that save runs.
		book.edit('first, longer');
		const release = hold();
		const opening = book.select(id(book, 'second'));
		await vi.advanceTimersByTimeAsync(0);
		book.edit('first, longer still');
		void book.flush();
		release();
		await opening;
		expect(book.text).toBe('second');
		book.edit('second, longer');
		await settle();
		expect(texts()).toEqual(['first, longer still', 'second, longer']);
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
		const { tab, texts, hold, fill } = browser();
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

		// Nor one that was waiting for room.
		fill(true);
		await two.create();
		two.edit('a secret that did not fit');
		await two.back();
		expect(two.waiting).toHaveLength(1);
		await one.removeAll();
		fill(false);
		await two.flush();
		expect(texts()).toEqual([]);
		expect(two).toMatchObject({ notes: [], waiting: [], problem: '', unsaved: false });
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
		fail(false);
		book.edit('important, and more!');
		await settle();
		expect(texts()).toEqual(['important, and more!']);
		expect(book).toMatchObject({ status: 'saved', problem: '', unsaved: false });
	});

	it('lets other notes be opened, exported and deleted while one can’t be saved', async () => {
		const { tab, texts, fill } = browser();
		const book = tab();
		for (const text of ['first', 'second']) {
			await book.create();
			book.edit(text);
			await settle();
		}
		fill(true);
		await book.create();
		book.edit('precious');
		await settle();
		book.edit('precious, and more');
		await book.select(id(book, 'first'));
		expect(book).toMatchObject({ text: 'first', status: 'saved', unsaved: true });
		expect(book.problem).toBeTruthy();
		// Every export has it, and so has the list.
		expect(book.notes.map((n) => n.text).sort()).toEqual(['first', 'precious, and more', 'second']);
		await book.select(id(book, 'precious, and more'));
		expect(book).toMatchObject({ text: 'precious, and more', status: 'failed' });

		// Deleting another makes room, and then it saves itself.
		await book.select(id(book, 'second'));
		expect((await book.remove())?.text).toBe('second');
		fill(false);
		await book.back();
		expect(texts()).toEqual(['first', 'precious, and more']);
		expect(book).toMatchObject({ waiting: [], problem: '', unsaved: false });
	});

	it('says a note is deleted only when it is, and puts back what was on screen', async () => {
		const { tab, texts, fail, fill } = browser();
		const book = tab();
		await book.create();
		book.edit('stored');
		await settle();
		fail(true);
		expect(await book.remove()).toBeNull();
		expect(book).toMatchObject({ text: 'stored', notes: [{ text: 'stored' }] });
		expect(book.problem).toBeTruthy();
		fail(false);

		// Text that never reached storage comes back too, even if it still can't be saved.
		fill(true);
		book.edit('stored, then changed');
		const changed = await book.remove();
		expect(texts()).toEqual([]);
		expect(book).toMatchObject({ notes: [], openId: null, unsaved: false });
		await book.restore(changed!);
		expect(book).toMatchObject({ notes: [{ text: 'stored, then changed' }], unsaved: true });
		fill(false);
		await book.flush();
		expect(texts()).toEqual(['stored, then changed']);
	});

	it('puts a deleted note back in the notepad open now, or says that it couldn’t', async () => {
		const { tab, leave, reopen, fill, texts } = browser();
		const first = tab();
		await first.load();
		await first.create();
		first.edit('wanted after all');
		await settle();
		const note = (await first.remove())!;
		leave(first);
		const second = reopen(first);
		await second.load();
		await first.restore(note);
		expect(second.notes.map((n) => n.text)).toEqual(['wanted after all']);

		// Without room it waits in the open notepad, which says so. Elsewhere nothing would show it.
		await second.select(note.id);
		await second.remove();
		fill(true);
		expect(await first.restore(note)).toBe(true);
		expect(second.waiting.map((d) => d.note.text)).toEqual(['wanted after all']);
		expect(second.problem).toBeTruthy();
		leave(second);
		expect(await first.restore(note)).toBe(false);
		fill(false);
		expect(await first.restore(note)).toBe(true);
		expect(texts()).toEqual(['wanted after all']);
	});

	it('refuses text beyond the limits instead of leaving it unsaved', async () => {
		const { tab, saved } = browser();
		for (let i = 0; i < NOTE_LIMITS.notes; i++) {
			const note = newNote(`note ${i}`);
			saved.set(note.id, note);
		}
		const book = tab();
		await book.load();
		await book.select(id(book, 'note 7'));
		await book.create();
		expect(book).toMatchObject({ text: 'note 7', unsaved: false });
		expect(renderMessage(book.problem)).toContain('500 notes');
		expect(book.edit('x'.repeat(NOTE_LIMITS.chars + 1))).toBeTruthy();
		expect(book).toMatchObject({ text: 'note 7', unsaved: false });

		// Undo can bring back one more than fits. The others still save.
		const deleted = await book.remove();
		await book.create();
		book.edit('one more');
		await settle();
		await book.restore(deleted!);
		expect(saved.size).toBe(NOTE_LIMITS.notes + 1);
		await book.select(id(book, 'note 8'));
		expect(book.edit('note 8, longer')).toBeNull();
		await settle();
		expect(book).toMatchObject({ status: 'saved', unsaved: false });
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
