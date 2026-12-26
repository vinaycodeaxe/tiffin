import { renderMessage } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import {
	BIODATA_LIMITS, biodataDesigns, biodataLanguages, biodataTexts, blankBiodata, blankField, blankGroup, fieldKeys, openings, printedBiodata, readBiodata, sampleBiodata,
	translateBiodata, type Biodata, type FieldKey
} from '../src/lib/biodata';
import { biodataDocx } from '../src/lib/biodata-docx';
import { archSide } from '../src/lib/biodata-art';
import { BIODATA_FACES, layoutBiodata, type BiodataLook } from '../src/lib/biodata-pages';
import { documentPdf, everyUse, layoutFonts, loadDocumentFonts, unprintable } from '../src/lib/document-pdf';
import { colourOf, documentPapers } from '../src/lib/document-text';
import { openWork, saveWork } from '../src/lib/work-file';
import { misplaced, readPdf, readWord } from './document-reading';
import { ctx } from './helpers';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, 3, 42, 2, 118, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 0xff, 0xd9]);
const designs = biodataDesigns.map((d) => d.id);

async function make(biodata: Biodata, more: Partial<BiodataLook> = {}) {
	const hindi = biodata.language === 'hi';
	const look: BiodataLook = { design: biodata.design, colour: colourOf(biodata.colour), ...documentPapers[biodata.paper], photo: true, tall: hindi, ...more };
	const fonts = await layoutFonts(ctx());
	await loadDocumentFonts(fonts, everyUse(biodataTexts(biodata), BIODATA_FACES));
	const printed = printedBiodata(biodata);
	const layout = layoutBiodata(printed, look, fonts, biodata.onePage);
	const photo = look.photo ? { photo: { jpeg: JPEG, alt: 'Photo' } } : {};
	return {
		...layout, fonts,
		pdf: () => documentPdf(layout.pages, { title: 'Biodata', language: biodata.language, script: hindi ? 'devanagari' : 'latin', ...photo }, ctx()),
		word: () => biodataDocx(printed, { look, tight: layout.tight, pages: layout.pages.length, title: 'Biodata', language: hindi ? 'hi-IN' : 'en-IN', ...photo }, fonts, async () => new Uint8Array([137, 80, 78, 71]))
	};
}

const field = (biodata: Biodata, key: FieldKey) => biodata.groups.flatMap((g) => g.fields).find((f) => f.key === key)!;
/** Every known field with something in it, and two long answers. */
function long(language: 'en' | 'hi'): Biodata {
	const biodata = sampleBiodata(blankBiodata('a4', language), '');
	const used = new Set(biodata.groups.flatMap((g) => g.fields.map((f) => f.key)));
	const words = language === 'hi' ? 'एक लंबा उत्तर जो कई पंक्तियों तक चलता है ' : 'A long answer that goes on for several lines ';
	biodata.groups[0]!.fields.push(...fieldKeys.filter((key) => !used.has(key)).map((key) => ({ ...blankField(key, language), value: key === 'about' || key === 'hopes' ? words.repeat(9) : 'Example' })));
	biodata.groups.push({ ...blankGroup('own', language), heading: 'More', fields: Array.from({ length: 14 }, (_, i) => ({ ...blankField('', language), label: `Own field ${i + 1}`, value: 'Example' })) });
	return biodata;
}

describe('a new biodata', () => {
	it('has no field for religion, community, caste or horoscope and no opening words until they’re added', () => {
		for (const language of biodataLanguages) {
			const blank = blankBiodata('a4', language);
			const keys = blank.groups.flatMap((g) => g.fields.map((f) => f.key));
			for (const key of ['religion', 'community', 'caste', 'subcaste', 'gotra', 'rashi', 'nakshatra', 'manglik', 'birthTime', 'birthPlace'] as const) expect(keys).not.toContain(key);
			expect([blank.opening, blank.photo, sampleBiodata(blank, '').opening]).toEqual(['', '', '']);
			// Until something is filled in, only the title is printed.
			expect(printedBiodata(blank)).toEqual({ opening: '', heading: blank.heading, name: '', groups: [] });
		}
		expect(openings.length).toBeGreaterThan(8);
	});

	it('changes its own labels to Hindi and back, and never a renamed one', () => {
		const biodata = blankBiodata('a4', 'en');
		field(biodata, 'interests').label = 'Hobbies';
		biodata.groups[2]!.heading = 'My family';
		translateBiodata(biodata, 'hi');
		expect([biodata.heading, biodata.groups[0]!.heading, field(biodata, 'birthDate').label]).toEqual(['बायोडाटा', 'व्यक्तिगत जानकारी', 'जन्म तिथि']);
		expect([biodata.groups[2]!.heading, field(biodata, 'interests').label]).toEqual(['My family', 'Hobbies']);
		translateBiodata(biodata, 'en');
		expect([biodata.heading, field(biodata, 'birthDate').label, biodata.language]).toEqual(['Biodata', 'Date of birth', 'en']);
	});

	it('sets the name large while it comes first, and as a field like any other once it’s moved or renamed', () => {
		const biodata = sampleBiodata(blankBiodata(), '');
		expect(printedBiodata(biodata).name).toBe('Asha Verma');
		const [name] = biodata.groups[0]!.fields.splice(0, 1);
		biodata.groups[0]!.fields.push(name!);
		expect(printedBiodata(biodata)).toMatchObject({ name: '', groups: [{ rows: expect.arrayContaining([{ label: 'Name', value: ['Asha Verma'] }]) as unknown }, {}, {}, {}] });
	});
});

describe('biodata pages', { timeout: 30_000 }, () => {
	it.each(designs.flatMap((design) => biodataLanguages.map((language) => [design, language] as const)))('%s in %s: one page of real text, with each label by its value', async (design, language) => {
		const biodata = { ...sampleBiodata(blankBiodata('a4', language), ''), design, opening: openings[9]! };
		const { pages, pdf } = await make(biodata);
		expect(pages).toHaveLength(1);
		expect(misplaced(pages, 40)).toEqual([]);
		const { tagged, fonts, links, languages } = await readPdf(await pdf());
		const [title, name, group, birth, email] = language === 'hi'
			? ['P: बायोडाटा', 'H1: आशा वर्मा', 'H2: व्यक्तिगत जानकारी', 'P: जन्म तिथि: 14 मार्च 1998', 'P: ईमेल: verma.family@example.com']
			: ['P: Biodata', 'H1: Asha Verma', 'H2: Personal details', 'P: Date of birth: 14 March 1998', 'P: Email: verma.family@example.com'];
		expect(tagged.filter((line) => line !== 'Figure:').slice(0, 5)).toEqual(['P: ॥ श्री गणेशाय नमः ॥', title, name, group, birth]);
		expect(tagged).toContain(email);
		expect(links).toEqual(['tel:+910000000000', 'mailto:verma.family@example.com']);
		expect(languages).toContain(language);
		for (const font of fonts) expect(font).toMatch(/^[A-Z]{6}\+(Carlito|Caladea|NotoSansDevanagari)/);
	});

	it.each(designs.flatMap((design) => biodataLanguages.map((language) => [design, language] as const)))('%s in %s: a long one goes on without a heading or a single row left alone', async (design, language) => {
		const { pages } = await make({ ...long(language), design, onePage: false });
		expect(pages.length).toBeGreaterThan(1);
		expect(misplaced(pages, 40)).toEqual([]);
		const rows = pages.at(-1)!.groups.filter((group) => group.role === 'P');
		expect(rows.length).toBeGreaterThan(1);
	});

	it('keeps a very long name in its row, where it can go on over the pages', async () => {
		const biodata = { ...sampleBiodata(blankBiodata(), ''), onePage: false };
		const name = Array.from({ length: 150 }, (_, i) => `name${i}`).join(' ');
		field(biodata, 'name').value = name;
		for (const design of designs) {
			const { pages, pdf } = await make({ ...biodata, design });
			expect(misplaced(pages, 40), design).toEqual([]);
			expect((await readPdf(await pdf())).tagged.join(' '), design).toContain(name);
		}
	});

	it('starts lower under the arch when a line is too long for its point, in Word too', async () => {
		const set = async (change: (biodata: Biodata) => void, photo = false) => {
			const biodata: Biodata = { ...sampleBiodata(blankBiodata(), ''), design: 'arch' };
			change(biodata);
			const { pages, word } = await make(biodata, { photo });
			const lines = pages[0]!.groups.flatMap((group) => (group.role === 'Artifact' ? [] : group.marks.flatMap((mark) => (mark.kind === 'text' ? [mark] : []))));
			for (const { text, x, y, width, size } of lines) {
				// The top of the capitals.
				const side = archSide(pages[0]!.width, y - size * 0.65) - 1;
				expect(Math.min(x, pages[0]!.width - x - width), text).toBeGreaterThan(side);
			}
			const start = Number(/<w:spacing [^>]*w:line="(\d+)" w:lineRule="exact"/.exec((await readWord(await word())).document)![1]) / 20;
			return { y: Math.round(lines[0]!.y), start };
		};
		const usual = await set(() => {});
		const long = await set((biodata) => (field(biodata, 'name').value = 'Lakshmi Venkata Subrahmanyam'));
		expect(long.y - usual.y).toBeGreaterThan(20);
		expect(long.start - usual.start).toBeCloseTo(long.y - usual.y, 0);
		await set((biodata) => (biodata.opening = 'With the blessings of our parents and all our grandparents'), true);
		// Without a name or a title, the first rows are up there.
		await set((biodata) => {
			biodata.heading = '';
			biodata.groups[0]!.fields.shift();
			field(biodata, 'birthDate').value = 'A long answer '.repeat(12);
		});
	});

	it('sets long lines of Hindi and digits under the arch, with and without spaces', async () => {
		for (const phone of ['पिता 98765 43210, माता 98765 43211, भाई 98765 43212, चाचा 98765 43213', 'मो.9876543210,9876543211,9876543212,9876543213,9876543214,9876543215', 'அப்பா98765432109876543211987654321298765432139876543214']) {
			const biodata: Biodata = { ...sampleBiodata(blankBiodata('a4', 'hi'), ''), design: 'arch' };
			field(biodata, 'phone').value = phone;
			field(biodata, 'birthDate').value = phone;
			const { pages } = await make(biodata);
			expect(misplaced(pages, 67), phone).toEqual([]);
		}
	});

	it('keeps every full stop of Bengali text, also after an English word', async () => {
		const biodata = sampleBiodata(blankBiodata(), '');
		const text = 'আমি কলকাতায় থাকি। আমি একজন software engineer।';
		field(biodata, 'interests').value = text;
		const { fonts, pdf } = await make(biodata);
		expect(unprintable(fonts, everyUse(biodataTexts(biodata), BIODATA_FACES)).symbols).toEqual([]);
		expect((await readPdf(await pdf())).tagged).toContain(`P: Interests: ${text}`);
	});

	it('leaves out empty and hidden parts, and has one page even with nothing in it', async () => {
		const biodata = sampleBiodata(blankBiodata(), '');
		biodata.groups[2]!.hidden = true;
		field(biodata, 'employer').value = ' \n ';
		const printed = printedBiodata(biodata);
		expect(printed.groups.map((g) => g.heading)).toEqual(['Personal details', 'Education and work', 'Contact details']);
		expect(printed.groups[1]!.rows.map((r) => r.label)).toEqual(['Education', 'Occupation', 'Place of work']);
		expect((await make({ ...blankBiodata(), heading: '' }, { photo: false })).pages).toHaveLength(1);
	});

	it('prints other Indian scripts, and says so when it can’t print a letter', async () => {
		const read = async (value: string) => {
			const biodata = sampleBiodata(blankBiodata(), '');
			field(biodata, 'homeTown').value = value;
			const { fonts, pdf } = await make(biodata);
			const { problem, symbols } = unprintable(fonts, everyUse(biodataTexts(biodata), BIODATA_FACES));
			return problem ? renderMessage(problem) : [...symbols, ...(await readPdf(await pdf())).tagged.filter((line) => line.startsWith('P: Home town'))].join(' ');
		};
		for (const town of ['અમદાવાદ, ગુજરાત', 'মালদহ', 'ਅੰਮ੍ਰਿਤਸਰ', 'కాకినాడ', 'ಮೈಸೂರು', 'തൃശ്ശൂർ', 'கோயம்புத்தூர்', 'ଭୁବନେଶ୍ୱର']) expect(await read(town)).toBe(`P: Home town: ${town}`);
		expect(await read('لکھنؤ')).toContain('right to left');
	});
});

describe('a biodata as a Word file', () => {
	it.each(designs)('%s: keeps rows, styles and languages', async (design) => {
		const { paragraphs, document, part, names } = await readWord(await (await make({ ...sampleBiodata(blankBiodata('a4', 'hi'), ''), design })).word());
		expect(paragraphs.filter((line) => line.startsWith('Title'))).toEqual(['Title: आशा वर्मा']);
		expect(paragraphs.filter((line) => line.startsWith('Heading1'))).toHaveLength(4);
		expect(paragraphs.map((line) => line.replace(/^Text: \t/, 'Text: '))).toContain('Text: जन्म तिथि:\t14 मार्च 1998');
		expect(part('word/styles.xml')).toContain('w:bidi="hi-IN"');
		expect(document).toContain('<w:pgSz w:w="11906" w:h="16838"');
		const only = { ...sampleBiodata(blankBiodata(), ''), design };
		for (const f of only.groups.flatMap((g) => g.fields)) if (f.key !== 'name') f.value = '';
		// The photo is there without a row to stand beside.
		expect((await readWord(await (await make(only)).word())).document).toContain('<pic:pic');
		for (const [spacing] of `${document}${part('word/styles.xml')}`.matchAll(/<w:spacing [^>]*w:line=[^>]*>/g)) expect(spacing).toContain('w:lineRule');
		// The border is on every page, behind the text and out of the way of typing.
		expect(names.filter((name) => name.endsWith('.svg')).length).toBe({ leaves: 1, arch: 2, weave: 1, plain: 0 }[design]);
	});
});

describe('a saved biodata', () => {
	const plainly = (biodata: Biodata) => JSON.parse(JSON.stringify(biodata, (key, value: unknown) => (key === 'id' ? undefined : value))) as unknown;

	it('opens as it was saved, own and renamed fields too', () => {
		const biodata: Biodata = { ...long('hi'), design: 'weave', colour: 'purple', paper: 'letter', onePage: false, opening: 'Our own words' };
		biodata.groups[1]!.hidden = true;
		expect(plainly(readBiodata(openWork('biodata', saveWork('biodata', biodata))))).toEqual(plainly(biodata));
	});

	it('takes nothing from a hostile file but text of the right length and known choices', () => {
		const biodata = readBiodata({
			opening: ['x'], heading: 'y'.repeat(9999), photo: 'https://example.com/me.jpg', design: 'toString', colour: 'gold', paper: null, language: 'fr', onePage: 0,
			groups: [7, { key: 'constructor', heading: 'a\u202eb', fields: [null, { key: 'hasOwnProperty', label: 'L'.repeat(999), value: { evil: 1 } }] }, ...Array<unknown>(400).fill({ fields: Array(400).fill({}) })]
		});
		expect(biodata).toMatchObject({ opening: '', photo: '', design: 'leaves', colour: 'red', paper: 'a4', language: 'en', onePage: true });
		expect(biodata.heading).toHaveLength(BIODATA_LIMITS.heading);
		expect(biodata.groups[0]).toMatchObject({ key: 'own', heading: 'ab', hidden: false, fields: [{ key: '', value: '' }] });
		expect(biodata.groups[0]!.fields[0]!.label).toHaveLength(BIODATA_LIMITS.label);
		expect(biodata.groups.length).toBeLessThanOrEqual(BIODATA_LIMITS.groups);
		expect(biodata.groups[1]!.fields).toHaveLength(BIODATA_LIMITS.fields);
	});
});
