import { describe, expect, it } from 'vitest';
import { fileSuggestions, searchTools } from './registry';

it('keeps common PDF actions and print tools in the palette without overriding specific searches', () => {
	const ids = searchTools(' PDF ', 12).map((t) => t.id);
	expect(ids.slice(0, 2)).toEqual(['pdf.merge', 'pdf.compress']);
	expect(ids).toEqual(expect.arrayContaining(['pdf.ocr', 'pdf.nup', 'pdf.booklet']));
	expect(new Set(ids).size).toBe(ids.length);
	expect(searchTools('pdf to', 3)).toHaveLength(3);
	expect(searchTools('pdf booklet', 1)[0]?.id).toBe('pdf.booklet');
	expect(searchTools('pdf pages per sheet', 1)[0]?.id).toBe('pdf.nup');
});

function suggest(...types: string[]) {
	const { tools, recipes } = fileSuggestions(types.map((type) => ({ type })));
	return { tools: tools.map((t) => t.id), recipes: recipes.map((r) => r.id) };
}

describe('file suggestions', () => {
	it('respects both file count limits and does not send batches to a single-file studio', () => {
		const pdf = 'application/pdf';
		const single = suggest(pdf);
		expect(single.tools[0]).toBe('pdf.compress');
		expect(single.tools).toContain('pdf.edit-sign');
		expect(single.tools).not.toContain('pdf.compare');
		const pair = suggest(pdf, pdf);
		expect(pair.tools[0]).toBe('pdf.merge');
		expect(pair.tools).toContain('pdf.compare');
		expect(pair.tools).not.toContain('pdf.edit-sign');
		expect(suggest(pdf, pdf, pdf).tools).not.toContain('pdf.compare');
	});

	it('offers only tools and recipes that take the entire mix', () => {
		const mixed = suggest('image/jpeg', 'application/pdf');
		expect(mixed.tools).toContain('archive.zip');
		expect(mixed.tools).not.toContain('image.compress');
		expect(mixed.recipes).toContain('secure-share-bundle');
		expect(mixed.recipes).not.toContain('form-upload-photo');
		expect(mixed.recipes).not.toContain('email-ready-pdf');
	});

	it('distinguishes transcription, automatic captions and videos with ready-made captions', () => {
		const audio = suggest('audio/mpeg');
		expect(audio.recipes).toContain('meeting-transcript');
		expect(audio.recipes).not.toContain('auto-caption-video');
		expect(suggest('video/mp4').recipes).toContain('auto-caption-video');
		expect(suggest('video/mp4', 'audio/mpeg').recipes).not.toContain('auto-caption-video');
		expect(suggest('video/mp4', 'video/webm').tools).not.toContain('media.subtitles');
		expect(suggest('video/mp4', 'text/vtt').tools).toContain('media.subtitles');
	});
});
