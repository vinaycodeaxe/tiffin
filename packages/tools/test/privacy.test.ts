import { describe, expect, it } from 'vitest';
import { cleanLink } from '../src/security/clean-link';
import { inspectFile } from '../src/security/inspect';
import { readUtf8 } from '../src/security/private-text';
import { redact, suggestions } from '../src/security/redact';
import { file } from './helpers';

describe('file evidence', () => {
	it('keeps original declarations separate from a handoff’s inferred MIME and dimensions', async () => {
		const header = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 0, 0, 0, 0, 32]);
		expect((await inspectFile(file('scan.png', 'image/png', header))).status).toBe('No mismatch found');
		expect(await inspectFile(file('scan.jpg', 'image/png', new Uint8Array([255, 216, 255, 224, 0, 16]))))
			.toMatchObject({ evidence: 'image/jpeg', status: 'Mismatch', conflicts: ['declared type'] });
		const input = file('scan.PDF', 'application/pdf', header);
		input.type = 'image/png';
		expect(await inspectFile(input)).toMatchObject({
			status: 'Mismatch', extension: 'pdf', declared: 'application/pdf', evidence: 'image/png',
			dimensions: { width: 256, height: 32 }, conflicts: ['extension', 'declared type'], size: 24
		});
		const pdf = await inspectFile(file('report', '', '%PDF-1.7\n'));
		expect(pdf).toMatchObject({ status: 'Signature only', pdfVersion: '1.7', expected: null });
	});

	it('does not fill gaps in the byte evidence from the filename', async () => {
		for (const data of ['', 'text', new Uint8Array([0, 1, 2, 3]), new Uint8Array([137, 80, 78, 71])]) {
			expect((await inspectFile(file('photo.png', 'image/png', data))).status).toBe('Unknown');
		}
		for (const data of ['PK\x03\x04', '\0\0\0\x20ftypisom', new Uint8Array([208, 207, 17, 224, 161, 177, 26, 225])]) {
			expect((await inspectFile(file('data.xlsx', '', data))).status).toBe('Ambiguous');
		}
	});
});

describe('tracking fields', () => {
	it('removes only chosen occurrences, preserving raw bytes, fragment and all unknown names', () => {
		const input = 'https://EXAMPLE.invalid:443/a%2fb?tag=red%20blue&tag=~&utm_source=a&plain=one+two&%75tm_source=b&utm_custom=keep#x?fbclid=k';
		const found = cleanLink(input);
		expect(found.output).toBe(input);
		expect(found.fields.map((f) => f.index)).toEqual([2, 4]);
		expect(cleanLink(input, [1, 2, 5]).output).toBe(input.replace('utm_source=a&', ''));
		expect(cleanLink('https://sample.invalid/?fbclid=x#part', [0]).output).toBe('https://sample.invalid/#part');
	});

	it('leaves signed, ambiguous and non-web links alone even when tracking fields were selected', () => {
		for (const input of [
			...['X-Amz-Signature', '%73ig', 'token', 'X-Goog-Credential', 'Policy', 'api_key', 'Expires', 'custom_sig'].map((k) => `https://sample.invalid/?utm_source=a&${k}=b`),
			'http://example.invalid/a?utm_campaign=%ZZ', 'https://example.invalid/?utm_source=a;sig=b',
			'https://example.invalid/?utm_source=a#access_token=sample', 'https://example.invalid/signed?utm_source=b',
			'http://u@example.invalid/?gclid=id', 'file:///tmp/?utm_source=x', 'not a URL', 'https:///a?fbclid=1'
		]) {
			expect(cleanLink(input, [0]), input).toMatchObject({ output: input, fields: [] });
		}
	});
});

describe('plain text review', () => {
	it('reopens redactions, merges overlaps and flags remaining dismissed suggestions', async () => {
		const text = 'Nori at alpha@example.invalid\nKeep beta@example.invalid';
		const [first, second] = suggestions(text);
		expect(second?.text).toBe('beta@example.invalid');
		const result = await redact(text, [first!, { start: 0, end: 10 }], 'label');
		expect(result).toMatchObject({ count: 1, remaining: 1 });
		expect(await result.file.blob.text()).toBe('[REDACTED]\nKeep beta@example.invalid');
		expect(text).toContain('Nori at alpha');
		expect(suggestions('2026-10-10 ' + 'X'.repeat(100_000))).toEqual([]);
	});

	it('rejects malformed text, stale or split character ranges, and oversized input without truncating', async () => {
		await expect(redact('x🪴', [{ start: 1, end: 2 }], 'block')).rejects.toThrow(/complete/);
		await expect(redact('old', [{ start: 0, end: 4 }], 'block')).rejects.toThrow();
		await expect(readUtf8(new Blob([new Uint8Array([0xff])]), 100)).rejects.toThrow(/UTF-8/);
		await expect(readUtf8(new Blob(['12345']), 4)).rejects.toThrow(/larger/);
		expect(() => suggestions('a'.repeat(131_073))).toThrow(/131,072/);
	});
});
