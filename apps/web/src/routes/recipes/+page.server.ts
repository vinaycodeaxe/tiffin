import { recipeFilters } from '#lib/recipes/tasks.js';
import { recipeDirectory, taskLinks } from '#lib/registry.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	starters: recipeDirectory,
	tasks: taskLinks(),
	filters: recipeFilters
});
