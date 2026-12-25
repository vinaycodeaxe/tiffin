import { degrees, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFRadioGroup, PDFString, PDFTextField } from '@cantoo/pdf-lib';
import { renderMessage } from '@tiffin/core';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { applyEdits } from '../src/lib/pdf-edit';
import { existingForm, fieldProblems, fieldsFrom, findBlanks, freeName, makeForm, textRuns, type FieldKind, type NewField } from '../src/lib/pdf-form';
import { reviewPdf } from '../src/lib/pdf-review';
import { sampleSignUp } from '../src/lib/pdf-samples';
import { pageTexts } from '../src/lib/pdfjs';
import { u8Part } from '../src/lib/util';
import { bytes, file, pdfLines } from './helpers';

const n = PDFName.of;
const signal = new AbortController().signal;
const open = async (doc: PDFDocument | Uint8Array) => reviewPdf(file('sheet.pdf', 'application/pdf', u8Part(doc instanceof Uint8Array ? doc : await doc.save())), signal);

let next = 0;
const field = (kind: FieldKind, name: string, more: Partial<NewField> = {}): NewField => ({
	id: String(next++), kind, page: 0, x: 20, y: 30, w: 120, h: 20, name, label: '', required: false, options: kind === 'select' ? ['Small', 'Large'] : [], option: '', size: 12, ...more
});

async function build(pages: PDFDocument | Uint8Array, fields: NewField[], outline = true) {
	const made = await makeForm(await open(pages), fields, outline, 'form.pdf', signal);
	const data = await bytes(made);
	return { data, doc: await PDFDocument.load(data) };
}

async function blankDoc(pages = 1) {
	const doc = await PDFDocument.create({ updateMetadata: false });
	for (let i = 0; i < pages; i++) doc.addPage([300, 400]).drawText('Sheet', { x: 20, y: 380, size: 10 });
	return doc;
}

/** Text and fields as pdf.js places them on the page the reader sees. */
async function shown(data: Uint8Array, index = 0) {
	const task = getDocument({ data: data.slice(), verbosity: VerbosityLevel.ERRORS });
	const texts = await pageTexts((await task.promise) as never, index + 1);
	const page = await (await task.promise).getPage(index + 1);
	const view = page.getViewport({ scale: 1 });
	const fields = (await page.getAnnotations()).map((a) => {
		const [x0, y0] = view.convertToViewportPoint(a.rect[0], a.rect[1]) as [number, number];
		const [x1, y1] = view.convertToViewportPoint(a.rect[2], a.rect[3]) as [number, number];
		return { name: a.fieldName as string, label: a.alternativeText as string, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
	});
	await task.destroy();
	return { texts, fields };
}

const NAMES = { text: 'Text', multiline: 'Long text', check: 'Tick box', choice: 'Choice', select: 'List' };

describe('PDF form maker', () => {
	it('writes every kind of field so that it can be filled in, in the order given', async () => {
		const fields = [
			field('select', 'Size', { y: 200, required: true }),
			field('text', 'Name', { label: 'Your full name', required: true }),
			field('multiline', 'Notes', { y: 230, h: 60 }),
			field('check', 'Tea', { y: 60, w: 14, h: 14 }),
			field('choice', 'When', { y: 80, w: 14, h: 14, option: 'Morning', required: true }),
			field('choice', 'When', { y: 100, w: 14, h: 14, option: 'All day' })
		];
		const { data, doc } = await build(await blankDoc(), fields);
		const form = doc.getForm();
		expect(form.getFields().map((f) => [f.constructor.name.replace(/^_/, ''), f.getName(), f.isRequired()])).toEqual([
			['PDFDropdown', 'Size', true], ['PDFTextField', 'Name', true], ['PDFTextField', 'Notes', false], ['PDFCheckBox', 'Tea', false], ['PDFRadioGroup', 'When', true]
		]);
		expect((form.getField('Size') as PDFDropdown).getOptions()).toEqual(['Small', 'Large']);
		expect((form.getField('Notes') as PDFTextField).isMultiline()).toBe(true);
		expect((form.getField('When') as PDFRadioGroup).getOptions()).toEqual(['Morning', 'All day']);

		const { fields: placed } = await shown(data);
		expect(placed.map((f) => f.name)).toEqual(['Size', 'Name', 'Notes', 'Tea', 'When', 'When']);
		expect(placed[1]).toMatchObject({ label: 'Your full name', x: 20, y: 30, w: 120, h: 20 });
		expect(placed[5]!.label).toBe('When: All day');

		const filled = await applyEdits(data, 'form.pdf', { items: [], values: { Name: 'Ana Lopes', Tea: true, When: 'All day', Size: 'Large' } });
		const answers = (await PDFDocument.load(filled)).getForm();
		expect((answers.getField('Name') as PDFTextField).getText()).toBe('Ana Lopes');
		expect((answers.getField('Tea') as PDFCheckBox).isChecked()).toBe(true);
		expect((answers.getField('When') as PDFRadioGroup).getSelected()).toBe('All day');
		expect((answers.getField('Size') as PDFDropdown).getSelected()).toEqual(['Large']);
	});

	it.each([0, 90, 180, 270])('puts fields where they were placed on a cropped page turned by %s°', async (angle) => {
		const doc = await blankDoc(2);
		const page = doc.getPage(1);
		page.setCropBox(30, 40, 200, 300);
		page.setRotation(degrees(angle));
		const { data, doc: made } = await build(doc, [field('text', 'Name', { page: 1, x: 12, y: 25, w: 90, h: 18 })]);
		const [placed] = (await shown(data, 1)).fields;
		for (const [key, value] of Object.entries({ x: 12, y: 25, w: 90, h: 18 })) expect(placed![key as 'x']).toBeCloseTo(value, 3);
		const widget = made.getPage(1).node.Annots()!.lookup(0, PDFDict);
		expect(String(widget.lookup(n('MK'), PDFDict).lookup(n('R')) ?? 0)).toBe(String(angle));
		expect(made.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
	});

	it('keeps answers in any script by listing them beside numbered buttons', async () => {
		const { data, doc } = await build(await blankDoc(), [field('choice', 'भाषा', { option: 'हिन्दी' }), field('choice', 'भाषा', { y: 80, option: 'Français' }), field('select', 'Prix', { y: 120, options: ['₹100', '€2'] })]);
		const group = doc.getForm().getField('भाषा') as PDFRadioGroup;
		expect(group.getOptions()).toEqual(['हिन्दी', 'Français']);
		expect((doc.getForm().getField('Prix') as PDFDropdown).getOptions()).toEqual(['₹100', '€2']);
		const filled = await PDFDocument.load(await applyEdits(data, 'form.pdf', { items: [], values: { भाषा: 'Français' } }));
		expect((filled.getForm().getField('भाषा') as PDFRadioGroup).getSelected()).toBe('Français');
	});

	it('adds to a form that is already there and leaves its fields as they were', async () => {
		const doc = await blankDoc();
		const old = doc.getForm().createTextField('Address.Street');
		old.setText('9 Canal Street');
		old.addToPage(doc.getPage(0), { x: 20, y: 300, width: 100, height: 20 });
		const { data, doc: made } = await build(doc, [field('text', 'Town', { y: 160 })]);
		expect((made.getForm().getField('Address.Street') as PDFTextField).getText()).toBe('9 Canal Street');
		expect((await shown(data)).fields.map((f) => f.name)).toEqual(['Address.Street', 'Town']);
		expect([...existingForm(made).names]).toEqual(['Address', 'Address.Street', 'Town']);
		expect(existingForm(made).count).toBe(2);
		await expect(build(doc, [field('text', 'Address')])).rejects.toThrow(/already has a field/);
	});

	it('says what is wrong with each field before anything is written', () => {
		const list = [
			field('text', ' '), field('text', 'a.b'), field('text', 'Taken'), field('text', 'Same'), field('check', 'Same'),
			field('select', 'Few', { options: ['One', ' '] }), field('select', 'Twice', { options: ['One', 'One'] }),
			field('choice', 'When', { option: 'Now' }), field('choice', 'When', { option: 'Now' }), field('choice', 'When'), field('choice', 'When', { option: 'Later' })
		];
		const problems = fieldProblems(list, new Set(['Taken']));
		expect(list.map((f) => (problems.has(f.id) ? renderMessage(problems.get(f.id)!) : ''))).toEqual([
			expect.stringMatching(/a name/), expect.stringMatching(/full stops/), expect.stringMatching(/already has.*Taken/), '', expect.stringMatching(/needs its own name/),
			expect.stringMatching(/at least two/), expect.stringMatching(/same answer twice/), '', expect.stringMatching(/same answer/), expect.stringMatching(/stands for/), ''
		]);
	});

	it('tells two questions apart by more than the name, which is the same while one is typed', () => {
		const button = (group: string, name: string, option: string) => field('choice', name, { group, option });
		// "Q10" on its way, with "Q1" already there.
		const typing = [button('a', 'Q1', 'Yes'), button('a', 'Q1', 'No'), button('b', 'Q1', 'Yes'), button('b', 'Q1', 'No')];
		const problems = fieldProblems(typing);
		expect(typing.map(({ id }) => problems.has(id))).toEqual([false, false, true, true]);
		expect(renderMessage(problems.get(typing[2]!.id)!)).toMatch(/needs its own name/);
		expect(fieldProblems(typing.map((f) => (f.group === 'b' ? { ...f, name: 'Q10' } : f))).size).toBe(0);
	});

	it('refuses signed and XFA forms, empty lists and cancelled work', async () => {
		const xfa = await blankDoc();
		xfa.catalog.set(n('AcroForm'), xfa.context.obj({ Fields: [], XFA: PDFString.of('<xdp/>') }));
		await expect(build(xfa, [field('text', 'Name')])).rejects.toThrow(/XFA/);
		const signed = await blankDoc();
		signed.context.register(signed.context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8] }));
		await expect(build(signed, [field('text', 'Name')])).rejects.toThrow(/signed/);
		await expect(build(await blankDoc(), [])).rejects.toThrow(/at least one/);
		await expect(makeForm(await open(await blankDoc()), [field('text', 'Name')], true, 'x.pdf', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('keeps a field inside the page however it was dragged', async () => {
		const { data } = await build(await blankDoc(), [field('text', 'Out', { x: 280, y: -20, w: 90, h: 2 })]);
		expect((await shown(data)).fields[0]).toMatchObject({ x: 210, y: 0, w: 90, h: 8 });
	});
});

describe('finding places to fill in', () => {
	it('finds the empty boxes and circles of a printed form and names them after the text beside them', async () => {
		const sheet = await sampleSignUp();
		const page = (await PDFDocument.load(sheet)).getPage(0);
		const blanks = findBlanks(page, 0, (await shown(sheet)).texts);
		const fields = fieldsFrom(blanks, 0, new Set(['T-shirt size']), NAMES, () => String(next++));
		expect(fields.map((f) => [f.kind, f.name, f.option])).toEqual([
			['text', 'Your name', ''], ['text', 'Email or phone', ''],
			['choice', 'When can you help?', 'Morning'], ['choice', 'When can you help?', 'Afternoon'], ['choice', 'When can you help?', 'All day'],
			['check', 'Serve tea', ''], ['check', 'Show visitors round', ''], ['check', 'Set up tables', ''],
			['text', 'T-shirt size 2', ''], ['multiline', 'Anything we should know?', '']
		]);
		expect(fields[0]).toMatchObject({ x: 60, w: 475, h: 26, size: 12 });
		const { data } = await build(sheet, fields);
		expect((await shown(data)).fields).toHaveLength(10);
		expect(await pdfLines(data)).toEqual(await pdfLines(sheet));
	});

	it.each([90, 180, 270])('finds the same places when the page is turned by %s° and its content is turned back', async (angle) => {
		const upright = await PDFDocument.load(await sampleSignUp());
		const [w, h] = [595, 842];
		const doc = await PDFDocument.create();
		const page = doc.addPage(angle % 180 ? [h, w] : [w, h]);
		page.setRotation(degrees(angle));
		const sheet = await doc.embedPage(upright.getPage(0));
		page.drawPage(sheet, { x: angle === 90 || angle === 180 ? (angle === 90 ? h : w) : 0, y: angle === 180 ? h : angle === 270 ? w : 0, rotate: degrees(angle) });
		const { texts } = await shown(await doc.save());
		const blanks = findBlanks(page, 0, texts);
		expect(blanks.map(({ kind, label }) => [kind, label]).slice(0, 5)).toEqual([['text', 'Your name'], ['text', 'Email or phone'], ['choice', 'Morning'], ['choice', 'Afternoon'], ['choice', 'All day']]);
		expect(blanks[0]).toMatchObject({ x: expect.closeTo(60, 0), y: expect.closeTo(150, 0), w: expect.closeTo(475, 0) });
	});

	it('takes a writing line as a field, but not the rule under a heading, a box with text in it or a clip', async () => {
		const doc = await PDFDocument.create();
		const page = doc.addPage([400, 400]);
		page.drawText('Report', { x: 40, y: 350, size: 20 });
		page.drawLine({ start: { x: 40, y: 344 }, end: { x: 360, y: 344 } });
		page.drawText('Signed by', { x: 40, y: 200, size: 11 });
		page.drawLine({ start: { x: 110, y: 198 }, end: { x: 300, y: 198 } });
		page.drawRectangle({ x: 40, y: 100, width: 200, height: 40, borderWidth: 1 });
		page.drawText('Office use only', { x: 50, y: 116, size: 11 });
		const data = await doc.save();
		const [blank, ...rest] = findBlanks(page, 0, (await shown(data)).texts);
		expect(rest).toEqual([]);
		expect(blank).toMatchObject({ kind: 'text', label: 'Signed by', x: 110, w: 190 });
	});

	it('knows where one question with circles ends and the next begins', async () => {
		const doc = await PDFDocument.create();
		const page = doc.addPage([500, 500]);
		const write = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 11 });
		const answer = (text: string, x: number, y: number) => {
			page.drawCircle({ x: x + 5, y: y + 4, size: 5, borderWidth: 1 });
			write(text, x + 16, y);
		};
		// A question on each line, all lined up.
		for (const [i, [question, ...answers]] of [['Gender', 'Female', 'Male'], ['Married', 'Yes', 'No'], ['Own a vehicle', 'Yes', 'No']].entries()) {
			write(question!, 40, 460 - i * 28);
			for (const [k, text] of answers.entries()) answer(text, 160 + k * 80, 460 - i * 28);
		}
		// One question with its answers in two columns, one of them in two lines, and one more right below it.
		write('Meal', 40, 360);
		for (const [i, text] of ['Rice', 'Bread', 'Soup with', 'Fruit'].entries()) answer(text, 40 + (i % 2) * 150, 342 - (i >> 1) * 20);
		write('lentils', 56, 310);
		write('Drink', 40, 292);
		for (const [i, text] of ['Tea', 'Water'].entries()) answer(text, 40, 274 - i * 20);
		// Two questions side by side.
		write('Seat', 40, 200);
		write('Day', 200, 200);
		for (const [i, [seat, day]] of [['Front', 'Friday'], ['Back', 'Sunday']].entries()) {
			answer(seat!, 40, 180 - i * 20);
			answer(day!, 200, 180 - i * 20);
		}
		const data = await doc.save();
		const fields = fieldsFrom(findBlanks(page, 0, (await shown(data)).texts), 0, new Set(), NAMES, () => String(next++));
		const questions = new Map<string, string[]>();
		for (const { name, option } of fields) questions.set(name, [...(questions.get(name) ?? []), option]);
		expect(Object.fromEntries(questions)).toEqual({
			Gender: ['Female', 'Male'], Married: ['Yes', 'No'], 'Own a vehicle': ['Yes', 'No'],
			Meal: ['Rice', 'Bread', 'Soup with', 'Fruit'], Drink: ['Tea', 'Water'], Seat: ['Front', 'Back'], Day: ['Friday', 'Sunday']
		});
		expect(new Set(fields.map(({ group }) => group)).size).toBe(7);
	});

	it('asks one question in each row of a table, on each half of a line and for each number of an answer sheet', async () => {
		const doc = await PDFDocument.create();
		const questions = async (draw: (write: (text: string, x: number, y: number) => void, circle: (x: number, y: number, answer?: string) => void) => void) => {
			const page = doc.addPage([500, 500]);
			const write = (text: string, x: number, y: number) => page.drawText(text, { x, y: 500 - y, size: 11 });
			draw(write, (x, y, answer) => {
				page.drawCircle({ x: x + 5, y: 504 - y, size: 5, borderWidth: 1 });
				if (answer) write(answer, x + 16, y);
			});
			const index = doc.getPageCount() - 1;
			const found = new Map<string, string[]>();
			for (const { name, option } of fieldsFrom(findBlanks(page, index, (await shown(await doc.save(), index)).texts), index, new Set(), NAMES, () => String(next++))) found.set(name, [...(found.get(name) ?? []), option]);
			return Object.fromEntries(found);
		};
		const rates = ['Poor', 'Fair', 'Good', 'Great'];
		// Close to the first circle, far from it, and in two lines.
		expect(await questions((write, circle) => {
			for (const [k, rate] of rates.entries()) write(rate, 274 + k * 55, 60);
			for (const [i, item] of ['The staff at the gate were friendly', 'Food', 'Service'].entries()) {
				write(item, 40, 90 + i * 30);
				for (const k of rates.keys()) circle(280 + k * 55, 90 + i * 30);
			}
			write('The rooms and the hall', 40, 194);
			write('were clean', 40, 207);
			for (const k of rates.keys()) circle(280 + k * 55, 200);
		})).toEqual({ 'The staff at the gate were friendly': rates, Food: rates, Service: rates, 'The rooms and the hall were clean': rates });
		expect(await questions((write, circle) => {
			for (const [x, question, ...answers] of [[40, 'Gender:', 'Male', 'Female'], [250, 'Married:', 'Yes', 'No']] as const) {
				write(question, x, 100);
				for (const [k, answer] of answers.entries()) circle(x + 55 + k * 60, 100, answer);
			}
			write('Food', 40, 130);
			write('Service', 40, 150);
			for (const y of [130, 150]) for (const [k, answer] of ['Good', 'Bad'].entries()) circle(300 + k * 60, y, answer);
			for (const x of [40, 250]) for (const [k, answer] of ['Yes', 'No'].entries()) circle(x + k * 60, 220, answer);
			write('Do you smoke?', 40, 202);
			write('Do you drive?', 250, 202);
		})).toEqual({ Gender: ['Male', 'Female'], Married: ['Yes', 'No'], Food: ['Good', 'Bad'], Service: ['Good', 'Bad'], 'Do you smoke?': ['Yes', 'No'], 'Do you drive?': ['Yes', 'No'] });
		// Two blocks, with the numbers 18 points in front of the circles.
		expect(await questions((write, circle) => {
			for (let i = 0; i < 6; i++) {
				const [x, y] = [40 + Math.floor(i / 3) * 180, 100 + (i % 3) * 20];
				write(String(i + 1), x, y);
				for (let k = 0; k < 3; k++) circle(x + 24 + k * 24, y);
			}
		})).toEqual(Object.fromEntries([1, 2, 3, 4, 5, 6].map((number) => [number, ['1', '2', '3']])));
	});

	it('joins split words, keeps columns apart and never repeats a name', () => {
		const piece = (text: string, x: number, y = 0, w = text.length * 5) => ({ text, x, y, w, h: 10 });
		expect(textRuns([piece('First', 0), piece('name', 28), piece('Town', 200), piece('Next', 0, 20)]).map((run) => run.text)).toEqual(['First name', 'Town', 'Next']);
		expect(freeName('Tel. no.', new Set(['Tel no']), 'Text')).toBe('Tel no 2');
		expect(freeName(' ', new Set(), 'Text')).toBe('Text');
	});
});
