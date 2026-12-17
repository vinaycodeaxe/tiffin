import { recipeCard, starterRecipes } from '#lib/registry.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	starters: starterRecipes.map(recipeCard)
});
