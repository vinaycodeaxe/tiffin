import { error } from '@sveltejs/kit';
import { recipeInfo, starterRecipes } from '#lib/registry.js';
import type { EntryGenerator, PageServerLoad } from './$types';

export const entries: EntryGenerator = () => starterRecipes.map((r) => ({ id: r.id }));

export const load: PageServerLoad = ({ params }) => {
	const recipe = starterRecipes.find((r) => r.id === params.id);
	if (!recipe) error(404, 'Recipe not found');
	return { recipe, info: recipeInfo(recipe) };
};
