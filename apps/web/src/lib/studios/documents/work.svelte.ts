import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import type { DocumentColour, DocumentPaper } from '@tiffin/tools/lib/document-text';
import { openWork, saveWork, WORK_MB, type WorkKind } from '@tiffin/tools/lib/work-file';
import {
	isDraft,
	readDraft,
	removeDraft,
	setAside,
	takeAside,
	writeDraft,
	type Draft
} from '#lib/stores/form-drafts.js';

/** What a resume and a biodata have in common. */
export interface Form {
	photo: string;
	design: string;
	colour: DocumentColour;
	paper: DocumentPaper;
	language: string;
	onePage: boolean;
}

export interface Rules<T extends Form> {
	kind: WorkKind;
	/** An empty form in the design and language of this one, or a new one. */
	blank: (like?: T) => T;
	/** Made-up details in that design and language. */
	sample: (like: T) => T | Promise<T>;
	read: (work: Record<string, unknown>) => T;
	/** Puts the usual headings and labels in another language. */
	speak: (work: T, to: string) => void;
}

/** A copy without what Svelte adds to follow changes. */
export function plain<T>(work: T): T {
	const copy: unknown = $state.snapshot(work);
	return copy as T;
}

interface Removed {
	list: unknown[];
	at: number;
	item: unknown;
	name: string;
}

/** What comes back when someone returns from the next page. */
interface Aside<T> {
	now: T;
	own?: T;
	shown: string;
	inFile: string;
	mark: string | null;
}

/**
 * The form someone fills in, with a sample over it, a way to take changes back and a draft in this browser. What's only
 * in this tab is `unsaved`, and leaving then asks first.
 */
export class Work<T extends Form> {
	now = $state() as T;
	/** The person's own work, while a sample is shown in its place. */
	own = $state.raw<T>();
	/** The last thing done to all of it, and how to take that back. */
	undo = $state.raw<{ text: UiMessage; run: () => void }>();
	/** What was just taken out of a list. The list shows where it was. */
	removed = $state.raw<Removed>();
	error = $state.raw<UiMessage>('');
	draft = $state.raw<'off' | 'saving' | 'saved' | 'failed'>('off');
	/** Why the draft stopped, when that was in another tab. */
	notice = $state.raw<UiMessage>('');
	/** The work as it was last saved to a file or opened from one, and as it is in the draft. */
	private inFile = '';
	private inDraft = '';
	private mark: string | null = null;
	/** The sample before anyone changed it. */
	private shown = '';
	private timer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly rules: Rules<T>) {
		this.now = rules.blank();
		const { mark, ...back } = (takeAside(rules.kind) ?? {}) as Partial<Aside<T>>;
		Object.assign(this, back);
		try {
			const draft = readDraft(rules.kind);
			if (!draft) return;
			if (!back.now) this.take(draft);
			else if (draft.mark === mark) {
				this.draft = 'saved';
				this.mark = mark;
				this.inDraft = this.text(this.own ?? this.now);
			}
		} catch (e) {
			this.error = say(e);
		}
	}

	private text(work: T) {
		return saveWork(this.rules.kind, plain(work));
	}

	/** What was filled in, apart from how it looks. */
	private typed(work: T) {
		const { blank } = this.rules;
		const { design, colour, paper, language, onePage } = blank();
		return this.text({ ...work, design, colour, paper, language, onePage });
	}

	private isBlank(work: T) {
		return this.typed(work) === this.typed(this.rules.blank(work));
	}

	private isKept(work: T) {
		const text = this.text(work);
		return this.isBlank(work) || text === this.inFile || text === this.inDraft;
	}

	get sampled(): boolean {
		return !!this.own;
	}

	/** Whether the page still shows the sample as it was. */
	get untouched() {
		return !!this.own && this.typed(this.now) === this.shown;
	}

	/** Whether leaving now would lose something. */
	get unsaved(): boolean {
		return this.own ? !this.isKept(this.own) || !this.untouched : !this.isKept(this.now);
	}

	/** Shows other work, with a way back when `text` says what happened. */
	private replace(now: T, own?: T, text?: UiMessage) {
		const before = {
			now: plain(this.now),
			own: this.own,
			shown: this.shown,
			inFile: this.inFile
		};
		this.now = now;
		this.own = own;
		this.removed = undefined;
		this.error = '';
		this.undo = text
			? {
					text,
					run: () => {
						Object.assign(this, before);
						this.undo = this.removed = undefined;
					}
				}
			: undefined;
	}

	async sample() {
		const from = plain(this.now);
		const own = this.own ?? from;
		this.replace(await this.rules.sample(from), own);
		this.shown = this.typed(this.now);
	}

	/** Another language, for the person's own work too while a sample stands in its place. */
	speak(to: string) {
		const { speak } = this.rules;
		const { untouched } = this;
		if (this.own) {
			const own = structuredClone(this.own);
			speak(own, to);
			this.own = own;
		}
		speak(this.now, to);
		if (untouched) this.shown = this.typed(this.now);
	}

	/** Back to the person's own text, in the design they chose with the sample. */
	clearSample() {
		if (!this.own) return;
		const { design, colour, paper, onePage } = this.now;
		const own = { ...this.own, design, colour, paper, onePage };
		this.replace(own, undefined, this.untouched ? undefined : uiLabel('Cleared'));
	}

	clear() {
		this.replace(this.rules.blank(this.now), undefined, uiLabel('Cleared'));
	}

	async open(file: File) {
		const { kind, read } = this.rules;
		try {
			const small = file.size <= WORK_MB * 1024 * 1024;
			const now = read(openWork(kind, small ? await file.text() : ''));
			const safe = this.own ? this.untouched && this.isKept(this.own) : this.isKept(this.now);
			this.replace(now, undefined, safe ? undefined : phrase('Opened {name}', { name: file.name }));
			this.inFile = this.text(this.now);
		} catch (e) {
			this.error = say(e);
		}
	}

	/** The work for a file. */
	file(): string {
		return (this.inFile = this.text(this.now));
	}

	/** Takes something out of a list, with a way to bring it back in its place. */
	remove(list: unknown[], at: number, name: string) {
		const [item] = list.splice(at, 1);
		this.removed = { list, at, item, name };
	}

	restore() {
		if (!this.removed) return;
		const { list, at, item } = this.removed;
		list.splice(Math.min(at, list.length), 0, item);
		this.removed = undefined;
	}

	/** To call after every change. A sample that's typed over becomes the person's own work, unless they had some. */
	changed() {
		if (this.own && !this.untouched && this.isBlank(this.own)) this.own = undefined;
		if (this.draft === 'off' || this.own || this.text(this.now) === this.inDraft) return;
		clearTimeout(this.timer);
		this.draft = 'saving';
		this.timer = setTimeout(() => this.flush(), 400);
	}

	keepDraft(on: boolean) {
		this.notice = this.error = '';
		clearTimeout(this.timer);
		try {
			if (on) {
				// What another tab kept meanwhile gives way: this one was asked for last.
				this.mark = readDraft(this.rules.kind)?.mark ?? null;
				this.draft = 'saving';
				this.flush();
			} else {
				removeDraft(this.rules.kind);
				this.off();
			}
		} catch (e) {
			this.fail(e);
		}
	}

	/** Writes the draft now, as when the page is about to go. */
	flush() {
		clearTimeout(this.timer);
		if (this.draft !== 'saving') return;
		const work = this.own ?? this.now;
		const text = this.text(work);
		try {
			const mark = writeDraft(this.rules.kind, this.isBlank(work) ? null : text, this.mark);
			if (mark === undefined) return this.stop();
			this.mark = mark;
			this.inDraft = text;
			this.draft = 'saved';
			this.error = '';
		} catch (e) {
			this.fail(e);
		}
	}

	private take(draft: Draft) {
		const { kind, read } = this.rules;
		this.now = read(openWork(kind, draft.text));
		this.mark = draft.mark;
		this.inDraft = this.text(this.now);
		this.draft = 'saved';
		this.removed = this.undo = undefined;
	}

	private off() {
		clearTimeout(this.timer);
		this.draft = 'off';
		this.mark = null;
		this.inDraft = '';
	}

	private fail(error: unknown) {
		this.draft = 'failed';
		this.error = say(error);
	}

	/** Another tab has changed or deleted the draft. */
	private stop() {
		this.off();
		this.notice = readDraft(this.rules.kind)
			? uiLabel('The draft was changed in another tab, so this one is no longer kept.')
			: uiLabel('The draft was deleted in another tab, so this one is no longer kept.');
	}

	/** Follows another tab, unless something typed here would be lost. */
	onstorage(event: StorageEvent) {
		if (this.draft === 'off' || !isDraft(this.rules.kind, event)) return;
		const draft = readDraft(this.rules.kind);
		if ((draft?.mark ?? null) === this.mark) return;
		if (!draft || this.own || this.text(this.now) !== this.inDraft) return this.stop();
		try {
			this.take(draft);
		} catch {
			this.stop();
		}
	}

	/** Keeps everything in memory for coming back from the next page. */
	setAside() {
		this.flush();
		const { own, shown, inFile, mark } = this;
		setAside(this.rules.kind, {
			now: plain(this.now),
			own,
			shown,
			inFile,
			mark
		} satisfies Aside<T>);
	}
}

const say = (error: unknown): UiMessage =>
	error instanceof ToolError
		? error.description
		: uiLabel('Could not read this file. Try exporting a new copy from the original app.');
