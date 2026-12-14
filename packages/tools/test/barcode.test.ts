import { describe, expect, it } from 'vitest';
import { barcodeFileName, barcodeInputs, eanCheckDigit, firstCell, moduleScale, normalizeFormat, prepareValue } from '../src/lib/barcode';

describe('barcode values', () => {
	it('computes GS1 check digits', () => {
		expect(eanCheckDigit('400638133393')).toBe(1);
		expect(eanCheckDigit('590123412345')).toBe(7);
		expect(eanCheckDigit('03600029145')).toBe(2);
	});

	it('adds and verifies EAN-13 and UPC-A check digits', () => {
		expect(prepareValue('590123412345', 'EAN13')).toMatchObject({ value: '5901234123457', note: 'check digit 7 added' });
		expect(prepareValue(' 5901234123457 ', 'EAN13')).toEqual({ input: ' 5901234123457 ', value: '5901234123457' });
		expect(prepareValue('5901234123450', 'EAN13').error).toMatch(/should be 7/);
		expect(prepareValue('59012', 'EAN13').error).toMatch(/12 or 13 digits, not 5/);
		expect(prepareValue('59O1234123457', 'EAN13').error).toMatch(/digits only/);
		expect(prepareValue('036000-29145', 'UPCA').value).toBe('036000291452');
	});

	it('normalises Code 39, ITF and Code 128', () => {
		expect(prepareValue('abc-12', 'Code39')).toMatchObject({ value: 'ABC-12', note: 'changed to capitals' });
		expect(prepareValue('a_b', 'Code39').error).toMatch(/Code 39 allows/);
		expect(prepareValue('12345', 'ITF')).toMatchObject({ value: '012345' });
		expect(prepareValue('1234', 'ITF')).toEqual({ input: '1234', value: '1234' });
		expect(prepareValue('SKU-42/b', 'Code128')).toEqual({ input: 'SKU-42/b', value: 'SKU-42/b' });
		expect(prepareValue('naïve', 'Code128').error).toMatch(/ASCII/);
		expect(prepareValue('नमस्ते', 'QRCode').error).toBeUndefined();
		expect(prepareValue('x'.repeat(3000), 'QRCode').error).toMatch(/Too long/);
		expect(prepareValue('   ', 'Code128').error).toBe('Nothing to encode');
	});

	it('reads one value per line, CSV first columns and whole texts', () => {
		expect(barcodeInputs('a\r\n\n b \nc', { perLine: true })).toEqual(['a', 'b', 'c']);
		expect(barcodeInputs('sku,name\n"A,1",Tea\nB2,Rice\n', { perLine: true, delimiter: ',', header: true })).toEqual(['A,1', 'B2']);
		expect(barcodeInputs('line 1\nline 2\n', { perLine: false })).toEqual(['line 1\nline 2']);
		expect(firstCell('"say ""hi""",x')).toBe('say "hi"');
		expect(firstCell('a\tb', '\t')).toBe('a');
	});

	it('names files after their values', () => {
		expect(barcodeFileName('5901234123457', 0, 'png')).toBe('5901234123457.png');
		expect(barcodeFileName('SKU 42/b', 1, 'svg')).toBe('SKU-42-b.svg');
		expect(barcodeFileName('https://example.com/a-very-long-link/that-keeps-going', 2, 'png')).toBe('barcode-003.png');
		expect(barcodeFileName('///', 4, 'png')).toBe('barcode-005.png');
	});

	it('picks sensible module sizes', () => {
		expect(normalizeFormat('nope')).toBe('Code128');
		expect(moduleScale('EAN13', 'medium')).toBe(3);
		expect(moduleScale('QRCode', 'large')).toBe(14);
	});
});
