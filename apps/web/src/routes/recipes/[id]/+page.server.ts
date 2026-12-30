import { uiLabel } from '@tiffin/core';
import { error } from '@sveltejs/kit';
import { link } from '#lib/paths.js';
import { previewFor } from '#lib/previews.server.js';
import sampleLogo from '#lib/recipes/sample-logo.svg?inline';
import { starterTask } from '#lib/recipes/tasks.js';
import { recipeInfo, starterRecipes, toolHref } from '#lib/registry.js';
import { starterGuide } from './guides.server.js';
import type { EntryGenerator, PageServerLoad } from './$types';

export const entries: EntryGenerator = () => starterRecipes.map((r) => ({ id: r.id }));

export const load: PageServerLoad = ({ params }) => {
	const recipe = starterRecipes.find((r) => r.id === params.id);
	if (!recipe) error(404, uiLabel('Recipe not found'));
	const { related, choices, ...guide } = starterGuide(recipe.id);
	const path = `/recipes/${recipe.id}` as const;
	return {
		recipe,
		icon: starterTask(recipe.id).icon,
		path,
		preview: previewFor(path),
		sampleLogo: recipe.id === 'brand-kit' ? sampleLogo : undefined,
		info: recipeInfo(recipe, choices),
		guide,
		related: related.map((id) => ({ href: link(`/recipes/${id}`), title: starterGuide(id).title })),
		checker: ['form-upload-photo', 'exam-form-photo'].includes(recipe.id)
			? toolHref('utility.application')
			: null
	};
};
