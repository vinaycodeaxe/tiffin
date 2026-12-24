import { describe, expect, it } from 'vitest';
import { ToolRegistry, resolveParams, validateRecipe } from '@tiffin/core';
import { tools } from '../src';
import { checklist, decodeChecklist, encodeChecklist, invalidRule, report, type Reading } from '../src/lib/application';
import { checkKB, meetsSizeTarget, sizeTarget } from '../src/lib/byte-limits';

describe('application checks', () => {
	it('never rounds a file across either end of an ambiguous KB interval', () => {
		expect([9999, 10000, 10239, 10240, 20000, 20001, 20480, 20481].map((bytes) => checkKB(bytes, 10, 20)))
			.toEqual(['fail', 'review', 'review', 'pass', 'pass', 'review', 'review', 'fail']);
		expect([200000, 200001, 204800, 204801].map((bytes) => checkKB(bytes, 0, 200)))
			.toEqual(['pass', 'review', 'review', 'fail']);
		expect(checkKB(20100, 20, 20)).toBe('fail');
	});

	it('distinguishes a completed file from a missed or uncertain size target', () => {
		expect(meetsSizeTarget('image.compress', { mode: 'target', targetKB: 100 }, 102400)).toBe(true);
		expect(meetsSizeTarget('image.compress', { mode: 'target', targetKB: 100 }, 102401)).toBe(false);
		expect(meetsSizeTarget('image.compress', { mode: 'quality', targetKB: 100 }, 102401)).toBe(true);
		// A saved recipe without a minimum keeps its 1,024-byte target. A range has to hold however a form counts.
		expect(sizeTarget('image.compress', { mode: 'target', targetKB: 50, minKB: 0 })).toBeUndefined();
		expect(sizeTarget('image.compress', { mode: 'quality', targetKB: 50, minKB: 20 })).toBeUndefined();
		expect(sizeTarget('image.signature', { output: 'three-form', threeMinKB: 20, threeMaxKB: 100 })).toEqual({ min: 20, max: 100 });
		const range = { mode: 'target', targetKB: 50, minKB: 20 };
		expect(sizeTarget('image.compress', range)).toEqual({ min: 20, max: 50 });
		expect([20479, 20480, 50000, 50001].map((bytes) => meetsSizeTarget('image.compress', range, bytes))).toEqual([false, true, true, false]);
		expect(meetsSizeTarget('pdf.compress', { mode: 'target-kb', targetKB: 100 }, 102400)).toBe(false);
		expect(meetsSizeTarget('pdf.compress', { mode: 'target', targetMB: 1 }, 1048577)).toBe(false);
		expect(meetsSizeTarget('image.passport', { maxKb: 20 }, 20001)).toBe(false);
		expect(meetsSizeTarget('image.signature', { output: 'form' }, 9999)).toBe(false);
	});

	it('checks oriented pixels independently from size, extension and the unrounded ratio', () => {
		const { rules, preset } = checklist('gate-2027');
		const input: Reading = { format: 'jpeg', name: 'scan.JPG', bytes: 15000, width: 140, height: 60 };
		const check = (change: Partial<typeof input>) => report(rules.signature!, { ...input, ...change }, preset);
		expect(check({}).rows.filter((c) => c.verdict === 'fail').map((c) => c.label)).toEqual(['Width', 'Height', 'Width / height']);
		expect(check({ width: 275, height: 100 }).result).toBe('pass');
		expect(check({ width: 375, height: 100 }).result).toBe('pass');
		expect(check({ width: 376, height: 100 }).result).toBe('fail');
		expect(check({ width: 480, height: 160, name: 'scan.png' }).result).toBe('fail');
		expect(report(rules.photo!, { ...input, width: 200, height: 260 }, preset).result).toBe('pass');
		expect(report(rules.photo!, { ...input, width: 530, height: 690 }, preset).result).toBe('pass');
		expect(report(rules.photo!, { ...input, width: 531, height: 690 }, preset).result).toBe('fail');
	});

	it('only checks named supporting documents in the GATE reference, not custom PDFs', () => {
		const { rules, preset } = checklist('gate-2027');
		const pdf: Reading = { format: 'pdf', name: 'copy.pdf', bytes: 30000, pages: 2, signed: false };
		expect(report(rules.pdf!, pdf, preset).result).toBe('fail');
		expect(report(rules.pdf!, { ...pdf, name: 'CATEGORY.pdf' }, preset).result).toBe('pass');
		expect(report(rules.pdf!, pdf, 'custom').result).toBe('pass');
		expect(report({ format: 'pdf', maxPages: 1 }, pdf, 'custom').result).toBe('fail');
		expect(report({ format: 'pdf' }, { ...pdf, signed: true }, 'custom').result).toBe('review');
	});

	it('treats SSC live capture separately and does not impose pixel or ratio rules', () => {
		const { rules, preset } = checklist('ssc-chsl-2026');
		expect(rules.photo?.format).toBe('live');
		expect(report(rules.signature!, { format: 'jpeg', name: 'scan.jpg', bytes: 15000, width: 140, height: 60 }, preset).result).toBe('pass');
		expect(invalidRule({ format: 'image', minWidth: 30, maxWidth: 10 })).toMatch(/minimum/);
	});
});

describe('blank checklist links', () => {
	it('round-trips only the allowlisted fields, including partial sets', () => {
		const signature = { format: 'png', minKB: 5, maxWidth: 580, minRatio: 2.75, filename: 'private.png', bytes: 33333 } as const;
		const code = encodeChecklist({ preset: 'custom', rules: { signature } })!;
		expect(decodeChecklist(code)).toEqual({ preset: 'custom', rules: { signature: { format: 'png', minKB: 5, maxWidth: 580, minRatio: 2.75 } } });
		expect(code).not.toMatch(/private|33333/);
		for (const preset of ['gate-2027', 'ssc-chsl-2026', 'custom'] as const) {
			const original = checklist(preset);
			expect(decodeChecklist(encodeChecklist(original)!)).toEqual(original);
		}
	});

	it('rejects old versions, duplicate roles, unknown fields, noncanonical and out-of-range numbers', () => {
		for (const code of ['2~gate-2027', '1~constructor', '1~p,live~p,live', '1~s,live', '1~d,pdf,,,,,private', '1~d,pdf,5,4,,', '1~d,pdf,1,50001,,', '1~d,pdf,,NaN,,', '1~d,pdf,,1e2,,', '1~d,pdf,,2.5,,', '1~d,pdf,,20,,' + '0'.repeat(200)])
			expect(decodeChecklist(code), code).toBeNull();
	});
});

it('keeps version 1 recipes on their MB and fixed signature paths', () => {
	const registry = new ToolRegistry(tools);
	const steps = [
		{ tool: 'pdf.compress', v: 1, params: { mode: 'target', targetMB: 0.2 } },
		{ tool: 'image.signature', v: 1, params: { output: 'form' } }
	] as const;
	for (const step of steps) {
		expect(validateRecipe({ schema: 'recipe/1', name: 'Saved', steps: [step] }, registry)).toEqual([]);
		const params = resolveParams(registry.require(step.tool).params, step.params);
		expect(params).toMatchObject(step.params);
		expect(sizeTarget(step.tool, params)).toEqual(step.tool === 'image.signature' ? { min: 10, max: 20 } : undefined);
	}
});
