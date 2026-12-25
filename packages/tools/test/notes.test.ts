import { describe, expect, it } from 'vitest';
import { ToolError } from '@tiffin/core';
import { exportNotes, importNotes, newNote, NOTE_LIMITS, noteFileName, noteSnippet, noteTitle, overLimit, searchNotes, sortNotes, type Note } from '../src/lib/notes';

const NOW = Date.UTC(2026, 0, 15);
const note = (text: string, extra: Partial<Note> = {}): Note => ({ ...newNote(text, NOW), ...extra });

describe('Private notepad', () => {
	it('takes the title and preview from the text', () => {
		expect(noteTitle({ text: '\n\n  ## Shopping list \n- [ ] rice\n- [x] dal' })).toBe('Shopping list');
		expect(noteSnippet({ text: 'Title\n\n  first \r\nsecond' })).toBe('first second');
		expect(noteTitle({ text: '- [x] done' })).toBe('done');
		expect(noteTitle({ text: '#hashtag' })).toBe('#hashtag');
		expect(noteTitle({ text: ' \n\t' })).toBe('');
		const long = noteTitle({ text: '🍱'.repeat(200) });
		expect([...long]).toHaveLength(80);
		expect(long.endsWith('🍱…')).toBe(true);
	});

	it('puts pinned notes first, then recent ones', () => {
		const notes = [note('old', { updated: 1 }), note('new', { updated: 3 }), note('pinned', { updated: 0, pinned: true })];
		expect(sortNotes(notes).map((n) => n.text)).toEqual(['pinned', 'new', 'old']);
	});

	it('finds every word, whatever the case, order or accents', () => {
		const notes = [note('Résumé for the Pune office'), note('Office rent'), note('टिफ़िन सूची')];
		const find = (q: string) => searchNotes(notes, q).map((n) => n.text);
		expect(find('OFFICE resume')).toEqual(['Résumé for the Pune office']);
		expect(find('office')).toHaveLength(2);
		expect(find('सूची')).toEqual(['टिफ़िन सूची']);
		expect(find('missing')).toEqual([]);
		expect(find('  ')).toHaveLength(3);
		expect(find('.*')).toEqual([]);
	});

	it('exports and imports without losing anything', () => {
		const notes = [note('One\nwith "quotes" \\ and 🍱', { pinned: true, created: NOW - 5000, updated: NOW - 1000 }), note('</script>\u2028\0', { created: 1000, updated: 2000 })];
		const { notes: back, skipped } = importNotes([], 'backup.json', exportNotes(notes, NOW), NOW);
		const plain = ({ text, created, updated, pinned }: Note) => ({ text, created, updated, pinned });
		expect(back.map(plain)).toEqual(notes.map(plain));
		expect(skipped).toBe(0);
		expect(new Set(back.map((n) => n.id)).size).toBe(2);
		// A second import adds nothing. A renamed file still works.
		expect(importNotes(back, 'backup.txt', `\uFEFF${exportNotes(notes, NOW)}`, NOW)).toEqual({ notes: [], skipped: 2 });
	});

	it('imports a text file as one note', () => {
		expect(importNotes([], 'list.txt', '\uFEFFmilk\r\nrice', NOW).notes).toMatchObject([{ text: 'milk\r\nrice', created: NOW, updated: NOW, pinned: false }]);
		expect(importNotes([], 'empty.txt', '  \n', NOW)).toEqual({ notes: [], skipped: 1 });
		expect(importNotes([], 'code.md', '{"a":1}', NOW).notes).toHaveLength(1);
	});

	it('refuses damaged or foreign backups without importing part of them', () => {
		const wrap = (notes: unknown, extra = {}) => JSON.stringify({ format: 'tiffin-notes', version: 1, notes, ...extra });
		for (const bad of ['{', '[]', 'null', '"x"', '{"notes":[]}', wrap({}), wrap([{ text: 'ok' }, { text: 5 }]), wrap([null]), wrap([], { version: 2 })]) expect(() => importNotes([], 'a.json', bad, NOW), bad).toThrow(ToolError);
	});

	it('replaces impossible dates and ignores unknown fields', () => {
		const source = '{"format":"tiffin-notes","version":1,"notes":[{"text":"a","created":"2999-01-01","updated":"nope","pinned":"yes","id":"x","__proto__":{"evil":1}}]}';
		const [first] = importNotes([], 'a.json', source, NOW).notes;
		expect(first).toMatchObject({ text: 'a', created: NOW, updated: NOW, pinned: false });
		expect(first!.id).not.toBe('x');
		expect(Object.keys(first!)).toEqual(['id', 'text', 'created', 'updated', 'pinned']);
		expect(({} as { evil?: number }).evil).toBeUndefined();
	});

	it('enforces its limits before anything is saved', () => {
		const big = 'x'.repeat(NOTE_LIMITS.chars);
		expect(overLimit([note(big)])).toBeNull();
		expect(overLimit([note(`${big}x`)])).toBeInstanceOf(ToolError);
		expect(() => importNotes([], 'a.txt', `${big}x`, NOW)).toThrow(ToolError);
		expect(() => importNotes(Array.from({ length: NOTE_LIMITS.notes }, (_, i) => note(String(i))), 'a.txt', 'one more', NOW)).toThrow(/500 notes/);
		expect(overLimit(Array.from({ length: 51 }, () => note(big)))?.message).toContain('All notes together');
	});

	it('opens every backup in an empty notepad, even one slightly over the limits', () => {
		const backup = exportNotes(Array.from({ length: NOTE_LIMITS.notes + 1 }, (_, i) => note(String(i))), NOW);
		expect(importNotes([], 'a.json', backup, NOW).notes).toHaveLength(NOTE_LIMITS.notes + 1);
		expect(() => importNotes([note('other')], 'a.json', backup, NOW)).toThrow(/500 notes/);
	});

	it('makes file names every system accepts', () => {
		expect(noteFileName({ text: '# Trip: Goa/Pune?\nmore' })).toBe('Trip Goa-Pune.txt');
		expect(noteFileName({ text: 'यात्रा' })).toBe('यात्रा.txt');
		for (const text of ['', '...', 'CON', '???', '\u202Etxt.exe\u0000'.slice(0, 1)]) expect(noteFileName({ text })).toBe('note.txt');
		expect(noteFileName({ text: `${'a'.repeat(59)}🍱 b` })).toBe(`${'a'.repeat(59)}🍱.txt`);
	});
});
