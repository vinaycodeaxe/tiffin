import { error } from '@sveltejs/kit';
import { tools } from '@tiffin/tools';
import { toolBySlug, toolSlug } from '#lib/registry.js';
import type { EntryGenerator, PageLoad } from './$types';

export const entries: EntryGenerator = () => tools.map((t) => ({ slug: toolSlug(t) }));

export const load: PageLoad = ({ params }) => {
	const tool = toolBySlug(params.slug);
	if (!tool) error(404, 'Tool not found');
	return { id: tool.id };
};
