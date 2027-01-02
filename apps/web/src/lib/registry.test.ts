import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mimeFromName, renderMessage } from '@tiffin/core';
import { locales } from './i18n/languages';
import {
	dropChoices,
	fileSuggestions,
	handover,
	recipeInfo,
	registry,
	resultSuggestions,
	searchCatalogue,
	searchTools,
	starterRecipes,
	taskLinks,
	toolSlug
} from './registry';
import { starterGuide } from '../routes/recipes/[id]/guides.server';

const results = (query: string) =>
	searchCatalogue(query, 12).map((hit) => (hit.kind === 'tool' ? hit.tool.id : hit.recipe.id));

it('keeps exact tool names and single steps ahead of broader workflows', () => {
	for (const t of registry.all()) expect(results(t.title)[0], t.title).toBe(t.id);
	for (const [query, first] of [
		['how can I shrink my PDF to 1.5 megabytes?', 'pdf.compress'],
		['make this JPG smaller than 75 kilobytes', 'image.compress'],
		['photo no larger than 50 KB', 'image.compress'],
		['photo can’t be bigger than 50 KB', 'image.compress'],
		['compress a photo larger than 100 KB', 'image.compress'],
		['pdf no larger than 200 KB', 'pdf.compress'],
		['a photo larger than 20 KB', 'image.increase'],
		['compare documents', 'office.compare-word'],
		['scan documents', 'pdf.scan'],
		['scan file', 'pdf.scan'],
		['word file', 'office.word-to-odt'],
		['make a resume', 'office.resume'],
		['create form', 'pdf.form-maker'],
		['convert file', 'image.convert'],
		['json formatter online', 'data.json-format'],
		['compound interest calculator', 'calc.returns'],
		['voice recording', 'media.record-voice'],
		['fit a clip under 9 MiB', 'media.compress'],
		['remove a page from my PDF', 'pdf.pages'],
		['cover a notification in a video', 'media.redact'],
		['remove location from pictures', 'image.exif'],
		['combine PDFs then shrink them', 'email-ready-pdf'],
		['merge PDF workflow', 'email-ready-pdf'],
		['searchable study notes', 'scan-to-searchable-pdf'],
		['convert photos into a searchable PDF', 'scan-to-searchable-pdf'],
		['seller pack', 'product-photo-pack'],
		['colour palette favicon generator', 'brand-kit']
	] as const)
		expect(results(query)[0], query).toBe(first);
});

it('offers both ways when “larger than” could mean either', () => {
	expect(results('photo larger than 2 MB').slice(0, 2)).toEqual([
		'image.increase',
		'image.compress'
	]);
	expect(results('increase photo to 50 KB')).not.toContain('image.compress');
});

it('finds Hindi words that are typed without the dot under a letter', () => {
	const pack = JSON.parse(readFileSync('src/lib/i18n/locales/hi.json', 'utf8')) as Record<
		string,
		string
	>;
	const lookup = (text: string) => pack[text] ?? text;
	const find = (query: string) => searchTools(query, 100, lookup).map(({ id }) => id);
	expect(find('पासपोर्ट फोटो')[0]).toBe('image.passport');
	for (const [plain, dotted] of [
		['फोटो', 'फ़ोटो'],
		['फाइल', 'फ़ाइल']
	] as const) {
		expect(find(plain).length).toBeGreaterThan(9);
		expect(find(plain)).toEqual(find(dotted));
	}
});

it('stays quick when a whole text is pasted into the search', () => {
	const start = performance.now();
	searchTools('the quick brown fox jumps over a lazy dog with pdf files '.repeat(400), 12);
	expect(performance.now() - start).toBeLessThan(300);
});

it('preserves direction through punctuation, qualifiers and reversed phrasing, even in recovery', () => {
	for (const [query, first, wrong] of [
		['how to convert a PNG to a PDF', 'pdf.from-images', 'pdf.to-images'],
		['turn photos into one PDF', 'pdf.from-images', 'pdf.to-images'],
		['save a JPEG from my PDF', 'pdf.to-images', 'pdf.from-images'],
		['convert a HEIC photo into JPG', 'image.convert', 'pdf.from-images'],
		['PDF → Word', 'pdf.to-word', 'office.word-to-pdf'],
		['make a spreadsheet from CSV', 'office.csv-to-excel', 'office.excel-to-pdf'],
		['JSON -> CSV', 'data.csv-json', 'csv-to-api-json'],
		['convert CSV into JSON online', 'data.csv-json', 'data.to-pdf'],
		['clean up a CSV and create JSON', 'csv-to-api-json', 'data.to-pdf']
	] as const) {
		const ids = results(query);
		expect(ids[0], query).toBe(first);
		expect(ids, query).not.toContain(wrong);
	}
	expect(results('please convert JPG to HEIC')).toEqual([]);
	expect(results('CSV to MP3')).toEqual([]);
	expect(results('video to audio')).not.toContain('auto-caption-video');
});

it('finds the task shortcuts by their visible label in every language', () => {
	const tasks = taskLinks();
	for (const locale of locales) {
		const pack =
			locale === 'en'
				? undefined
				: (JSON.parse(readFileSync(`src/lib/i18n/locales/${locale}.json`, 'utf8')) as Record<
						string,
						string
					>);
		const lookup = (text: string) => pack?.[text] ?? text;
		for (const { title, id } of tasks) {
			const hit = searchCatalogue(lookup(title), 12, lookup)[0]!;
			expect(hit.kind === 'tool' ? hit.tool.id : hit.recipe.id, `${locale}: ${title}`).toBe(id);
		}
	}
}, 30_000);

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
	for (const query of ['split PDF', 'PDF splitter', 'split pdf by size'])
		expect(searchTools(query, 1)[0]?.id).toBe('pdf.split');
	for (const query of ['pdf to ppt', 'pdf to powerpoint'])
		expect(searchTools(query, 1)[0]?.id).toBe('pdf.to-powerpoint');
	for (const query of ['compress ppt', 'compress word', 'reduce ppt size'])
		expect(searchTools(query, 1)[0]?.id).toBe('office.compress');
	expect(searchTools('whatsapp', 1)[0]?.id).toBe('pdf.whatsapp');
	expect(searchTools('remove blank pages', 1)[0]?.id).toBe('pdf.pages');
	expect(searchTools('compress pdf', 1)[0]?.id).toBe('pdf.compress');
	expect(searchTools('pdf', 1)[0]?.id).toBe('pdf.merge');
	expect(searchTools('capture stills from video', 1)[0]?.id).toBe('media.frames');
	expect(searchTools('get frames from video', 1)[0]?.id).toBe('media.frames');
	expect(searchTools('duration calculation', 1)[0]?.id).toBe('calc.duration');
	expect(searchTools('reverse percentage calculator', 1)[0]?.id).toBe('calc.percentage');
	expect(searchTools('clean link', 1)[0]?.id).toBe('security.clean-link');
	// Words that say how many, or only “document”, as in a sentence to an assistant.
	expect(searchTools('merge two PDF files', 1)[0]?.id).toBe('pdf.merge');
	expect(searchTools('compare two text files', 1)[0]?.id).toBe('dev.diff');
	expect(searchTools('compress several images', 1)[0]?.id).toBe('image.compress');
	expect(searchTools('sign a PDF document', 1)[0]?.id).toBe('pdf.edit-sign');
});

it('finds what people search for in their own words, slips included', () => {
	const pdf = ['pdf.edit-sign', 'pdf.annotate'];
	for (const [query, ids] of [
		['pdf editor', pdf],
		['edit pdf', pdf],
		['free pdf editor online', pdf],
		['adobe acrobat pdf editor', pdf],
		['edit pdf text', ['pdf.to-word']],
		['jpg to word', ['image.ocr']],
		['convert image to word', ['image.ocr']],
		['voice recorder', ['media.record-voice', 'media.record']],
		['sound recorder', ['media.record-voice']],
		['merge images', ['image.collage']],
		['image resizer', ['image.resize']],
		['kruti dev to unicode', ['text.krutidev']],
		['unicode to kruti dev converter', ['text.krutidev']],
		['कृतिदेव', ['text.krutidev']],
		['gratuity', ['calc.gratuity']],
		['compres pdf', ['pdf.compress']],
		['pasport', ['image.passport']],
		['resize imge', ['image.resize']],
		['invocie', ['utility.invoice']],
		['passwrd generator', ['security.password']]
	] as const)
		expect(
			searchTools(query, ids.length).map((t) => t.id),
			query
		).toEqual(ids);
	expect(searchTools('cv maker', 99).map((t) => t.id)).not.toContain('media.audio');
});

it('doesn’t look for short words inside others, or for words that no tool has', () => {
	// “Phrase”, “image”, “different”, “gossip”: these brought up as many as 60 tools.
	for (const [query, most] of [
		['hra', 1],
		// One of them for “user agent”, which begins with it.
		['age', 4],
		['rent', 2],
		['sip', 2]
	] as const)
		expect(searchTools(query, 99).length, query).toBeLessThanOrEqual(most);
	for (const query of ['epub', 'epub to pdf', 'hra calculator', 'dwg', 'youtube'])
		expect(searchTools(query, 5), query).toEqual([]);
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

it('finds the spreadsheet, database, email, contact and calendar tools by what people type', () => {
	const jobs: Record<string, string[]> = {
		'data.merge-sheets': [
			'merge excel files',
			'combine csv files',
			'merge excel',
			'join spreadsheets'
		],
		'data.compare-sheets': ['compare excel files', 'excel diff', 'compare two excel sheets'],
		'data.split-sheet': ['split excel file', 'split csv', 'split excel sheet into multiple files'],
		'data.sqlite': ['sqlite', 'db', 'open db file', 'db viewer', 'sqlite to csv'],
		'data.parquet': ['open parquet file', 'parquet to csv', 'parquet viewer'],
		'data.contacts': ['contacts', 'vcf to csv', 'csv to vcf', 'vcf to excel'],
		'archive.email': ['email', 'eml', 'open msg file', 'eml to pdf', 'msg viewer'],
		'utility.calendar': ['calendar', 'ics', 'csv to ics', 'open ics file']
	};
	for (const [id, queries] of Object.entries(jobs))
		for (const query of queries) expect.soft(searchTools(query, 1)[0]?.id, query).toBe(id);
	// The tools that had these jobs before keep them.
	for (const [query, id] of [
		['csv to json', 'data.csv-json'],
		['csv to pdf', 'data.to-pdf'],
		['sql', 'data.sql'],
		['merge pdf', 'pdf.merge'],
		['split pdf', 'pdf.split']
	] as const)
		expect.soft(searchTools(query, 1)[0]?.id, query).toBe(id);
});

it('finds the tools for network recordings and logs by what people type', () => {
	for (const [id, queries] of [
		['security.pcap', ['pcap viewer', 'open pcap file', 'pcapng', 'pcap analyzer', 'wireshark']],
		[
			'security.evtx',
			['evtx viewer', 'open evtx file', 'evtx to excel', 'windows event log', 'event viewer']
		],
		[
			'security.server-log',
			['server log analyser', 'log analyzer', 'access log', 'nginx log', 'apache log', 'auth.log']
		],
		[
			'security.nmap',
			['nmap xml viewer', 'nmap xml to csv', 'nmap xml to html', 'nmap report', 'nmap']
		]
	] as const)
		for (const query of queries) expect.soft(searchTools(query, 1)[0]?.id, query).toBe(id);
	for (const name of ['a.pcap', 'a.pcapng', 'a.cap'])
		expect(suggest(mimeFromName(name)).tools, name).toContain('security.pcap');
	expect(suggest(mimeFromName('Security.evtx')).tools).toContain('security.evtx');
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

it('finds the PDF repair, form, letterhead, bookmark and Word tools by what people type', () => {
	for (const [id, queries] of [
		['pdf.repair', ['repair pdf', 'fix pdf', 'corrupt pdf', 'damaged pdf', 'pdf won’t open']],
		['pdf.form-maker', ['form', 'pdf form', 'fillable pdf', 'make pdf fillable']],
		['pdf.print-colours', ['black and white pdf', 'grayscale pdf', 'invert pdf colors']],
		['pdf.letterhead', ['letterhead', 'company letterhead', 'overlay pdf']],
		['pdf.bookmarks', ['bookmark', 'add bookmarks to pdf', 'pdf outline']],
		['office.compare-word', ['compare word', 'compare docx', 'docx diff', 'contract comparison']],
		['office.to-markdown', ['word to markdown', 'docx to md', 'excel to markdown']],
		// The tools that had these jobs before keep them.
		['pdf.edit-sign', ['fill pdf form', 'sign pdf']],
		['pdf.compare', ['compare pdf']],
		['pdf.to-markdown', ['pdf to markdown', 'markdown']]
	] as const)
		for (const query of queries) expect.soft(searchTools(query, 1)[0]?.id, query).toBe(id);
});

it('finds the video and music studios by what people want to do', () => {
	for (const [id, queries] of [
		['media.add-music', ['add audio to video', 'background music', 'put a song on my video']],
		['media.slideshow', ['photos to video', 'make a video from pictures', 'slideshow']],
		['media.split', ['split video for status', 'cut video into parts', '30 second parts']],
		['media.subtitle-editor', ['edit subtitles', 'subtitle sync', 'SRT to VTT', 'VTT to SRT']],
		['media.tuner', ['guitar tuner', 'tune ukulele', 'what note is this']],
		['media.tone', ['frequency generator', 'white noise', '440 Hz']],
		['media.teleprompter', ['autocue', 'auto scroll text']]
	] as const) {
		for (const query of queries) expect(searchTools(query, 1)[0]?.id, query).toBe(id);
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

it('finds everyday, inspection and conversion tools by the words people use', () => {
	for (const [query, id] of [
		['bigha to acre', 'calc.land'],
		['katha', 'calc.land'],
		['dead pixel test', 'utility.screen-test'],
		['keyboard', 'utility.keyboard-test'],
		['keys not working', 'utility.keyboard-test'],
		['best time to meet', 'utility.meeting'],
		['gmail signature', 'utility.email-signature'],
		['how many tiles', 'calc.paint-tiles'],
		['spell check', 'text.grammar'],
		['notes', 'text.notepad'],
		['notepad', 'text.notepad'],
		['pdf notes', 'pdf.annotate'],
		['HAR file sanitizer', 'security.har'],
		['decode ssl certificate', 'security.certificate'],
		['der to pem', 'security.certificate'],
		['curl to python', 'dev.curl'],
		['convert curl command', 'dev.curl']
	] as const)
		expect(searchTools(query, 1)[0]?.id, query).toBe(id);
	// A network recording is JSON, but opening it in the JSON tools isn't what people want.
	const recording = suggest(mimeFromName('site.har')).tools;
	expect(recording).toContain('security.har');
	expect(recording).not.toContain('data.json-studio');
	expect(suggest('application/json').tools).not.toContain('security.har');
	for (const name of ['a.pem', 'a.crt', 'a.cer', 'a.der', 'a.csr', 'a.p7b'])
		expect(suggest(mimeFromName(name)).tools, name).toContain('security.certificate');
});

it('finds the tools for files and mails that somebody isn’t sure about', () => {
	for (const [id, queries] of [
		[
			'security.apk',
			[
				'apk',
				'check apk file online',
				'apk checker safe or not',
				'apk permission checker',
				'fake apk',
				'xapk',
				'traffic challan apk'
			]
		],
		[
			'security.macros',
			[
				'macro viewer',
				'excel macro viewer online',
				'extract vba code from excel without opening',
				'vba viewer',
				'remove macros from excel',
				'xlsm viewer',
				'docm viewer'
			]
		],
		[
			'security.email-headers',
			[
				'email header analyzer',
				'email header analyser',
				'message header analyzer',
				'who sent this email',
				'spf dkim dmarc check',
				'fake email checker'
			]
		]
	] as const)
		for (const query of queries) expect.soft(searchTools(query, 1)[0]?.id, query).toBe(id);
	for (const name of ['app.apk', 'app.xapk', 'app.apks', 'app.apkm'])
		expect(suggest(mimeFromName(name)).tools[0], name).toBe('security.apk');
	for (const name of ['a.xlsm', 'a.xlam', 'a.docm', 'a.dotm', 'a.pptm', 'a.ppsm'])
		expect(suggest(mimeFromName(name)).tools[0], name).toBe('security.macros');
	for (const name of ['a.eml', 'a.msg'])
		expect(suggest(mimeFromName(name)).tools.slice(0, 2), name).toEqual([
			'archive.email',
			'security.email-headers'
		]);
	for (const name of ['a.xls', 'a.xlsb', 'a.doc', 'a.ppt', 'a.docx']) {
		expect(suggest(mimeFromName(name)).tools.indexOf('security.macros'), name).toBeGreaterThan(0);
	}
});

it('tells a minimum size in KB from a maximum', () => {
	for (const [id, queries] of [
		[
			'image.increase',
			[
				'photo size increaser',
				'increase image size in KB',
				'increase kb',
				'increase photo size to 50 KB',
				'make my JPG bigger than 20kb',
				'increase signature size to 10 KB',
				'photo too small'
			]
		],
		['image.compress', ['resize image to 20kb', 'reduce image size in kb', 'photo under 100 KB']],
		['image.upscale', ['increase resolution', 'enlarge photo']]
	] as const)
		for (const query of queries) expect.soft(searchTools(query, 1)[0]?.id, query).toBe(id);
});

it('says beside a recipe’s step when it can’t use the files before it, so that nobody counts on it', () => {
	const step = (tool: string) => ({ tool, v: 1, params: {} });
	const warnings = (...steps: string[]) =>
		recipeInfo({ schema: 'recipe/1', name: 'x', steps: steps.map(step) }).steps.map((s) =>
			s.warnings.map((message) => renderMessage(message))
		);
	expect(warnings('pdf.to-images', 'pdf.redact')).toEqual([
		[],
		["Redact PDF can't use the files from the previous step; they'll pass through unchanged."]
	]);
	expect(warnings('pdf.compress', 'pdf.redact')).toEqual([[], []]);
});

it('offers a step’s settings the way the recipe has them, and none twice, as a link knows them by their name', () => {
	const step = { tool: 'media.subtitles', v: 1, params: { size: 'large' } };
	const { steps } = recipeInfo({ schema: 'recipe/1', name: 'x', steps: [step] }, [
		['size', 'position']
	]);
	expect(steps[0]!.choices.map(({ id, default: start }) => [id, start])).toEqual([
		['size', 'large'],
		['position', 'bottom']
	]);
	const offered = starterRecipes.map((recipe) => {
		const { choices } = starterGuide(recipe.id);
		return recipeInfo(recipe, choices).steps.flatMap((s) => s.choices.map(({ id }) => id));
	});
	expect(offered.some((ids) => ids.length)).toBe(true);
	for (const ids of offered) expect(ids).toEqual([...new Set(ids)]);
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
			'office.resume',
			['resume', 'résumé', 'CV', 'curriculum vitae', 'resume maker', 'cv maker', 'biodata for job']
		],
		['pdf.resume', ['resume checker', 'resume text missing', 'check if resume PDF is readable']],
		['office.biodata', ['biodata', 'bio data', 'marriage biodata format', 'शादी का बायोडाटा']],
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
	it('promotes goals once, only for the complete compatible selection', () => {
		const goals = (...types: string[]) => {
			const { goals, tools, recipes } = dropChoices(types.map((type) => ({ type })));
			const all = [...goals, ...tools, ...recipes].map((item) => item.id);
			expect(new Set(all).size).toBe(all.length);
			return goals.map((item) => item.id);
		};
		expect(goals('image/png')).toContain('brand-kit');
		expect(goals('image/jpeg', 'image/jpeg')).toEqual(
			expect.arrayContaining(['pdf.from-images', 'scan-to-searchable-pdf', 'image.compress'])
		);
		expect(goals('text/csv')).toEqual(
			expect.arrayContaining([
				'data.csv-clean',
				'data.csv-json',
				'office.csv-to-excel',
				'csv-to-api-json'
			])
		);
		const xlsx = registry
			.require('data.convert')
			.accepts.find((type) => /spreadsheetml/.test(type))!;
		expect(goals('text/csv', xlsx)).toEqual(['data.merge-sheets', 'data.compare-sheets']);
		expect(goals('text/csv', 'text/csv', 'text/csv').slice(0, 2)).toEqual([
			'data.merge-sheets',
			'data.csv-clean'
		]);
		expect(goals('text/csv', 'text/csv')).not.toContain('data.csv-json');
		expect(goals('image/png', 'application/pdf')).toEqual([]);
		expect(goals('video/mp4')).toContain('media.redact');
		expect(goals('video/mp4', 'video/webm')).not.toContain('media.redact');
		expect(goals('text/plain')).toContain('pdf.whatsapp');
		expect(goals('text/markdown')).toEqual([]);
	});

	it('starts with what most people do with a file', () => {
		const office = 'application/vnd.openxmlformats-officedocument.';
		const first = (type: string) => suggest(type).tools.slice(0, 3);
		expect(first('application/zip')).toEqual(['archive.unzip', 'archive.extract', 'pdf.whatsapp']);
		for (const [type, id] of [
			[`${office}wordprocessingml.document`, 'office.word-to-pdf'],
			[`${office}presentationml.presentation`, 'office.powerpoint-to-pdf'],
			[`${office}spreadsheetml.sheet`, 'office.excel-to-pdf']
		] as const) {
			expect(first(type)[0]).toBe(id);
			expect(suggest(type).tools.slice(0, 4)).toContain('office.compress');
		}
		expect(suggest('application/pdf').tools.slice(0, 9)).toContain('pdf.split');
		// Home shows nine, and tools for logs and code come behind what's made for several texts.
		expect(suggest('text/plain', 'text/plain').tools.slice(0, 9)).toContain('archive.zip');
	});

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
	it('leads databases, emails, contacts and calendars to the tools that open them', () => {
		const sqlite = 'application/vnd.sqlite3';
		expect(suggest(sqlite, sqlite).tools[0]).toBe('data.sqlite');
		expect(suggest('application/vnd.apache.parquet').tools[0]).toBe('data.parquet');
		expect(suggest('application/vnd.ms-outlook').tools[0]).toBe('archive.email');
		expect(suggest('text/vcard', 'text/vcard').tools[0]).toBe('data.contacts');
		expect(suggest('text/calendar').tools[0]).toBe('utility.calendar');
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

	it('offers a studio for one video, or photos, with at most one file to go with it', () => {
		const [mp4, mp3, srt, jpg] = ['video/mp4', 'audio/mpeg', 'application/x-subrip', 'image/jpeg'];
		for (const [id, fits, misfits] of [
			['media.add-music', [[mp4], [mp4, mp3]], [[mp3], [mp4, mp4], [mp4, mp3, mp3]]],
			['media.subtitle-editor', [[srt], [srt, mp4]], [[mp4], [srt, srt], [mp4, mp4]]],
			['media.slideshow', [[jpg], [jpg, jpg, mp3]], [[mp3], [jpg, mp3, mp3], [jpg, mp4]]]
		] as const) {
			for (const types of fits) expect(suggest(...types).tools, types.join()).toContain(id);
			for (const types of misfits) expect(suggest(...types).tools, types.join()).not.toContain(id);
		}
	});

	describe('after a run', () => {
		const file = (type: string) => ({ type });
		const [mp4, mp3, txt, srt, vtt] = [
			'video/mp4',
			'audio/mpeg',
			'text/plain',
			'application/x-subrip',
			'text/vtt'
		].map(file);
		const speech = registry.require('media.transcribe');
		const [editor, burn, zip] = ['media.subtitle-editor', 'media.subtitles', 'archive.zip'];
		/** The first tools on offer, each with the files it gets. */
		const next = (
			results: { type: string }[],
			original?: { type: string },
			tool = speech
		): [string, { type: string }[] | undefined][] =>
			resultSuggestions(results, tool, original)
				.slice(0, 3)
				.map((t) => [t.id, handover(t, results, tool, original)]);

		it('gives the subtitles of a video to the tools for them, together with the video', () => {
			expect(next([txt!, srt!], mp4)).toEqual([
				[editor, [mp4, srt]],
				[burn, [mp4, srt]],
				[zip, [txt, srt]]
			]);
			expect(next([vtt!], mp4).slice(0, 2)).toEqual([
				[editor, [mp4, vtt]],
				[burn, [mp4, vtt]]
			]);
			// With “Keep the original file too”, the video is among the results.
			expect(next([mp4!, txt!, srt!], mp4).slice(0, 2)).toEqual([
				[editor, [mp4, srt]],
				[burn, [mp4, srt]]
			]);
			// A recording has no picture to burn them into, and plain text no times to edit.
			expect(next([txt!, srt!], mp3).slice(0, 2)).toEqual([
				[editor, [srt]],
				[zip, [txt, srt]]
			]);
			expect(next([txt!], mp4).map(([id]) => id)).not.toEqual(
				expect.arrayContaining([expect.stringMatching(/subtitle/)])
			);
		});

		it('leaves out nothing from a batch or a private tool, and passes on no original of theirs', () => {
			const all = [txt!, srt!];
			for (const [tool, original] of [
				[speech, undefined],
				[{ ...speech, privateWorkspace: true as const }, mp4],
				[{ ...speech, temporary: true as const }, mp4]
			] as const) {
				const offers = next(all, original, tool);
				expect(offers[0]).toEqual([zip, all]);
				for (const [, files] of offers) expect(files).toEqual(all);
			}
		});

		it('passes on just the result of every tool that makes one thing', () => {
			for (const tool of registry.all().filter((t) => t.next && t !== speech))
				for (const type of tool.accepts.map((type) => type.replace('*', 'png')))
					for (const result of tool.produces.map(file))
						for (const t of resultSuggestions([result], tool, { type }))
							expect(handover(t, [result], tool, { type }), `${tool.id} → ${t.id}`).toEqual([
								result
							]);
			// Not another part of itself.
			const parts = [file('video/mp4'), file('video/mp4')];
			const split = registry.require('media.split');
			expect(next(parts, mp4, split).slice(0, 2)).toEqual([
				['media.compress', parts],
				['media.merge', parts]
			]);
		});
	});
});
