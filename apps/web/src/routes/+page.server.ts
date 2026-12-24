import { categoryIcons } from '#lib/categories.js';
import { goalLinks } from '#lib/home/goals.server.js';
import { link } from '#lib/paths.js';
import {
	CATEGORIES,
	categoryPath,
	FEATURED,
	recipeCard,
	registry,
	starterRecipes,
	TOOL_COUNT,
	toolCard,
	toolHref
} from '#lib/registry.js';
import type { PageServerLoad } from './$types';

/** The recipes shown to people who haven't saved their own. Different jobs from the goals above them. */
const starters = ['form-upload-photo', 'email-ready-pdf', 'privacy-clean-photos'];

/** Runs at build time: the home page carries the tiles it shows, not the whole catalogue. */
export const load: PageServerLoad = () => ({
	total: TOOL_COUNT,
	sampleHref: toolHref('image.compress'),
	goals: goalLinks(),
	featured: FEATURED.map((id) => toolCard(registry.require(id))),
	categories: CATEGORIES.map(({ id, title }) => ({
		id,
		title,
		icon: categoryIcons[id],
		href: link(categoryPath(id)),
		count: registry.byCategory(id).filter((t) => !t.alias).length
	})),
	starters: starters.map((id) => recipeCard(starterRecipes.find((r) => r.id === id)!))
});
