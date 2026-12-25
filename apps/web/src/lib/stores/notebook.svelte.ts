import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { importNotes, newNote, overLimit, sortNotes, type Note } from '@tiffin/tools/lib/notes';
import { notesStore } from '#lib/storage/notes.js';

/** Pause after typing before a note is saved. */
const DELAY = 400;

/** The Private notepad's open note and list. Text is saved as it's typed, and never over another tab's changes. */
export class Notebook {
	#store: typeof notesStore;
	notes = $state.raw<Note[]>([]);
	openId = $state<string | null>(null);
	text = $state('');
	status = $state<'loading' | 'saved' | 'saving' | 'failed'>('loading');
	problem = $state<UiMessage>('');
	notice = $state<UiMessage>('');

	/** `updated` of the stored version this text started from. Null until the note is first saved. */
	#base: number | null = null;
	#draft = newNote();
	#dirty = $state(false);
	#timer: ReturnType<typeof setTimeout> | undefined;
	/** How often everything was erased, so a save already on its way doesn't bring a note back. */
	#erased = 0;
	/** Storage steps run one at a time, so a save never overlaps opening another note. */
	#queue: Promise<unknown> = Promise.resolve();

	constructor(store = notesStore) {
		this.#store = store;
	}

	get unsaved(): boolean {
		return this.#dirty && (this.#base !== null || !!this.text.trim());
	}
	get open(): Note | null {
		return this.notes.find((n) => n.id === this.openId) ?? null;
	}

	async load() {
		await this.#run(async () => {
			this.#list(await this.#store.all());
			this.status = 'saved';
		});
	}
	/** Keep up with other tabs. Returns a function that stops. */
	follow(): () => void {
		return this.#store.onChange((change) => {
			if (change === 'erased') {
				this.#erased++;
				this.#close();
				this.notes = [];
			} else void this.#run(() => this.#refresh());
		});
	}

	#list(notes: Note[]) {
		this.notes = sortNotes(notes);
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
		this.#base = base;
		this.#dirty = false;
	}
	#run<T>(step: () => Promise<T>): Promise<T | undefined> {
		const next = this.#queue.then(step).catch((error: unknown) => {
			this.status = 'failed';
			this.problem =
				error instanceof ToolError
					? error.detail
					: uiLabel(
							'This browser couldn’t save or read notes. Its storage may be full or turned off, as in some private windows. Copy anything you need.'
						);
			return undefined;
		});
		this.#queue = next;
		return next;
	}

	edit(text: string) {
		this.text = text;
		this.#dirty = true;
		this.status = 'saving';
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.flush(), DELAY);
	}

	/** Save now: before leaving the page, or opening another note. */
	flush(): Promise<unknown> {
		clearTimeout(this.#timer);
		return this.#run(() => this.#save());
	}

	async #save() {
		const id = this.openId;
		if (!id || !this.unsaved) {
			if (id && this.status === 'saving') this.status = 'saved';
			return;
		}
		const { text } = this;
		const base = this.#base;
		const note: Note = { ...(this.open ?? this.#draft), id, text, updated: Date.now() };
		const problem = overLimit([...this.notes.filter((n) => n.id !== id), note]);
		if (problem) throw problem;
		const erased = this.#erased;
		this.#dirty = false;
		try {
			let saved = await this.#store.save(note, base);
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
				return;
			}
			this.#base = saved!.updated;
			this.openId = saved!.id;
			this.#list(await this.#store.all());
			this.problem = '';
			// Typing may have gone on while this was being saved.
			this.status = this.#dirty ? 'saving' : 'saved';
		} catch (error) {
			this.#dirty = true;
			throw error;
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

	async select(id: string) {
		await this.flush();
		if (this.unsaved) return;
		const note = this.notes.find((n) => n.id === id);
		if (note) this.#show(note, note.updated);
		this.notice = '';
	}
	/** A blank note, kept only once something is typed in it. */
	async create() {
		await this.flush();
		if (this.unsaved) return;
		this.#draft = newNote();
		this.#show(this.#draft, null);
		this.notice = '';
	}
	async back() {
		await this.flush();
		if (!this.unsaved) this.#close();
	}

	async pin(note: Note) {
		await this.flush();
		await this.#run(async () => {
			await this.#store.pin(note.id, !note.pinned);
			this.#list(await this.#store.all());
		});
	}
	/** Delete the open note. Returns it, so it can be put back. */
	async remove(): Promise<Note | null> {
		await this.flush();
		const note = this.open;
		await this.#run(async () => {
			if (note) await this.#store.remove(note.id);
			this.#close();
			this.#list(await this.#store.all());
		});
		return note;
	}
	async restore(note: Note) {
		await this.#run(async () => {
			await this.#store.add([note]);
			this.#list(await this.#store.all());
		});
	}
	async removeAll() {
		clearTimeout(this.#timer);
		await this.#run(async () => {
			await this.#store.erase();
			this.#close();
			this.notes = [];
			this.status = 'saved';
			this.problem = '';
		});
	}

	/** Add notes from files, all or none. Throws a ToolError that says why a file can't be used. */
	async import(
		files: { name: string; text: string }[]
	): Promise<{ added: Note[]; skipped: number }> {
		await this.flush();
		const added: Note[] = [];
		let skipped = 0;
		for (const file of files) {
			const found = importNotes([...this.notes, ...added], file.name, file.text);
			added.push(...found.notes);
			skipped += found.skipped;
		}
		await this.#run(async () => {
			if (added.length) await this.#store.add(added);
			this.#list(await this.#store.all());
		});
		return { added, skipped };
	}
}
