import { renderMessage } from '@tiffin/core';
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { cleaner, colourOf, documentPapers, type DocumentPaper } from '../src/lib/document-text';
import { documentPdf, everyUse, layoutFonts, loadDocumentFonts, pageFonts, unprintable } from '../src/lib/document-pdf';
import {
	blankResume, blankSection, printedResume, readResume, RESUME_LIMITS, resumeDesigns, resumeHeadings, resumeTexts, sampleResume, translateHeadings, type Resume
} from '../src/lib/resume';
import { resumeDocx } from '../src/lib/resume-docx';
import { layoutResume, RESUME_FACE, resumeSizes, type ResumeLook } from '../src/lib/resume-pages';
import { textsOf } from '../src/lib/typeset';
import { openWork, saveWork } from '../src/lib/work-file';
import { listLengths, misplaced, pressable, readPdf, readWord } from './document-reading';
import { ctx } from './helpers';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, 3, 42, 2, 118, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 0xff, 0xd9]);
const designs = resumeDesigns.map((d) => d.id);

async function make(resume: Resume, more: Partial<ResumeLook> & { paper?: DocumentPaper; onePage?: boolean } = {}) {
	const { paper = 'a4', onePage = false, ...rest } = more;
	const look: ResumeLook = { design: 'plain', colour: colourOf('blue'), ...documentPapers[paper], contact: resumeHeadings.en.contact, photo: false, ...rest };
	const fonts = await layoutFonts(ctx());
	await loadDocumentFonts(fonts, everyUse([...resumeTexts(resume), look.contact], [RESUME_FACE[look.design]]));
	const printed = printedResume(resume);
	const layout = layoutResume(printed, look, fonts, onePage);
	return {
		...layout, printed, fonts,
		pdf: (language = 'en') => documentPdf(layout.pages, { title: 'Resume', language, script: language === 'hi' ? 'devanagari' : 'latin', ...(look.photo ? { photo: { jpeg: JPEG, alt: 'Asha Verma' } } : {}) }, ctx()),
		word: (language = 'en-IN') => resumeDocx(printed, {
			look, tight: layout.tight, pages: layout.pages.length, title: 'Resume', language, ...(look.photo ? { photo: { jpeg: JPEG, alt: 'Asha Verma' } } : {})
		}, fonts, async () => new Uint8Array([137, 80, 78, 71]))
	};
}

const sample = () => sampleResume(blankResume());
/** Many jobs with long points, more certificates than the narrow column holds, and a long word. */
function long(): Resume {
	const resume = sample();
	const [, jobs] = resume.sections;
	const [first] = jobs!.entries;
	jobs!.entries = Array.from({ length: 11 }, (_, i) => ({ ...first!, id: `job${i}`, title: `Job ${i + 1}`, details: Array(4).fill('A point that needs more than one line, because it says what changed, who was involved and why it mattered to them.').join('\n') }));
	const certificates = resume.sections.find((s) => s.kind === 'certificates')!;
	certificates.entries = Array.from({ length: 24 }, (_, i) => ({ ...certificates.entries[0]!, id: `c${i}`, title: `Certificate ${i + 1}` }));
	resume.links = `example.com/${'a-very-long-address-'.repeat(8)}\n${'x'.repeat(150)}`;
	return resume;
}

describe('what a resume prints', () => {
	it('leaves out what is empty or hidden, and keeps the chosen order', () => {
		expect(printedResume(blankResume())).toEqual({ name: '', headline: '', contacts: [], sections: [] });
		const resume = sample();
		resume.sections.find((s) => s.kind === 'projects')!.hidden = true;
		resume.sections.unshift(resume.sections.pop()!);
		resume.sections.push({ ...blankSection('own', 'Awards'), text: 'Employee of the year\nTwice' }, blankSection('own', 'Nothing here'));
		expect(printedResume(resume).sections.map((s) => s.heading)).toEqual(['Languages', 'Professional summary', 'Work experience', 'Education', 'Skills', 'Certificates', 'Awards']);
	});

	it('names groups of skills, and shortens addresses without losing where they lead', () => {
		const { sections, contacts } = printedResume({ ...sample(), links: 'https://www.example.com/asha/\nnot a link' });
		expect(sections.find((s) => s.kind === 'skills')!.items).toEqual([
			{ label: 'Planning', items: ['shift rosters', 'delivery routes', 'stock control'] }, { label: 'Tools', items: ['Excel', 'Google Sheets', 'Tally'] }
		]);
		expect(contacts.slice(-2)).toEqual([{ text: 'example.com/asha', href: 'https://www.example.com/asha/' }, { text: 'not a link', href: undefined }]);
	});

	it('divides skills at the commas of every keyboard, whether or not a font has them', async () => {
		const resume = sample();
		const skills = resume.sections.find((s) => s.kind === 'skills')!;
		skills.text = 'Tools: Excel，Tally、SQL، Word; R';
		const fonts = await layoutFonts(ctx());
		const uses = everyUse(resumeTexts(resume), [RESUME_FACE.plain]);
		await loadDocumentFonts(fonts, uses);
		const { lost, symbols } = unprintable(fonts, uses);
		expect(symbols).toEqual([]);
		expect(printedResume(resume, cleaner(lost)).sections.find((s) => s.kind === 'skills')!.items).toEqual([{ label: 'Tools', items: ['Excel', 'Tally', 'SQL', 'Word', 'R'] }]);
	});

	it('leaves out an address that has only been started', () => {
		const resume = { ...blankResume(), phone: '+91 98765 43210', links: 'https://\nwww.\n/' };
		resume.sections.find((s) => s.kind === 'projects')!.entries[0]!.link = 'https://';
		expect(printedResume(resume)).toMatchObject({ contacts: [{ text: '+91 98765 43210' }], sections: [] });
	});

	it('changes the usual headings with the language, and leaves the person’s own', () => {
		const { sections } = blankResume();
		sections[0]!.heading = 'Who I am';
		translateHeadings(sections, resumeHeadings.en, resumeHeadings.hi);
		expect(sections.map((s) => s.heading).slice(0, 3)).toEqual(['Who I am', 'कार्य अनुभव', 'शैक्षणिक योग्यता']);
	});
});

describe('resume pages', { timeout: 30_000 }, () => {
	it.each(designs)('%s: saves real text in reading order, with headings, links and its own fonts', async (design) => {
		const { pages, pdf } = await make(sample(), { design, photo: true });
		expect(pages).toHaveLength(1);
		const read = await readPdf(await pdf());
		expect(read).toMatchObject({ pages: 1, title: 'Resume', languages: ['en'] });
		expect(read.links).toEqual(['tel:+910000000000', 'mailto:asha.verma@example.com', 'https://linkedin.com/in/example', 'https://example.com/asha', 'https://example.org/food-bank']);
		// Every font is a part of its own, so nothing depends on the reader's device.
		for (const font of read.fonts) expect(font).toMatch(/^[A-Z]{6}\+(Carlito|Caladea|Arimo)/);

		const { tagged } = read;
		expect(tagged[0]).toBe('H1: Asha Verma');
		expect(tagged[1]).toBe('P: Operations manager');
		const headings = tagged.filter((line) => line.startsWith('H2')).map((line) => line.slice(4));
		expect(headings).toEqual(design === 'columns'
			? ['Contact details', 'Professional summary', 'Work experience', 'Education', 'Projects', 'Skills', 'Certificates', 'Languages']
			: ['Professional summary', 'Work experience', 'Education', 'Skills', 'Projects', 'Certificates', 'Languages']);
		// A job, its dates and its points follow each other, also beside another column.
		const job = tagged.findIndex((line) => /^H3: (Operations manager|Example Foods)/.test(line));
		expect(tagged[job]).toContain('Apr 2021 – Present');
		expect(tagged[job + 2]).toBe('LI: • Run three warehouses with 45 people on two shifts');
		expect(tagged).toContain('P: Operations manager with eight years in food delivery and retail. I set up warehouses, train new teams and turn messy spreadsheets into reports that people read.');
	});

	it.each(designs.flatMap((design) => [[design, 'a4'], [design, 'letter']] as const))('%s on %s: long resumes go on without a heading left behind or text outside the margins', async (design, paper) => {
		const { pages, pdf } = await make(long(), { design, paper, photo: true });
		expect(pages.length).toBeGreaterThan(2);
		expect(misplaced(pages, design === 'columns' ? 24 : 36)).toEqual([]);
		const { tagged } = await readPdf(await pdf());
		// Nothing is lost at a page break.
		for (let i = 1; i <= 24; i++) expect(tagged.some((line) => line.includes(`Certificate ${i}`)), `certificate ${i}`).toBe(true);
		expect(tagged.filter((line) => line.startsWith('LI: • A point')).length).toBe(44);
	});

	it.each(designs)('%s: prints every letter in the font it was measured in, so that no line gets longer', async (design) => {
		const resume = sample();
		resume.name = 'Adébáyọ̀ Đặng';
		resume.sections[0]!.text = 'Руководитель отдела с восьмилетним опытом: склады, команды, отчёты. ₹12 lakh ↗ ① Διευθυντής λειτουργιών και αποθηκών. Quản lý vận hành ở Đà Nẵng, Ọ̀ṣun.';
		const { pages } = await make(resume, { design });
		const fonts = await pageFonts(await PDFDocument.create(), pages, ctx());
		for (const mark of textsOf(pages)) {
			// The space at the end of a line is only there for copying.
			const widths = [mark.text, mark.text.trimEnd()].map((text) => Math.abs(fonts.measure(text, mark.size, mark) - mark.width));
			expect(Math.min(...widths), mark.text).toBeLessThan(0.01);
		}
	});

	it('keeps Greek and Cyrillic in a typeface of the same kind, and loads none for a sign such as ₹', async () => {
		const read = async (design: ResumeLook['design'], name: string) => (await readPdf(await (await make({ ...sample(), name }, { design })).pdf())).fonts.join(' ');
		expect(await read('classic', 'Иван Ωμέγα')).toMatch(/Tinos-Bold/);
		expect(await read('classic', 'Иван Ωμέγα')).not.toMatch(/Arimo|Carlito/);
		expect(await read('plain', 'Иван Ωμέγα')).not.toMatch(/Tinos|Caladea/);
		expect(await read('classic', '₹2 crore')).toMatch(/Carlito-Bold/);
		expect(await read('classic', '₹2 crore')).not.toMatch(/Tinos|Arimo/);
	});

	it('makes a link over two lines work on both, and only there', async () => {
		const address = 'https://example.com/a-long-address/with-many-parts/and-more-of-them/until-it-needs-two-lines';
		const resume = sample();
		resume.sections[0]!.text = `This sentence is just long enough for the address after it: ${address} and some more words.`;
		const { pages, pdf } = await make(resume);
		const lines = pages.flatMap((page, i) => page.groups.flatMap((group) => group.marks.flatMap((mark) => (mark.kind === 'text' && mark.href === address ? [{ page: i + 1, x: mark.x, end: mark.x + mark.width }] : []))));
		expect(lines.length).toBeGreaterThan(1);
		const found = await pressable(await pdf(), address);
		expect(found.map(({ page, x, end }) => ({ page, x: Math.round(x), end: Math.round(end) }))).toEqual(lines.map(({ page, x, end }) => ({ page, x: Math.round(x), end: Math.round(end) })));
	});

	it('prints the numbers people type, in the PDF and in Word', async () => {
		const resume = sample();
		const [job, other] = resume.sections.find((s) => s.kind === 'experience')!.entries;
		job!.details = Array.from({ length: 11 }, (_, i) => `${i + 1}. Point`).join('\n');
		other!.details = '3. Platz beim Landeswettbewerb\nJugend forscht';
		const { pages, pdf, word } = await make(resume);
		expect(misplaced(pages, 36)).toEqual([]);
		const { tagged } = await readPdf(await pdf());
		expect(tagged.filter((line) => line.startsWith('LI'))).toEqual([...Array.from({ length: 11 }, (_, i) => `LI: ${i + 1}. Point`), 'LI: • 3. Platz beim Landeswettbewerb', 'LI: • Jugend forscht']);
		expect((await readWord(await word())).paragraphs).toEqual(expect.arrayContaining(['Text: 1.\tPoint', 'Text: 11.\tPoint', 'Point: 3. Platz beim Landeswettbewerb']));
	});

	it('keeps the points of each job in a list of their own, also over a page break beside another column', async () => {
		for (const points of [6, 7, 8]) {
			const resume = sample();
			const jobs = resume.sections.find((s) => s.kind === 'experience')!;
			jobs.entries = Array.from({ length: 7 }, (_, i) => ({ ...jobs.entries[0]!, id: `job${i}`, details: Array(points).fill('A point').join('\n') }));
			const lengths = await listLengths(await (await make(resume, { design: 'columns' })).pdf());
			// The three languages, and the jobs.
			expect(lengths.sort(), `${points} points`).toEqual([3, ...Array<number>(7).fill(points)]);
		}
		// Skills without a heading come right after a job's points, but in the other column.
		const resume = sample();
		Object.assign(resume.sections.find((s) => s.kind === 'skills')!, { heading: '', text: 'Excel, Tally' });
		resume.sections = resume.sections.filter((s) => ['experience', 'skills'].includes(s.kind));
		expect((await listLengths(await (await make(resume, { design: 'columns' })).pdf())).sort()).toEqual([2, 2, 3]);
	});

	it('never leaves a heading behind, however many contact details stand over it', async () => {
		// Around where the list of links ends near the bottom, with a photo over it and without one.
		for (const [from, photo] of [[29, true], [38, false]] as const)
			for (let count = from; count < from + 6; count++) {
				const { pages } = await make({ ...sample(), links: Array.from({ length: count }, (_, i) => `s${i}.in`).join('\n') }, { design: 'columns', photo });
				expect(misplaced(pages, 24), `${count} links`).toEqual([]);
			}
	});

	it('keeps to the page with more contact details than a column holds', async () => {
		const resume = { ...sample(), links: Array.from({ length: 160 }, (_, i) => `s${i}.in`).join('\n') };
		const { pages } = await make(resume, { design: 'columns', photo: true });
		expect(misplaced(pages, 24)).toEqual([]);
		expect(pages.flatMap((page) => page.groups).filter((group) => group.marks.some((mark) => mark.kind === 'text' && /^s\d+\.in/.test(mark.text)))).toHaveLength(160);
	});

	it('goes on one page when asked, as long as it stays readable', async () => {
		const resume = sample();
		const jobs = resume.sections.find((s) => s.kind === 'experience')!;
		jobs.entries.push(...[1, 2].map((i) => ({ ...jobs.entries[0]!, id: `more${i}` })));
		const asDesigned = await make(resume);
		expect([asDesigned.pages.length, asDesigned.fits]).toEqual([2, true]);
		const one = await make(resume, { onePage: true });
		expect(one.pages).toHaveLength(1);
		const sizes = one.pages[0]!.groups.flatMap((group) => group.marks.flatMap((mark) => (mark.kind === 'text' ? [mark.size] : [])));
		expect(Math.min(...sizes)).toBeGreaterThanOrEqual(8.5);
		expect(misplaced(one.pages, 36)).toEqual([]);
		const tooLong = await make(long(), { onePage: true });
		expect([tooLong.pages.length > 2, tooLong.fits]).toEqual([true, false]);
	});

	it('sets a Hindi resume in letters that copy as they were typed', async () => {
		const resume: Resume = { ...blankResume('a4', 'hi', resumeHeadings.hi), name: 'प्रिया कुमारी', headline: 'वरिष्ठ लेखाकार' };
		resume.sections[0]!.text = 'आठ वर्षों का अनुभव, GST और Tally में दक्ष।';
		const read = await readPdf(await (await make(resume, { design: 'classic', tall: true })).pdf('hi'));
		expect(read.tagged).toEqual(['H1: प्रिया कुमारी', 'P: वरिष्ठ लेखाकार', 'H2: संक्षिप्त परिचय', 'P: आठ वर्षों का अनुभव, GST और Tally में दक्ष।']);
		expect(read.languages).toEqual(['hi']);
	});

	it('keeps Hindi with numbers in it inside the margins', async () => {
		for (const design of designs) {
			const resume = sample();
			resume.sections[0]!.text = 'गोदाम 1, 2 और 3 के लिए ₹12,50,000 का वार्षिक बजट सँभाला, 98% ऑर्डर समय पर पहुँचाए और 2021-22 में 1,200 नए ग्राहक जोड़े। '.repeat(6);
			const { pages } = await make(resume, { design, tall: true });
			const end = pages[0]!.width - resumeSizes(design, 0, true).right;
			for (const mark of textsOf(pages)) expect(mark.x + mark.width, mark.text).toBeLessThan(end + 0.6);
		}
	});

	it('names letters it can’t print instead of printing boxes', async () => {
		const problem = async (name: string) => {
			const fonts = await layoutFonts(ctx());
			const uses = everyUse([name], [RESUME_FACE.classic]);
			await loadDocumentFonts(fonts, uses);
			const { problem, symbols } = unprintable(fonts, uses);
			return problem ? renderMessage(problem) : symbols.join('');
		};
		expect(await problem('Ελένη Иван Łukasz தமிழ் ₹ ■')).toBe('');
		expect(await problem('॥ Asha ॥')).toBe('');
		expect(await problem('آشا ورما')).toContain('right to left');
		expect(await problem('山田太郎')).toContain('山');
		expect(await problem('Asha 🚀')).toBe('🚀');
		// An accent is part of its letter, and a keycap of its number.
		expect(await problem('Ọ̀ṣun Adébáyọ̀')).toBe('');
		expect(await problem('Asha A⃞')).toBe('A⃞');
		expect(await problem('Asha 1️⃣ 👩‍💻')).toBe('1️⃣👩‍💻');
		expect(await problem('Asha ܐ̈')).not.toBe('');
	});

	it('has the font for a sign or a full stop that ends up on a line of its own', async () => {
		const fonts = await layoutFonts(ctx());
		await loadDocumentFonts(fonts, everyUse(['वार्षिक बजट ₹5,00,000', 'আমি একজন software engineer।'], [RESUME_FACE.classic]));
		for (const bold of [false, true]) expect(fonts.unsupported(['₹5,00,000', 'engineer।', '।'], { family: 'cambria', bold })).toEqual([]);
	});
});

describe('a resume as a Word file', () => {
	it.each(designs)('%s: keeps its text, styles, links and paper', async (design) => {
		const { word } = await make(sample(), { design, photo: true, paper: 'letter' });
		const { paragraphs, document, part, names } = await readWord(await word());
		expect(paragraphs.filter((line) => line.startsWith('Title'))).toEqual(['Title: Asha Verma']);
		expect(paragraphs.filter((line) => line.startsWith('Heading1'))).toHaveLength(design === 'columns' ? 8 : 7);
		expect(paragraphs).toContain('Point: Run three warehouses with 45 people on two shifts');
		expect(paragraphs).toContain(design === 'classic' ? 'Heading2: Example Foods, Pune\tApr 2021 – Present' : 'Heading2: Operations manager\tApr 2021 – Present');
		expect(document).toContain('<w:pgSz w:w="12240" w:h="15840"');
		expect(part('word/_rels/document.xml.rels')).toContain('mailto:asha.verma@example.com');
		expect(part('word/styles.xml')).toContain('w:lang w:val="en-IN"');
		// LibreOffice takes a height without a rule for a fixed one, and cuts off photos and large names.
		for (const [spacing] of `${document}${part('word/styles.xml')}`.matchAll(/<w:spacing [^>]*w:line=[^>]*>/g)) expect(spacing).toContain('w:lineRule');
		expect(names.some((name) => /^word\/media\/.+\.jpg$/.test(name))).toBe(true);
		expect(names.some((name) => /^word\/media\/.+\.svg$/.test(name))).toBe(design === 'columns');
	});
});

describe('a saved resume', () => {
	const plainly = (resume: Resume) => JSON.parse(JSON.stringify(resume, (key, value: unknown) => (key === 'id' ? undefined : value))) as unknown;

	it('opens as it was saved', () => {
		const resume: Resume = { ...sample(), design: 'columns', colour: 'green', paper: 'letter', onePage: true, language: 'hi' };
		resume.sections[2]!.hidden = true;
		resume.sections.push({ ...blankSection('own', 'पुरस्कार'), text: 'एक\nदो' });
		expect(plainly(readResume(openWork('resume', saveWork('resume', resume))))).toEqual(plainly(resume));
	});

	it('takes nothing from a hostile file but text of the right length and known choices', () => {
		const work = JSON.parse(`{
			"name": {"toString": "x"}, "headline": "${'a'.repeat(5000)}", "phone": 7, "links": ["https://example.com"], "photo": "data:text/html,<script>1</script>",
			"design": "constructor", "colour": "__proto__", "paper": "a0", "language": "ar", "onePage": "yes", "extra": 1, "__proto__": {"hidden": true},
			"sections": [null, 1, [], {"kind": "evil", "heading": "\\u202eabc", "hidden": 1, "text": "ok", "entries": {"length": 9}},
				{"kind": "experience", "text": "no text here", "entries": [{"title": "<b>Job</b>", "from": null, "id": "x"}, "nothing"]}]
		}`) as Record<string, unknown>;
		(work.sections as unknown[]).push(...Array(500).fill({ kind: 'own', entries: Array(500).fill({ title: 'x' }) }));
		const resume = readResume(work);
		expect(resume).toMatchObject({ name: '', phone: '', links: '', photo: '', design: 'plain', colour: 'blue', paper: 'a4', language: 'en', onePage: false });
		expect(resume.headline).toHaveLength(RESUME_LIMITS.headline);
		expect(Object.keys(resume)).not.toContain('extra');
		expect(resume.sections.length).toBeLessThanOrEqual(RESUME_LIMITS.sections);
		expect(resume.sections[0]).toMatchObject({ kind: 'own', heading: 'abc', hidden: false, text: 'ok', entries: [] });
		expect(resume.sections[1]).toMatchObject({ kind: 'experience', text: '', entries: [{ title: '<b>Job</b>', from: '' }] });
		expect(resume.sections[2]!.entries).toHaveLength(RESUME_LIMITS.entries);
	});
});
