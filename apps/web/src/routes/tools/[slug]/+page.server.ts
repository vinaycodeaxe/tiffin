import { error } from '@sveltejs/kit';
import packs from '@tiffin/tools/ai/packs.json';
import {
	CATEGORIES,
	recipeCard,
	registry,
	starterRecipes,
	toolBySlug,
	toolCard,
	toolPath,
	toolSlug
} from '#lib/registry.js';
import type { EntryGenerator, PageServerLoad } from './$types';

export const entries: EntryGenerator = () => registry.all().map((t) => ({ slug: toolSlug(t) }));

// Public links can start a different task with a new file. Results handoffs cannot.
const related: Record<string, string[]> = {
	'utility.application': [
		'pdf.resume',
		'image.signature',
		'image.passport',
		'pdf.compress',
		'image.resize',
		'pdf.ocr'
	],
	'pdf.resume': [
		'pdf.ocr',
		'office.word-to-pdf',
		'utility.application',
		'pdf.compress',
		'pdf.to-text'
	],
	'image.passport': [
		'utility.application',
		'image.signature',
		'image.resize',
		'image.compress',
		'pdf.from-images'
	],
	'image.signature': [
		'utility.application',
		'pdf.edit-sign',
		'image.passport',
		'image.resize',
		'pdf.compress'
	],
	'image.photo-editor': [
		'image.compare',
		'image.crop',
		'image.compress',
		'image.watermark',
		'image.colour-vision'
	],
	'image.compare': ['image.photo-editor', 'image.resize', 'image.compress', 'image.collage'],
	'image.to-gif': [
		'media.to-gif',
		'media.frames',
		'image.resize',
		'image.photo-editor',
		'image.collage'
	],
	'image.collage': ['image.to-gif', 'image.compare', 'image.photo-editor', 'image.resize'],
	'media.frames': ['image.to-gif', 'media.to-gif', 'image.collage', 'image.compare'],
	'image.colour-vision': ['image.palette', 'dev.color', 'image.photo-editor', 'image.compare'],
	'image.palette': ['image.colour-vision', 'dev.color', 'image.gradient', 'image.photo-editor'],
	'dev.code-snapshot': ['dev.format', 'image.screenshot', 'image.social-card', 'text.thread'],
	'dev.format': ['dev.code-snapshot', 'dev.diff', 'dev.regex', 'dev.json-types'],
	'text.thread': ['text.count', 'text.clean', 'image.social-card', 'dev.code-snapshot'],
	'text.count': ['text.thread', 'text.clean', 'text.case', 'text.markdown'],
	'image.social-card': ['text.thread', 'dev.code-snapshot', 'image.photo-editor', 'image.gradient'],
	'image.crop': [
		'image.photo-editor',
		'image.resize',
		'image.compare',
		'image.compress',
		'image.areas'
	],
	'pdf.compress': [
		'utility.application',
		'pdf.resume',
		'pdf.merge',
		'pdf.pages',
		'pdf.ocr',
		'pdf.to-text'
	],
	'pdf.ocr': ['pdf.resume', 'pdf.to-text', 'pdf.compress', 'utility.application', 'pdf.to-word'],
	'office.word-to-pdf': [
		'pdf.resume',
		'utility.application',
		'pdf.compress',
		'pdf.merge',
		'pdf.edit-sign'
	]
};

/**
 * Runs at build time: each tool page carries only its own tool's metadata and what it shows about others
 * (related tiles, recipes), serialized into its HTML — not the whole catalogue in its JavaScript.
 */
export const load: PageServerLoad = ({ params }) => {
	const tool = toolBySlug(params.slug);
	if (!tool) error(404, 'Tool not found');
	const next = registry.nextSteps(tool).filter((t) => t.id !== tool.id);
	const same = registry
		.byCategory(tool.category)
		.filter((t) => t.id !== tool.id && !next.includes(t));
	const category = CATEGORIES.find((c) => c.id === tool.category);
	return {
		tool,
		path: toolPath(tool),
		category: category ? { id: category.id, title: category.title } : null,
		related: (
			related[tool.id]?.map((id) => registry.require(id)) ?? [...next, ...same].slice(0, 6)
		).map(toolCard),
		recipes: starterRecipes
			.filter((r) => r.steps.some((s) => s.tool === tool.id))
			.slice(0, 3)
			.map(recipeCard),
		// What the packs cost to download (the Office engine's chunks are brotli-encoded: `transfer`).
		packBytes: (tool.packs ?? []).reduce(
			(n, id) =>
				n +
				(packs
					.find((p) => p.id === id)
					?.files.reduce((m, f) => m + (('transfer' in f ? f.transfer : f.bytes) || 0), 0) ?? 0),
			0
		)
	};
};
