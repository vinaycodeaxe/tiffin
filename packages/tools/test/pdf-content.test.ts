import { PDFName } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { paints, scan } from '../src/lib/pdf-content';

const names = (content: string) => Object.fromEntries([...scan(content).uses].map(([kind, all]) => [kind, [...all.keys()].map(String)]));

describe('reading page content', () => {
	it('finds what it draws with, by operator', () => {
		// Names can be written with codes, and an operator can follow a number at once.
		expect(names('q 1 0 0 1 0 0cm /A#42 Do Q /Layer /OC exch')).toEqual({ XObject: ['/AB'] });
		expect(names('/OC/Layer BDC /P 0.5 -.5 .5-3 /P1 scn/G gs/S sh /Own cs')).toEqual({
			Properties: ['/Layer'],
			Pattern: ['/P1'],
			ExtGState: ['/G'],
			Shading: ['/S'],
			ColorSpace: ['/Own']
		});
	});

	it('takes nothing from comments, sentences and pictures inside the content', () => {
		expect(names('% /No Do\n(/No Do) Tj [(one \\) /No Do) 9 (two (nested) /No Do)] TJ <</MCID 0/X/No>> BDC')).toEqual({});
		// EI can also be part of a picture's data.
		const data = `${String.fromCharCode(0, 255)} EI ${String.fromCharCode(200, 7)} /No Do`;
		expect(names(`BI /W 1 /CS /Own ID ${data}\nEI Q /Yes Do`)).toEqual({ ColorSpace: ['/Own'], XObject: ['/Yes'] });
	});

	it('gives up on what it can’t follow', () => {
		for (const broken of ['(never closed Tj', '1 0 0 cm', '[1 2 Tj', '>> Do']) expect(() => scan(broken), broken).toThrow();
		expect([scan('/F 9 Tf (a) Tj'), scan('() Tj'), scan('q /F 9 Tf Q (a) Tj')].map((found) => found.borrowsFont)).toEqual([false, false, true]);
	});

	it('tells content that puts nothing on the page from the rest', () => {
		for (const content of ['q\n', 'Q', 'q 1 0 0 1 0 0 cm /GS gs', '/f 9 Tf', '1 0 0 rg 0 0 9 9 re W n']) expect(paints(content), content).toBe(false);
		for (const content of ['/X Do', '(a)Tj', '[(a)]TJ', "(a) '", '0 0 9 9 re f*', '0 0 m 9 9 l S', '/S sh']) expect(paints(content), content).toBe(true);
	});

	it('tells which letters a font shows', () => {
		const { uses } = scan('/F1 9 Tf q /F2 9 Tf (a\\142) Tj [<6364> -9 (e)] TJ (f) \' 1 2 (g) " Q (z) Tj');
		const letters = (name: string) => String.fromCharCode(...uses.get('Font')!.get(PDFName.of(name))!);
		expect([letters('F1'), letters('F2')]).toEqual(['z', 'abcdefg']);
	});

	it('tells where things are cut off, and whether that is a rectangle', () => {
		const box = '1 1 m 9 1 l 9 9 l 1 9 l h W n';
		const { drawn } = scan(`2 0 0 2 10 0 cm 0 0 5 5 re W n q ${box} /X Do Q /X Do 1 1 0 1 0 0 cm 0 0 9 9 re W n /X Do`);
		expect(drawn.map(({ clip }) => clip)).toEqual([
			{ box: [12, 2, 20, 10], rough: false },
			{ box: [10, 0, 20, 10], rough: false },
			{ box: [10, 0, 20, 10], rough: true }
		]);
	});
});
