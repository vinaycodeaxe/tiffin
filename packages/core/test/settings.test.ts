import { describe, expect, it } from 'vitest';
import { applySettings, linkSettings, readSettings, writeSettings } from '../src/settings';
import type { ParamSpec, ToolMeta } from '../src/types';

const params: ParamSpec[] = [
	{ id: 'mode', label: 'Mode', type: 'select', default: 'quality', options: [{ value: 'quality', label: 'By quality' }, { value: 'target', label: 'Fit a size' }] },
	{ id: 'targetKB', label: 'Size', type: 'number', default: 200, min: 5, max: 50000, showIf: { param: 'mode', equals: 'target' } },
	{ id: 'quality', label: 'Quality', type: 'range', default: 78, min: 10, max: 100, showIf: { param: 'mode', equals: 'quality' } },
	{ id: 'keep', label: 'Keep', type: 'boolean', default: true, start: false },
	{ id: 'pages', label: 'Pages', type: 'text', default: 'all' },
	{ id: 'area', label: 'Area', type: 'number', default: 0, hidden: true },
	{ id: 'color', label: 'Colour', type: 'color', default: '#ffffff' },
	{ id: 'strip', label: 'Remove the location', type: 'boolean', default: false, guard: 'on' },
	{ id: 'blur', label: 'Blur', type: 'range', default: 60, min: 10, max: 100, guard: 'up' },
	{ id: 'lock', label: 'Lock', type: 'select', default: 'strong', guard: ['strong'], options: [{ value: 'strong', label: 'Strong' }, { value: 'weak', label: 'Weak' }] },
	{ id: 'level', label: 'Level', type: 'select', default: 'a', secret: true, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
	{ id: 'password', label: 'Password', type: 'password', default: '', secret: true }
];
const tool = { kind: 'transform', params } as const;
const read = (given: string | Record<string, unknown>) => readSettings(tool, given);

describe('settings in links', () => {
	it('carries only closed choices, numbers and colours, and nothing of a private workspace or a studio', () => {
		expect(linkSettings(tool).map((p) => p.id)).toEqual(['mode', 'targetKB', 'quality', 'keep', 'color', 'strip', 'blur', 'lock']);
		const all = { mode: 'target', targetKB: 50, keep: true, pages: '1-3', area: 5, color: '#FF0000', level: 'b', password: 'secret' };
		expect(writeSettings(tool, all)).toBe('mode=target&targetKB=50&keep=true&color=%23FF0000');
		for (const other of [{ ...tool, privateWorkspace: true }, { ...tool, kind: 'studio' }] as Pick<ToolMeta, 'kind' | 'privateWorkspace' | 'params'>[]) {
			expect(writeSettings(other, all)).toBe('');
			expect(readSettings(other, 'mode=target')).toEqual({});
		}
	});

	it('writes what a run would use, unless the tool starts with it or it has no effect', () => {
		expect(writeSettings(tool, { mode: 'quality', quality: 78, targetKB: 50, keep: false })).toBe('');
		expect(writeSettings(tool, { mode: 'target', targetKB: '37.5', quality: 40, keep: false })).toBe('mode=target&targetKB=37.5');
		// Above the maximum, a run uses the maximum.
		expect(writeSettings(tool, { mode: 'target', targetKB: 99999999, keep: false })).toBe('mode=target&targetKB=50000');
	});

	it('moves what protects somebody only towards the safe side', () => {
		expect(read('#strip=true&blur=80&lock=strong')).toEqual({ strip: true, blur: 80, lock: 'strong' });
		expect(read('#strip=false&blur=59&lock=weak')).toEqual({});
		expect(writeSettings(tool, { keep: false, strip: true, blur: 100, lock: 'weak' })).toBe('strip=true&blur=100');
		expect(writeSettings(tool, { keep: false, blur: 10 })).toBe('');
	});

	it('changes an open tool to what a link says, but keeps typed words and whatever protects more', () => {
		const open = { mode: 'target', targetKB: 50, quality: 40, keep: true, pages: '1-3', area: 5, color: '#0055ff', password: 'secret' };
		const typed = { pages: '1-3', area: 5, password: 'secret' };
		const usual = { mode: 'quality', targetKB: 200, quality: 78, keep: false, color: '#ffffff' };
		const after = (own: Record<string, string | number | boolean>, link: string) => applySettings(tool, { ...open, ...own }, read(link));
		expect(after({ strip: false, blur: 60, lock: 'strong' }, '#quality=90')).toEqual({ ...usual, ...typed, quality: 90, strip: false, blur: 60, lock: 'strong' });
		expect(after({ strip: true, blur: 100, lock: 'strong' }, '#quality=90')).toMatchObject({ strip: true, blur: 100, lock: 'strong' });
		expect(after({ strip: false, blur: 90, lock: 'weak' }, '#strip=true&blur=70&lock=strong')).toMatchObject({ strip: true, blur: 90, lock: 'strong' });
		expect(after({ strip: true, blur: 20, lock: 'weak' }, '#blur=70')).toMatchObject({ strip: true, blur: 70, lock: 'weak' });
	});

	it('opens with the same settings again', () => {
		const settings = { mode: 'target', targetKB: 50, keep: true, color: '#0055ff' };
		expect(read(`#${writeSettings(tool, settings)}`)).toEqual(settings);
		expect(read(settings)).toEqual(settings);
	});

	it('ignores what is unknown, out of range or not the tool’s to share', () => {
		expect(read('#mode=target&targetKB=5&quality=100')).toEqual({ mode: 'target', targetKB: 5, quality: 100 });
		for (const size of ['4', '50001', '-50', '', ' 50', '5e1', '0x32', 'NaN', 'Infinity', '50 KB', '1,000']) expect(read({ targetKB: size }), size).toEqual({});
		for (const junk of ['', '#', '#main', '#mode', '#mode=other', '#keep=yes', '#pages=1-3', '#area=5', '#color=red', '#color=%23ff00', '#level=b', '#password=x', '#__proto__=1&toString=2'])
			expect(read(junk), junk).toEqual({});
		for (const value of [null, undefined, NaN, {}, [], [50, 60], true]) expect(read({ targetKB: value }), String(value)).toEqual({});
	});
});
