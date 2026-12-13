import { error } from '@sveltejs/kit';
import { starterRecipes } from '#lib/registry.js';
import type { EntryGenerator, PageLoad } from './$types';

export const entries: EntryGenerator = () => starterRecipes.map((r) => ({ id: r.id }));

export const load: PageLoad = ({ params }) => {
	if (!starterRecipes.some((r) => r.id === params.id)) error(404, 'Recipe not found');
	return { id: params.id };
};
