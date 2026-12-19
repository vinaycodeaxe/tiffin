import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { locales } from './i18n/languages';
import { fileSuggestions, registry, resultSuggestions, searchTools, toolSlug } from './registry';

it('includes every catalogue heading, including shortcuts and uppercase titles, in every pack', () => {
	const titles = registry.all().map((tool) => tool.title);
	for (const locale of locales) {
		if (locale === 'en') continue;
		const pack = JSON.parse(readFileSync(`src/lib/i18n/locales/${locale}.json`, 'utf8')) as Record<
			string,
			string
		>;
		expect(
			titles.filter((title) => !pack[title]?.trim()),
			locale
		).toEqual([]);
	}
});

it('searches translated titles, descriptions and categories without changing English tool routes', () => {
	const tool = registry.require('pdf.merge');
	const copy: Record<string, string> = {
		[tool.title]: 'Fusionner des PDF',
		[tool.summary]: 'Rassembler plusieurs documents',
		'Word to PDF': 'Word en PDF',
		'PDF to Word': 'PDF en Word',
		Images: 'Bilder'
	};
	const translate = (source: string) => copy[source] ?? source;
	for (const query of ['fusionner', 'rassembler', 'merge pdf'])
		expect(searchTools(query, 1, translate)[0]).toBe(tool);
	for (const title of ['Word to PDF', 'PDF to Word'])
		expect(searchTools(translate(title), 1, translate)[0]?.title).toBe(title);
	expect(searchTools('Bilder', 1, translate)).toContain(registry.require('image.resize'));
	expect(toolSlug(tool)).toBe('merge-pdf');
});

it('finds everyday jobs on their existing tool pages', () => {
	expect(searchTools('receipt generator', 1)[0]?.id).toBe('utility.invoice');
	expect(searchTools('receipt maker', 1)[0]?.id).toBe('utility.invoice');
	expect(searchTools('split PDF', 1)[0]?.id).toBe('pdf.pages');
	expect(searchTools('PDF splitter', 1)[0]?.id).toBe('pdf.pages');
	expect(searchTools('pdf', 1)[0]?.id).toBe('pdf.merge');
	expect(searchTools('capture stills from video', 1)[0]?.id).toBe('media.frames');
	expect(searchTools('get frames from video', 1)[0]?.id).toBe('media.frames');
	expect(searchTools('duration calculation', 1)[0]?.id).toBe('calc.duration');
	expect(searchTools('reverse percentage calculator', 1)[0]?.id).toBe('calc.percentage');
	expect(searchTools('clean link', 1)[0]?.id).toBe('security.clean-link');
});

it('separates audio inspection, editing and practice from the existing converter', () => {
	for (const [query, id] of [
		['spectrogram', 'media.visualiser'],
		['frequency spectrum', 'media.visualiser'],
		['audio lab', 'media.visualiser'],
		['audio flag', 'media.visualiser'],
		['sample rate', 'media.info'],
		['remove pauses', 'media.silence'],
		['pitch shifter', 'media.editor'],
		['bpm', 'media.metronome'],
		['stereo to mono', 'media.audio']
	] as const) {
		expect(searchTools(query, 1)[0]?.id, query).toBe(id);
	}
	const accepting = ['media.editor', 'media.info', 'media.silence', 'media.visualiser'];
	const group = new Set([...accepting, 'media.metronome']);
	const sound = (...types: string[]) =>
		suggest(...types).tools.filter((id) => group.has(id) && registry.require(id).temporary);
	expect(sound('audio/wav').sort()).toEqual(accepting);
	expect(sound('video/mp4')).toEqual(['media.info']);
	expect(sound('audio/wav', 'audio/wav')).toEqual([]);
});

it('distinguishes timed covers, spatial crops, retiming and trim for single supported clips', () => {
	for (const [id, queries] of [
		['media.redact', ['redact video', 'screen recording redaction', 'mask video']],
		['media.reframe', ['crop video', 'reframe video', 'video aspect ratio']],
		['media.speed', ['speed up video', 'slow motion', 'change video speed']],
		['media.trim', ['trim video', 'cut video']]
	] as const) {
		for (const query of queries) expect(searchTools(query, 1)[0]?.id, query).toBe(id);
	}
	const studios = ['media.redact', 'media.reframe', 'media.speed'];
	const next = (type: string) =>
		resultSuggestions([{ type }], registry.require('media.trim')).map((t) => t.id);
	for (const id of studios) {
		expect(next('video/mp4')).toContain(id);
		expect(next('audio/mp4')).not.toContain(id);
		expect(suggest('video/webm', 'video/webm').tools).not.toContain(id);
		expect(suggest('video/x-matroska').tools).not.toContain(id);
	}
});

it('ranks conversion direction before loose format mentions, even for pairs not listed in keywords', () => {
	for (const [query, id] of [
		['BMP to PNG', 'image.convert'],
		[' GIF  to  AVIF ', 'image.convert'],
		['TSV to CSV', 'data.convert'],
		['CSV to JSON', 'data.csv-json'],
		['PNG to PDF', 'pdf.from-images'],
		['PDF to PNG', 'pdf.to-images']
	] as const) {
		expect(searchTools(query, 1)[0]?.id, query).toBe(id);
	}
	const hits = searchTools('WebP to PNG', 12).map((t) => t.id);
	expect(new Set(hits).size).toBe(hits.length);
});

it('matches applicant searches with or without a space before KB', () => {
	for (const [id, terms] of [
		[
			'image.signature',
			['signature 20kb', 'signature 20 kb', '20 kb', 'resize signature to 10–20 KB']
		],
		[
			'utility.application',
			['SSC photo', 'GATE signature', 'check photo and signature size for application']
		],
		[
			'pdf.resume',
			['resume', 'résumé', 'CV', 'resume text missing', 'check if resume PDF is readable']
		],
		[
			'pdf.compress',
			['PDF 200 KB', 'compress certificate pdf 200kb', 'compress certificate PDF to 200 KB']
		]
	] as const) {
		for (const term of terms) expect(searchTools(term, 1)[0]?.id, term).toBe(id);
	}
});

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
	it('keeps generic checks available after specific tools and excludes incomplete folder handoffs', () => {
		const type = 'image/png';
		const images = suggest(type).tools;
		expect(images[0]).toBe('image.compress');
		expect(images.slice(9)).toEqual(
			expect.arrayContaining(['security.file-type', 'security.backup'])
		);
		expect(suggest(type, type).tools).not.toContain('security.file-type');
		const folder = [{ type }, { type }];
		const flat = fileSuggestions(folder, true).tools.map((t) => t.id);
		const loose = fileSuggestions(folder).tools.map((t) => t.id);
		for (const id of [
			'security.backup',
			'archive.rename',
			'archive.duplicates',
			'archive.storage'
		]) {
			expect(flat).not.toContain(id);
			expect(loose).toContain(id);
		}
		expect(flat).toContain('image.compress');
		expect(suggest('text/csv').tools).toContain('security.mask');
		expect(suggest('text/csv', 'application/json').tools).not.toContain('security.mask');
		expect(resultSuggestions([{ type }]).map((t) => t.id)).not.toContain('security.file-type');
	});

	it('only suggests an applicant handoff for a set that fits the available slots', () => {
		const jpg = 'image/jpeg';
		const pdf = 'application/pdf';
		expect(suggest(jpg, jpg, pdf).tools[0]).toBe('utility.application');
		expect(suggest(pdf).tools.slice(0, 9)).toContain('pdf.resume');
		expect(suggest(pdf, pdf).tools).not.toContain('pdf.resume');
		for (const types of [[pdf, pdf], [jpg, jpg, jpg], [jpg, pdf, pdf], ['image/avif']]) {
			expect(suggest(...types).tools).not.toContain('utility.application');
			const next = resultSuggestions(
				types.map((type) => ({ type })),
				registry.require('image.signature')
			);
			expect(next.map((t) => t.id)).not.toContain('utility.application');
		}
		const next = (type: string) =>
			resultSuggestions([{ type }], registry.require('image.signature')).map((t) => t.id);
		expect(next(jpg)[0]).toBe('utility.application');
		expect(next(jpg)).not.toContain('pdf.edit-sign');
		expect(next('image/png')[0]).toBe('pdf.edit-sign');
	});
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
