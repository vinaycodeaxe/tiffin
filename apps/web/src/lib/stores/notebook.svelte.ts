import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import {
	importNotes,
	newNote,
	NOTE_LIMITS,
	overLimit,
	sortNotes,
	type Note
} from '@tiffin/tools/lib/notes';
import { notesStore } from '#lib/storage/notes.js';

/** Pause after typing before a note is saved. */
const DELAY = 400;

/** A note to save. `base` is `updated` of the stored version it started from, or null when there is none. */
interface Draft {
	note: Note;
	base: number | null;
}

/** The notepad on screen, for each store. A tab has one store, and a new notebook each time the notepad opens. */
const onScreen = new WeakMap<typeof notesStore, Notebook>();

/** The Private notepad's open note and list. Text is saved as it's typed, and never over another tab's changes. */
export class Notebook {
	#store: typeof notesStore;
	#stored = $state.raw<Note[]>([]);
	/** Notes that couldn't be saved. They stay here while others are opened or deleted, and every save tries again. */
	waiting = $state.raw<Draft[]>([]);
	/** All notes as this tab has them, saved or not. */
	notes = $derived(
		sortNotes([
			...this.#stored.filter((n) => !this.#waits(n.id)),
			...this.waiting.map(({ note }) => ({
				...note,
				pinned: this.#stored.find((n) => n.id === note.id)?.pinned ?? note.pinned
			}))
		])
	);
	openId = $state<string | null>(null);
	text = $state('');
	status = $state<'loading' | 'saved' | 'saving' | 'failed'>('loading');
	problem = $state<UiMessage>('');
	notice = $state<UiMessage>('');

	/** `updated` of the stored version this text started from. Null until the note is first saved. */
	#base: number | null = null;
	/** The open note as it was when it was opened. */
	#draft = newNote();
	#dirty = $state(false);
	#saving = $state(false);
	#timer: ReturnType<typeof setTimeout> | undefined;
	/** How often everything was erased, so a save already on its way doesn't bring a note back. */
	#erased = 0;
	/** Storage steps run one at a time, so a save never overlaps opening another note. */
	#queue: Promise<unknown> = Promise.resolve();

	constructor(store = notesStore) {
		this.#store = store;
	}

	/** Whether the open note has text that isn't saved yet. A blank new note has nothing to save. */
	get typed(): boolean {
		return this.#saving || (this.#dirty && (this.#base !== null || !!this.text.trim()));
	}
	/** Whether closing the page now could lose something. */
	get unsaved(): boolean {
		return this.typed || this.waiting.length > 0;
	}
	/** The stored version of the open note. */
	get open(): Note | null {
		return this.#stored.find((n) => n.id === this.openId) ?? null;
	}

	async load() {
		await this.#run(async () => {
			this.#list(await this.#store.all());
			this.status = 'saved';
		});
	}
	/** Keep up with other tabs while on screen. Returns a function that stops. */
	follow(): () => void {
		onScreen.set(this.#store, this);
		const stop = this.#store.onChange((change) => {
			if (change === 'erased') {
				this.#erased++;
				this.#close();
				this.waiting = [];
				this.#list([]);
			} else void this.#run(() => this.#refresh());
		});
		return () => {
			stop();
			if (onScreen.get(this.#store) === this) onScreen.delete(this.#store);
		};
	}

	/** Show what's stored. Storage works, so its problem is over, unless a note still waits. */
	#list(notes: Note[]) {
		this.#stored = notes;
		if (!this.waiting.length) this.problem = '';
	}
	#waits(id: string | null) {
		return this.waiting.some((d) => d.note.id === id);
	}
	/** The other notes that wait. */
	#others(id: string | null) {
		return this.waiting.filter((d) => d.note.id !== id);
	}
	#close() {
		clearTimeout(this.#timer);
		this.#dirty = false;
		this.openId = null;
		this.text = '';
		this.#base = null;
	}
	#show(note: Note, base: number | null) {
		this.openId = note.id;
		this.text = note.text;
		this.#draft = note;
		this.#base = base;
		this.#dirty = this.#waits(note.id);
		this.status = this.#dirty ? 'failed' : 'saved';
	}
	/** The open note with the text on screen. */
	#current(): Draft {
		const { openId, text } = this;
		const note = { ...(this.open ?? this.#draft), id: openId!, text, updated: Date.now() };
		return { note, base: this.#base };
	}
	#fail() {
		if (this.status === 'loading') this.status = 'failed';
		this.problem = uiLabel(
			'This browser couldn’t save or read notes. Its storage may be full or turned off, as in some private windows. Copy anything you need.'
		);
	}
	#run<T>(step: () => Promise<T>): Promise<T | undefined> {
		const next = this.#queue.then(step).catch(() => {
			this.#fail();
			return undefined;
		});
		this.#queue = next;
		return next;
	}

	/** Take what's typed. If that's more than fits, the note stays as it was, and the reason is returned. */
	edit(text: string): ToolError | null {
		const others = this.notes.filter((n) => n.id !== this.openId);
		// Only a new note can be one too many.
		const spare = this.#base === null ? 0 : NOTE_LIMITS.spare;
		const problem = overLimit([...others, { ...this.#draft, text }], spare);
		if (problem && text.length > this.text.length) return problem;
		this.text = text;
		this.#dirty = true;
		this.status = 'saving';
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.flush(), DELAY);
		return null;
	}

	/** Save now, as before leaving the page. */
	flush(): Promise<unknown> {
		clearTimeout(this.#timer);
		return this.#run(() => this.#save());
	}

	/** Save the open note, then try the others that wait. */
	async #save() {
		const { openId } = this;
		if (this.typed) {
			const draft = this.#current();
			this.#dirty = false;
			this.#saving = true;
			const saved = await this.#put(draft);
			this.#saving = false;
			if (!saved) this.#dirty = true;
			// Typing may have gone on while this was being saved.
			this.status = !saved ? 'failed' : this.#dirty ? 'saving' : 'saved';
		} else {
			if (openId && this.status === 'saving') this.status = 'saved';
			// A new note that was emptied again has nothing left to save.
			if (this.#waits(openId)) {
				this.waiting = this.#others(openId);
				this.#list(this.#stored);
			}
		}
		// Those saved, or erased, in the meantime no longer wait.
		for (const draft of this.#others(this.openId))
			if (this.waiting.includes(draft)) await this.#put(draft);
	}

	/** Save one note. If that fails, it waits. */
	async #put(draft: Draft): Promise<boolean> {
		const { id, text } = draft.note;
		const erased = this.#erased;
		try {
			let saved = await this.#store.save(draft.note, draft.base);
			if (!saved && erased === this.#erased) {
				saved = newNote(text);
				await this.#store.add([saved]);
				this.notice = uiLabel(
					'This note was changed or deleted in another tab, so your version was saved as a separate note.'
				);
			}
			if (erased !== this.#erased) {
				// Everything was erased while this was being saved, and it may have been stored after that.
				if (saved) await this.#store.remove(saved.id);
				this.notice = '';
				return true;
			}
			draft = { note: saved!, base: saved!.updated };
			if (this.openId === id) {
				this.openId = saved!.id;
				this.#base = draft.base;
			}
			const notes = await this.#store.all();
			this.waiting = this.#others(id);
			this.#list(notes);
			return true;
		} catch {
			if (erased === this.#erased) this.waiting = [...this.#others(id), draft];
			this.#fail();
			return false;
		}
	}

	async #refresh() {
		const notes = await this.#store.all();
		this.#list(notes);
		// Unsaved text is compared with storage when it's saved.
		if (!this.openId || this.#dirty || this.#base === null) return;
		const stored = notes.find((n) => n.id === this.openId);
		if (!stored) this.#close();
		else if (stored.updated !== this.#base) this.#show(stored, stored.updated);
	}

	/**
	 * Save the open note, with all that's typed while that runs, or let it wait. Then show something else, in the
	 * same step: a save in between would take the wrong note for its own.
	 */
	async #leave(show: () => void) {
		clearTimeout(this.#timer);
		await this.#run(async () => {
			let text: string;
			do {
				({ text } = this);
				await this.#save();
			} while (this.text !== text);
			show();
		});
	}
	select(id: string) {
		return this.#leave(() => {
			const waiting = this.waiting.find((d) => d.note.id === id);
			const note = waiting?.note ?? this.#stored.find((n) => n.id === id);
			if (note) this.#show(note, waiting ? waiting.base : note.updated);
			this.notice = '';
		});
	}
	/** A blank note, kept only once something is typed in it. */
	create() {
		return this.#leave(() => {
			const note = newNote();
			const problem = overLimit([...this.notes, note]);
			if (problem) this.problem = problem.detail;
			else this.#show(note, null);
			this.notice = '';
		});
	}
	back() {
		return this.#leave(() => this.#close());
	}

	async pin(note: Note) {
		await this.flush();
		await this.#run(async () => {
			await this.#store.pin(note.id, !note.pinned);
			this.#list(await this.#store.all());
		});
	}
	/** Delete the open note. Returns it as it was on screen, so it can be put back, or null if it's still there. */
	async remove(): Promise<Note | null> {
		const asked = this.openId;
		clearTimeout(this.#timer);
		const removed = await this.#run(async () => {
			// Another note may have been opened first.
			if (this.openId !== asked) return null;
			await this.#save();
			const { openId } = this;
			const note = this.typed ? this.#current().note : this.open;
			if (openId && this.#base !== null) await this.#store.remove(openId);
			this.waiting = this.#others(openId);
			this.#close();
			this.#list(this.#stored.filter((n) => n.id !== openId));
			return note;
		});
		return removed ?? null;
	}
	/**
	 * Put a deleted note back, in the notepad on screen now: this one may have been left since. False if it couldn't
	 * be saved and no notepad is there to show it.
	 */
	async restore(note: Note): Promise<boolean> {
		const book = onScreen.get(this.#store) ?? this;
		const saved = await book.#run(() => book.#put({ note, base: null }));
		return saved || onScreen.get(this.#store) === book;
	}
	async removeAll() {
		clearTimeout(this.#timer);
		await this.#run(async () => {
			await this.#store.erase();
			this.#close();
			this.waiting = [];
			this.#list([]);
			this.status = 'saved';
		});
	}

	/**
	 * Add notes from files, all or none. Returns null if they couldn't be stored, and throws a ToolError that says
	 * why a file can't be used.
	 */
	async import(
		files: { name: string; text: string }[]
	): Promise<{ added: Note[]; skipped: number } | null> {
		await this.flush();
		const added: Note[] = [];
		let skipped = 0;
		for (const file of files) {
			const found = importNotes([...this.notes, ...added], file.name, file.text);
			added.push(...found.notes);
			skipped += found.skipped;
		}
		const done = await this.#run(async () => {
			if (added.length) await this.#store.add(added);
			this.#list(await this.#store.all());
			return true;
		});
		return done ? { added, skipped } : null;
	}
}
