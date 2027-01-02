import { describe, expect, it } from 'vitest';
import { ToolRegistry, resolveParams, startParams } from '../src/registry';
import {
	decodeRecipe,
	describeParams,
	missingSecrets,
	validateRecipe,
	type Recipe
} from '../src/recipe';
import { encodeRecipe } from '../src/recipe-link';
import type { ParamSpec, ToolDefinition } from '../src/types';

const seo = { answer: 'x', steps: [] };

const tools: ToolDefinition[] = [
	{
		id: 'pdf.merge',
		version: 1,
		title: 'Merge PDF',
		summary: 'Combine PDFs',
		category: 'pdf',
		keywords: ['combine', 'join'],
		icon: 'files',
		kind: 'transform',
		accepts: ['application/pdf'],
		produces: ['application/pdf'],
		batch: 'reduce',
		params: [],
		env: 'worker',
		seo
	},
	{
		id: 'pdf.protect',
		version: 2,
		title: 'Protect PDF',
		summary: 'Add a password',
		category: 'pdf',
		keywords: ['password', 'encrypt'],
		icon: 'lock',
		kind: 'transform',
		accepts: ['application/pdf'],
		produces: ['application/pdf'],
		batch: 'map',
		params: [
			{ id: 'password', label: 'Password', type: 'password', default: '', secret: true, required: true },
			{ id: 'quality', label: 'Quality', type: 'range', default: 80, min: 10, max: 100 },
			{
				id: 'mode',
				label: 'Mode',
				type: 'select',
				default: 'a',
				options: [
					{ value: 'a', label: 'A' },
					{ value: 'b', label: 'Bee' }
				]
			}
		],
		env: 'worker',
		seo
	},
	{
		id: 'image.resize',
		version: 1,
		title: 'Resize image',
		summary: 'Resize',
		category: 'image',
		keywords: ['scale'],
		icon: 'scaling',
		kind: 'transform',
		accepts: ['image/*'],
		produces: ['image/*'],
		batch: 'map',
		params: [],
		env: 'worker',
		seo
	},
	{
		id: 'dev.regex',
		version: 1,
		title: 'Regex tester',
		summary: 'Test regex',
		category: 'dev',
		keywords: [],
		icon: 'regex',
		kind: 'studio',
		accepts: [],
		produces: [],
		batch: 'none',
		params: [],
		env: 'main',
		seo
	}
];

const registry = new ToolRegistry(tools);

describe('registry', () => {
	it('keeps only real colours, because tools write them into files as they are', () => {
		const specs: ParamSpec[] = [{ id: 'ink', label: 'Ink', type: 'color', default: '#112233' }];
		const read = (ink: string) => resolveParams(specs, { ink }).ink;
		for (const ink of ['#1d3fbf', '#FFF', '#1d3fbf80', '#fff8']) expect(read(ink)).toBe(ink);
		for (const ink of ['red', '#12345', '1d3fbf', '#fff"/><script>', '#fff\n', ''])
			expect(read(ink), ink).toBe('#112233');
	});

	it('searches by title and keyword, also without the vowels', () => {
		expect(registry.search('merge')[0]?.id).toBe('pdf.merge');
		expect(registry.search('password')[0]?.id).toBe('pdf.protect');
		expect(registry.search('rsz')[0]?.id).toBe('image.resize');
		expect(registry.search('nothing-like-this')).toEqual([]);
	});

	it('forgives a slip in a word that no tool has, and nothing looser', () => {
		const ids = (query: string) => registry.search(query).map((t) => t.id);
		// Missing, extra, wrong and swapped letters, and a start of a word with one.
		for (const slip of ['pasword', 'passsword', 'passwird', 'passwrod', 'paswo']) expect(ids(slip), slip).toEqual(['pdf.protect']);
		for (const slip of ['resiez', 'resise imge', 'imagee']) expect(ids(slip), slip).toEqual(['image.resize']);
		// The first letter is right, and short words have to be too.
		for (const other of ['tassword', 'pasowrd', 'size', 'mage', 'rez', 'pwr']) expect(ids(other), other).toEqual([]);
		// “Tester” is a word here, so it isn't a slip for anything else.
		expect(ids('test')).toEqual(['dev.regex']);
	});

	it('reuses a language index while typing but refreshes it for new tools and languages', () => {
		const index = new ToolRegistry([tools[0]!]);
		let lookups = 0;
		const fr = (text: string) => {
			lookups++;
			return text === tools[0]!.title ? 'Fusionner PDF' : text;
		};
		expect(index.search('fus', 1, fr)[0]).toBe(tools[0]);
		const first = lookups;
		expect(index.search('fusionner', 1, fr)[0]).toBe(tools[0]);
		expect(lookups).toBe(first);
		expect(index.search('fusionner')).toEqual([]);
		index.register(tools[1]!);
		expect(index.search(tools[1]!.title, 1, fr)[0]).toBe(tools[1]);
	});

	it('suggests tools for a MIME type and next steps', () => {
		expect(registry.forMime('image/png').map((t) => t.id)).toEqual(['image.resize']);
		expect(registry.nextSteps(registry.require('pdf.merge')).map((t) => t.id)).toEqual(['pdf.protect']);
	});

	it('resolves params with defaults, clamping and validation', () => {
		const specs = registry.require('pdf.protect').params;
		expect(resolveParams(specs, { quality: 500, mode: 'zzz', extra: 1 })).toEqual({
			password: '',
			quality: 100,
			mode: 'a'
		});
		expect(resolveParams(specs, { quality: '42' })).toMatchObject({ quality: 42 });
	});

	it('starts a tool’s page with other settings than earlier recipes get', () => {
		const specs: ParamSpec[] = [
			{ id: 'exact', label: 'Exact', type: 'boolean', default: true, start: false },
			{ id: 'size', label: 'Size', type: 'number', default: 200 }
		];
		expect(startParams(specs)).toEqual({ exact: false, size: 200 });
		expect(resolveParams(specs, { size: 50 })).toEqual({ exact: true, size: 50 });
	});

	it('rejects duplicate ids', () => {
		expect(() => new ToolRegistry([tools[0]!, tools[0]!])).toThrow(/Duplicate/);
	});
});

describe('recipes', () => {
	const recipe: Recipe = {
		schema: 'recipe/1',
		name: 'Email-ready PDF',
		emoji: '📧',
		steps: [
			{ tool: 'pdf.merge', v: 1, params: {} },
			{ tool: 'pdf.protect', v: 2, params: { password: 'hunter2', quality: 60 }, onError: 'stop' }
		]
	};

	it('round-trips through a share code without leaking secrets', async () => {
		const code = await encodeRecipe(recipe, registry);
		expect(code.startsWith('r1.')).toBe(true);
		expect(code).not.toContain('hunter2');
		expect(code.length).toBeLessThan(200);
		const back = await decodeRecipe('#' + code);
		expect(back.name).toBe('Email-ready PDF');
		expect(back.emoji).toBe('📧');
		expect(back.steps[1]).toEqual({ tool: 'pdf.protect', v: 2, params: { quality: 60 }, onError: 'stop' });
		expect(missingSecrets(back, registry)).toEqual([
			{ step: 1, param: 'password', label: 'Protect PDF: Password', required: true }
		]);
	});

	it('rejects damaged or foreign codes', async () => {
		await expect(decodeRecipe('hello')).rejects.toThrow(/not a Tiffin recipe/);
		await expect(decodeRecipe('r1.!!!!')).rejects.toThrow(/damaged/);
	});

	it('validates steps and types', () => {
		expect(validateRecipe(recipe, registry)).toEqual([]);
		const issues = validateRecipe(
			{
				schema: 'recipe/1',
				name: 'x',
				steps: [
					{ tool: 'image.resize', v: 1, params: {} },
					{ tool: 'pdf.protect', v: 9, params: {} },
					{ tool: 'dev.regex', v: 1, params: {} },
					{ tool: 'nope.nope', v: 1, params: {} }
				]
			},
			registry
		);
		expect(issues.map((i) => [i.step, i.level])).toEqual([
			[1, 'warning'],
			[1, 'warning'],
			[2, 'error'],
			[3, 'error']
		]);
		expect(validateRecipe({ schema: 'recipe/1', name: 'x', steps: [] }, registry)[0]?.level).toBe(
			'error'
		);
	});

	it('describes non-default params', () => {
		expect(describeParams('pdf.protect', { quality: 60, mode: 'b', password: 'x' }, registry)).toBe(
			'Quality 60 · Bee'
		);
	});

	it('says when a step protects less than usual, also in its further options', () => {
		const strip: ParamSpec = { id: 'strip', label: 'Remove the location', type: 'boolean', default: true, advanced: true, guard: 'on' };
		const other: ParamSpec = { id: 'other', label: 'Other', type: 'boolean', default: true, advanced: true };
		const one = new ToolRegistry([{ ...tools[1]!, params: [strip, other] }]);
		expect(describeParams('pdf.protect', { strip: false, other: false }, one)).toBe('Remove the location: No');
		expect(describeParams('pdf.protect', { strip: true, other: true }, one)).toBe('');
	});
});
