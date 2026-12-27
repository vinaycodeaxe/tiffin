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
	type Draft,
	type Held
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
	sample: (like: T) => T;
	/** Loads what they need first, such as a photo. */
	ready?: () => Promise<unknown>;
	read: (work: Record<string, unknown>) => T;
	/** Puts the usual headings and labels in another language. */
	speak: (work: T, to: string) => void;
	/** Whether a photo from a file can be opened. It may be half of one. */
	opens: (photo: string) => Promise<boolean>;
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

/** What's on the page, and what it's compared with. */
interface Shown<T> {
	now: T;
	own: T | undefined;
	shown: string;
	inFile: string;
}

/** What comes back when someone returns from the next page. */
interface Aside<T> extends Shown<T> {
	/** Whether to keep a draft, and the last one written. */
	kept: boolean;
	held: Held | null;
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
	/** Why there's no draft any more, or none at all. */
	notice = $state.raw<UiMessage>('');
	/** The work as it was last saved to a file or opened from one, and as it is in the draft (see `drafted`). */
	private inFile = '';
	private inDraft = '';
	private held: Held | null = null;
	/** The sample before anyone changed it. */
	private shown = '';
	private timer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly rules: Rules<T>) {
		this.now = rules.blank();
		const { kept, held, ...back } = (takeAside(rules.kind) ?? {}) as Partial<Aside<T>>;
		Object.assign(this, back);
		if (back.now) {
			// The last words may not be in the draft yet, and it may have been erased or changed in the meantime.
			if (kept) this.write(held ?? null);
			return;
		}
		let draft: Draft | null;
		try {
			draft = readDraft(rules.kind);
		} catch {
			// Without storage there are no drafts either.
			return;
		}
		try {
			// One without text says nothing about this visit: someone else may be here now.
			if (draft?.text) this.take(draft);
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

	/** Whether nothing on the page would be missed. */
	private get empty() {
		return this.isBlank(this.own ?? this.now) && (!this.own || this.untouched);
	}

	/** What a draft has of this work: nothing of an empty form. */
	private drafted(work: T) {
		return this.isBlank(work) ? '' : this.text(work);
	}

	private isKept(work: T) {
		const text = this.drafted(work);
		return !text || text === this.inFile || text === this.inDraft;
	}

	/** Whether nothing is filled in yet, however the page looks. */
	get blank(): boolean {
		return this.isBlank(this.now);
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

	private state(): Shown<T> {
		const { own, shown, inFile } = this;
		return { now: plain(this.now), own, shown, inFile };
	}

	/** Shows other work, with a way back when `text` says what happened. */
	private replace(now: T, own?: T, text?: UiMessage) {
		const before = this.state();
		this.now = now;
		this.own = own;
		this.removed = undefined;
		this.error = '';
		this.undo = text ? this.back(text, before) : undefined;
	}

	private back(text: UiMessage, to: Shown<T>) {
		const run = () => {
			const { empty } = this;
			const here = this.state();
			Object.assign(this, to);
			this.removed = undefined;
			// What this takes away can come back as well.
			this.undo = empty ? undefined : this.back(uiLabel('Undone.'), here);
		};
		return { text, run };
	}

	async sample() {
		// That takes a moment, and what's chosen or typed meanwhile counts.
		await this.rules.ready?.();
		const from = plain(this.now);
		this.replace(this.rules.sample(from), this.own ?? from);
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
		const { kind, read, opens } = this.rules;
		try {
			const small = file.size <= WORK_MB * 1024 * 1024;
			const now = read(openWork(kind, small ? await file.text() : ''));
			// A draft doesn't make the present work safe: it's about to change too.
			if (now.photo && !(await opens(now.photo))) now.photo = '';
			const { empty } = this;
			this.replace(
				now,
				undefined,
				empty ? undefined : phrase('Opened {name}', { name: file.name })
			);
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
		if (this.draft === 'off' || this.own) return;
		if (this.draft === 'saved' && this.drafted(this.now) === this.inDraft) return;
		clearTimeout(this.timer);
		this.draft = 'saving';
		this.timer = setTimeout(() => this.flush(), 400);
	}

	/** `replace` asks whether this work may take the place of another draft. */
	keepDraft(on: boolean, replace: () => boolean) {
		this.notice = this.error = '';
		clearTimeout(this.timer);
		try {
			if (!on) {
				removeDraft(this.rules.kind);
				return this.off();
			}
			const other = readDraft(this.rules.kind);
			// An empty one is another tab's too, and goes on with what's here.
			if (!other?.text) return this.write(other);
			// Kept in another tab since this page opened. With nothing here to lose, it opens as on a new visit.
			if (this.empty || (!this.own && other.text === this.text(this.now))) return this.take(other);
			if (!replace()) return this.off();
			removeDraft(this.rules.kind);
			this.write(null);
		} catch (e) {
			this.fail(e);
		}
	}

	/** Goes on with a draft, or starts one. */
	private write(held: Held | null) {
		this.held = held;
		this.draft = 'saving';
		this.flush();
	}

	/** Writes the draft now, as when the page is about to go. */
	flush() {
		clearTimeout(this.timer);
		if (this.draft !== 'saving') return;
		const text = this.drafted(this.own ?? this.now);
		try {
			const held = writeDraft(this.rules.kind, text, this.held);
			if (!held) return this.stop();
			this.held = held;
			this.inDraft = text;
			this.draft = 'saved';
			this.error = '';
		} catch (e) {
			this.fail(e);
		}
	}

	private take({ line, mark, text }: Draft) {
		const { kind, read } = this.rules;
		if (text) {
			this.now = read(openWork(kind, text));
			this.own = this.removed = this.undo = undefined;
		}
		this.held = { line, mark };
		this.inDraft = this.drafted(this.now);
		this.draft = 'saved';
	}

	private off() {
		clearTimeout(this.timer);
		this.draft = 'off';
		this.held = null;
		this.inDraft = '';
	}

	private fail(error: unknown) {
		if (this.held) {
			this.draft = 'failed';
			this.error = say(error);
			return;
		}
		// There's no draft yet, so none can be erased either. It isn't tried again unasked.
		this.off();
		this.notice = say(error);
	}

	/** Another tab has changed or deleted the draft. */
	private stop() {
		this.off();
		this.notice = readDraft(this.rules.kind)?.text
			? uiLabel('The draft was changed in another tab, so this one is no longer kept.')
			: uiLabel('The draft was deleted in another tab, so this one is no longer kept.');
	}

	/** Follows another tab that goes on with the same draft, unless something typed here would be lost. */
	onstorage(event: StorageEvent) {
		if (this.draft === 'off' || !isDraft(this.rules.kind, event)) return;
		const draft = readDraft(this.rules.kind);
		if (draft?.mark === this.held?.mark) return;
		const text = this.drafted(this.now);
		// Clearing the form there doesn't clear it here.
		if (
			draft?.line !== this.held?.line ||
			this.own ||
			text !== this.inDraft ||
			(text && !draft?.text)
		)
			return this.stop();
		try {
			this.take(draft!);
		} catch {
			this.stop();
		}
	}

	/** Keeps everything in memory for coming back from the next page. */
	setAside() {
		this.flush();
		const { held, draft } = this;
		setAside(this.rules.kind, {
			...this.state(),
			kept: draft !== 'off',
			held
		} satisfies Aside<T>);
	}

	/** The next page didn't open after all. */
	stay() {
		takeAside(this.rules.kind);
	}
}

const say = (error: unknown): UiMessage =>
	error instanceof ToolError
		? error.description
		: uiLabel('Could not read this file. Try exporting a new copy from the original app.');
