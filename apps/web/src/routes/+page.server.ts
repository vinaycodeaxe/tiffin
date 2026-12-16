import {
	CATEGORIES,
	FEATURED,
	homeRecipes,
	recipeCard,
	registry,
	TOOL_COUNT,
	toolCard,
	toolHref
} from '#lib/registry.js';
import type { PageServerLoad } from './$types';

/** Runs at build time: the home page carries the tiles it shows, not the whole catalogue. */
export const load: PageServerLoad = () => ({
	total: TOOL_COUNT,
	sampleHref: toolHref('image.compress'),
	applicants: ['utility.application', 'pdf.resume'].map((id) => toolCard(registry.require(id))),
	featured: FEATURED.map((id) => registry.get(id))
		.filter((t) => !!t)
		.map(toolCard),
	categories: CATEGORIES.map((c) => ({
		...c,
		count: registry.byCategory(c.id).filter((t) => !t.alias).length
	})).filter((c) => c.count),
	starters: homeRecipes.slice(0, 3).map(recipeCard)
});
