import {
	CATEGORIES,
	FEATURED,
	recipeCard,
	registry,
	starterRecipes,
	TOOL_COUNT,
	toolCard
} from '#lib/registry.js';
import type { PageServerLoad } from './$types';

/** Runs at build time: the home page carries the tiles it shows, not the whole catalogue. */
export const load: PageServerLoad = () => ({
	total: TOOL_COUNT,
	featured: FEATURED.map((id) => registry.get(id))
		.filter((t) => !!t)
		.map(toolCard),
	categories: CATEGORIES.map((c) => ({
		...c,
		count: registry.byCategory(c.id).filter((t) => !t.alias).length
	})).filter((c) => c.count),
	starters: starterRecipes.slice(0, 6).map(recipeCard)
});
