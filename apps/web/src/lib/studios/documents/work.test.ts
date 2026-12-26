import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderMessage } from '@tiffin/core';
import {
	blankResume,
	readResume,
	resumeHeadings,
	sampleResume,
	translateHeadings,
	type Resume
} from '@tiffin/tools/lib/resume';
import { removeDraft, savedDrafts, takeAside } from '#lib/stores/form-drafts.js';
import { Work } from './work.svelte.js';

const open = () =>
	new Work<Resume>({
		kind: 'resume',
		blank: (like) => {
			const { design, colour, language } = like ?? blankResume();
			const headings = language === 'hi' ? resumeHeadings.hi : resumeHeadings.en;
			return { ...blankResume('a4', language, headings), design, colour };
		},
		sample: sampleResume,
		// As slow as drawing the photo of a biodata's sample.
		ready: () => Promise.resolve(),
		read: readResume,
		speak: (resume, to) => {
			const [from, into] = to === 'hi' ? (['en', 'hi'] as const) : (['hi', 'en'] as const);
			translateHeadings(resume.sections, resumeHeadings[from], resumeHeadings[into]);
			resume.language = to;
		},
		opens: (photo) => Promise.resolve(!photo.includes('half'))
	});
/** For drafts that take no other's place. */
const never = () => {
	throw new Error('Asked for nothing');
};
const file = (text: string, name = 'work.json') => new File([text], name);
/** What the page does after every change. */
const type = (work: Work<Resume>, name: string) => {
	work.now.name = name;
	work.changed();
};
/** Tells the other tab about this one's writing, as a browser does. */
const tell = (work: Work<Resume>, key: string | null = 'tiffin:draft:resume') =>
	work.onstorage({ key } as StorageEvent);

let full = false;
let blocked = false;
beforeEach(() => {
	const kept = new Map<string, string>();
	full = blocked = false;
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => {
			if (blocked) throw new DOMException('no', 'SecurityError');
			return kept.get(key) ?? null;
		},
		removeItem: (key: string) => kept.delete(key),
		setItem: (key: string, value: string) => {
			if (full) throw new DOMException('full', 'QuotaExceededError');
			kept.set(key, value);
		}
	});
	vi.stubGlobal('addEventListener', () => {});
	vi.stubGlobal('removeEventListener', () => {});
	takeAside('resume');
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('asks before leaving only when something typed is nowhere else', async () => {
	const work = open();
	expect(work.unsaved).toBe(false);
	// Looks alone are no work.
	work.now.design = 'classic';
	expect(work.unsaved).toBe(false);
	type(work, 'Asha');
	expect(work.unsaved).toBe(true);
	const saved = work.file();
	expect(work.unsaved).toBe(false);
	type(work, 'Asha Verma');
	expect(work.unsaved).toBe(true);

	const other = open();
	await other.open(file(saved));
	expect([other.now.name, other.now.design, other.unsaved]).toEqual(['Asha', 'classic', false]);
	// Nothing was typed there before, so there's nothing to undo.
	expect(other.undo).toBeUndefined();
});

it('brings back the person’s own text after a sample, in the design chosen with it', async () => {
	const work = open();
	type(work, 'Ravi');
	await work.sample();
	expect([work.now.name, work.sampled, work.unsaved]).toEqual(['Asha Verma', true, true]);
	work.now.colour = 'green';
	work.clearSample();
	expect([work.now.name, work.now.colour, work.sampled]).toEqual(['Ravi', 'green', false]);
	expect(work.undo).toBeUndefined();

	// Changes to the sample can be taken back too, even when it stands before the person's own text.
	await work.sample();
	type(work, 'Someone else');
	expect(work.sampled).toBe(true);
	work.clearSample();
	expect(work.now.name).toBe('Ravi');
	work.undo!.run();
	expect([work.now.name, work.sampled]).toEqual(['Someone else', true]);
	work.clearSample();
	expect(work.now.name).toBe('Ravi');
});

it('keeps what’s chosen and typed while a sample is on its way', async () => {
	const work = open();
	const sample = work.sample();
	work.speak('hi');
	Object.assign(work.now, { paper: 'letter', design: 'columns' });
	type(work, 'Ravi');
	await sample;
	const { name, paper, design } = work.now;
	expect([name, paper, design]).toEqual(['Asha Verma', 'letter', 'columns']);
	work.clearSample();
	expect([work.now.name, work.now.paper, work.now.language]).toEqual(['Ravi', 'letter', 'hi']);
});

it('makes a sample the person’s own work once they type over it in an empty form', async () => {
	const work = open();
	await work.sample();
	expect(work.unsaved).toBe(false);
	work.now.design = 'columns';
	work.changed();
	expect(work.sampled).toBe(true);
	type(work, 'Ravi');
	expect([work.sampled, work.unsaved]).toEqual([false, true]);
	work.clear();
	expect([work.now.name, work.now.design, work.unsaved]).toEqual(['', 'columns', false]);
	work.undo!.run();
	expect(work.now.name).toBe('Ravi');
});

it('changes the language under a sample too, without taking the sample for the person’s own text', async () => {
	const work = open();
	await work.sample();
	work.speak('hi');
	work.changed();
	expect([work.sampled, work.unsaved, work.now.sections[0]!.heading]).toEqual([
		true,
		false,
		'संक्षिप्त परिचय'
	]);
	const again = work.sample();
	work.changed();
	await again;
	work.clearSample();
	const { name, language, sections } = work.now;
	expect([name, language, sections[0]!.heading, sections[0]!.text]).toEqual([
		'',
		'hi',
		'संक्षिप्त परिचय',
		''
	]);
});

it('goes back and forth between both texts when a step is taken back', () => {
	const work = open();
	type(work, 'Asha');
	work.clear();
	type(work, 'Ravi');
	work.undo!.run();
	expect(work.now.name).toBe('Asha');
	work.undo!.run();
	expect(work.now.name).toBe('Ravi');
	work.undo!.run();
	expect(work.now.name).toBe('Asha');
});

it('puts removed parts back where they were', () => {
	const work = open();
	const headings = () => work.now.sections.map((s) => s.heading);
	const before = headings();
	work.remove(work.now.sections, 2, 'Education');
	expect(headings()).not.toContain('Education');
	expect(work.removed?.name).toBe('Education');
	work.restore();
	expect(headings()).toEqual(before);
	work.remove(work.now.sections, before.length - 1, 'Languages');
	work.now.sections.splice(0, 3);
	work.restore();
	expect(headings()).toEqual(before.slice(3));
});

it('refuses a file it can’t use, and keeps what’s there', async () => {
	const work = open();
	type(work, 'Asha');
	for (const text of ['no', '{"tiffin":"biodata","version":1,"work":{}}', 'x'.repeat(5_000_000)]) {
		await work.open(file(text));
		expect(work.error, text.slice(0, 20)).toBeTruthy();
		expect(work.now.name).toBe('Asha');
	}
	await work.open(file('{"tiffin":"resume","version":1,"work":{"name":"Ravi"}}', 'ravi.json'));
	expect([work.now.name, work.error]).toEqual(['Ravi', '']);
	work.undo!.run();
	expect(work.now.name).toBe('Asha');
});

it('keeps a draft only once asked, and never an empty form or a sample', async () => {
	const work = open();
	type(work, 'Asha');
	vi.runAllTimers();
	expect(savedDrafts()).toEqual([]);

	work.keepDraft(true, never);
	expect([work.draft, work.unsaved]).toEqual(['saved', false]);
	type(work, 'Asha Verma');
	expect(work.draft).toBe('saving');
	vi.runAllTimers();
	expect(open().now.name).toBe('Asha Verma');

	type(work, 'Ravi');
	await work.sample();
	work.changed();
	vi.runAllTimers();
	expect(open().now.name).toBe('Ravi');
	work.clearSample();
	work.changed();

	work.clear();
	work.changed();
	vi.runAllTimers();
	expect(savedDrafts()).toEqual([]);
	work.undo!.run();
	work.changed();
	vi.runAllTimers();
	expect(open().now.name).toBe('Ravi');
	work.keepDraft(false, never);
	expect([savedDrafts(), work.unsaved]).toEqual([[], true]);
});

it('never overwrites or brings back a draft that another tab changed or erased', () => {
	const mine = open();
	type(mine, 'First');
	mine.keepDraft(true, never);
	const other = open();
	expect([other.now.name, other.draft]).toEqual(['First', 'saved']);

	// The other tab has nothing of its own to lose, so it follows.
	type(mine, 'Second');
	vi.runAllTimers();
	tell(other);
	expect([other.now.name, other.draft]).toEqual(['Second', 'saved']);

	// Both changed it: this one was later, and leaves the other's draft alone.
	type(mine, 'Third');
	type(other, 'Mine');
	mine.flush();
	tell(other);
	expect([other.now.name, other.draft, other.unsaved]).toEqual(['Mine', 'off', true]);
	expect(String(other.notice)).toContain('changed in another tab');
	vi.runAllTimers();
	expect(open().now.name).toBe('Third');

	// “Erase everything” elsewhere, also when the news of it comes late.
	type(mine, 'Fourth');
	removeDraft();
	vi.runAllTimers();
	expect([savedDrafts(), mine.draft, mine.now.name]).toEqual([[], 'off', 'Fourth']);
	expect(String(mine.notice)).toContain('deleted in another tab');
	tell(mine, null);
	expect(savedDrafts()).toEqual([]);
});

it('can bring back work that opening a file replaced, in the draft too', async () => {
	const work = open();
	type(work, 'Asha');
	work.keepDraft(true, never);
	await work.open(file('{"tiffin":"resume","version":1,"work":{"name":"Ravi"}}'));
	work.changed();
	vi.runAllTimers();
	expect(open().now.name).toBe('Ravi');
	work.undo!.run();
	work.changed();
	vi.runAllTimers();
	expect(open().now.name).toBe('Asha');
});

it('asks before a draft takes the place of another tab’s, which then keeps its text', () => {
	const [mine, other, third] = [open(), open(), open()];
	type(mine, 'Asha');
	mine.keepDraft(true, never);
	type(other, 'Ravi');
	other.keepDraft(true, () => false);
	expect([other.draft, open().now.name]).toEqual(['off', 'Asha']);
	other.keepDraft(true, () => true);
	expect([other.draft, open().now.name]).toEqual(['saved', 'Ravi']);
	// It isn't the same work, so this tab doesn't follow.
	tell(mine);
	expect([mine.now.name, mine.draft, mine.unsaved]).toEqual(['Asha', 'off', true]);
	// An empty form has nothing to lose, so it opens the draft that's there.
	third.keepDraft(true, never);
	expect([third.now.name, third.draft]).toEqual(['Ravi', 'saved']);
});

it('works without browser storage, and says so when a draft is asked for', () => {
	blocked = true;
	const work = open();
	expect(work.error).toBe('');
	type(work, 'Asha');
	work.keepDraft(true, never);
	expect([work.draft, work.unsaved]).toEqual(['off', true]);
	expect(renderMessage(work.notice)).toContain('Storage unavailable');
});

it('says when there is no room for a draft, and tries again only for one that has begun', () => {
	const work = open();
	type(work, 'Asha');
	full = true;
	work.keepDraft(true, never);
	expect([work.draft, work.unsaved]).toEqual(['off', true]);
	expect(renderMessage(work.notice)).toContain('no room');
	// Making room, as “Erase everything” does, isn't asking for a draft.
	full = false;
	type(work, 'Asha V');
	vi.runAllTimers();
	expect(savedDrafts()).toEqual([]);

	work.keepDraft(true, never);
	expect([work.draft, work.notice]).toEqual(['saved', '']);
	full = true;
	type(work, 'Asha Verma');
	vi.runAllTimers();
	expect([work.draft, work.unsaved, !!work.error]).toEqual(['failed', true, true]);
	full = false;
	type(work, 'Asha K. Verma');
	vi.runAllTimers();
	expect([work.draft, work.error, open().now.name]).toEqual(['saved', '', 'Asha K. Verma']);
});

it('doesn’t take work for saved that the draft had no room for, also after the next page', () => {
	const work = open();
	type(work, 'Asha');
	work.keepDraft(true, never);
	full = true;
	type(work, 'Asha Verma');
	vi.runAllTimers();
	expect([work.draft, work.unsaved]).toEqual(['failed', true]);
	work.setAside();
	const back = open();
	expect([back.now.name, back.draft, back.unsaved]).toEqual(['Asha Verma', 'failed', true]);
	// It's tried again each time, so it's saved once there is room.
	back.setAside();
	full = false;
	const again = open();
	expect([again.now.name, again.draft, again.unsaved]).toEqual(['Asha Verma', 'saved', false]);
	expect(open().now.name).toBe('Asha Verma');
});

it('stops keeping a draft in every tab when everything is erased, even while the form is empty', () => {
	const [mine, other] = [open(), open()];
	mine.keepDraft(true, never);
	expect([mine.draft, savedDrafts()]).toEqual(['saved', []]);
	removeDraft();
	tell(mine, null);
	expect(mine.draft).toBe('off');
	expect(String(mine.notice)).toContain('deleted in another tab');
	type(mine, 'Asha');
	vi.runAllTimers();
	expect(savedDrafts()).toEqual([]);

	// It goes on in another tab where that's chosen too, but not on the next visit, which may be someone else's.
	mine.clear();
	mine.keepDraft(true, never);
	expect(mine.draft).toBe('saved');
	const next = open();
	type(next, 'Meera');
	vi.runAllTimers();
	expect([next.draft, next.unsaved, savedDrafts()]).toEqual(['off', true, []]);
	type(other, 'Ravi');
	other.keepDraft(true, never);
	tell(mine);
	expect([mine.now.name, mine.draft, open().now.name]).toEqual(['Ravi', 'saved', 'Ravi']);
	// Clearing the form in one tab doesn't clear it in the other.
	other.clear();
	other.changed();
	vi.runAllTimers();
	tell(mine);
	expect([mine.now.name, mine.draft, mine.unsaved]).toEqual(['Ravi', 'off', true]);
});

it('never brings an erased draft back by undoing', () => {
	const work = open();
	type(work, 'Asha');
	work.keepDraft(true, never);
	work.clear();
	work.changed();
	vi.runAllTimers();
	removeDraft();
	tell(work);
	work.undo!.run();
	work.changed();
	vi.runAllTimers();
	expect([work.now.name, work.draft, savedDrafts()]).toEqual(['Asha', 'off', []]);
});

it('comes back as it was after the next page, unless it was erased there', () => {
	const work = open();
	type(work, 'Asha');
	work.setAside();
	expect(open().now.name).toBe('Asha');
	// It's there once.
	expect(open().now.name).toBe('');

	work.keepDraft(true, never);
	work.setAside();
	const back = open();
	expect([back.now.name, back.draft]).toEqual(['Asha', 'saved']);

	back.setAside();
	removeDraft();
	const erased = open();
	expect([erased.now.name, erased.draft]).toEqual(['Asha', 'off']);
	expect(String(erased.notice)).toContain('deleted in another tab');
});
