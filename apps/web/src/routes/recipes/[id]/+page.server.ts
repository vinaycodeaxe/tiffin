import { uiLabel } from '@tiffin/core';
import { error } from '@sveltejs/kit';
import { recipeInfo, starterRecipes, toolHref } from '#lib/registry.js';
import type { EntryGenerator, PageServerLoad } from './$types';

export const entries: EntryGenerator = () => starterRecipes.map((r) => ({ id: r.id }));

export const load: PageServerLoad = ({ params }) => {
	const recipe = starterRecipes.find((r) => r.id === params.id);
	if (!recipe) error(404, uiLabel('Recipe not found'));
	return {
		recipe,
		info: recipeInfo(recipe),
		checker: ['form-upload-photo', 'exam-form-photo'].includes(recipe.id)
			? toolHref('utility.application')
			: null
	};
};
