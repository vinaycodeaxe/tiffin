import { categoryIcons } from '#lib/categories.js';
import { link } from '#lib/paths.js';
import {
	CATEGORIES,
	categoryGroups,
	categoryPath,
	categoryTools,
	recipeCard,
	registry,
	sharedDownload,
	starterRecipes,
	toolCard,
	toolHref
} from '#lib/registry.js';
import { guides } from './guides.server.js';
import type { EntryGenerator, PageServerLoad } from './$types';

export const entries: EntryGenerator = () =>
	CATEGORIES.map((c) => ({ category: categoryPath(c.id).slice('/tools/'.length) }));

/** Runs at build time, like every tool list: the page's HTML has the tools, its JavaScript doesn't. */
export const load: PageServerLoad = ({ params }) => {
	const category = CATEGORIES.find((c) => categoryPath(c.id) === `/tools/${params.category}`)!;
	const { jobs, ...guide } = guides[category.id];
	const all = categoryTools(category.id);
	const tools = all.map(toolCard);
	const groups = categoryGroups(category.id).map((group) => ({
		...group,
		tools: group.tools.map(toolCard)
	}));
	return {
		...category,
		path: categoryPath(category.id),
		icon: categoryIcons[category.id],
		count: all.filter((t) => !t.alias).length,
		bar: CATEGORIES.map(({ id, title }) => ({
			id,
			title,
			icon: categoryIcons[id],
			href: link(categoryPath(id))
		})),
		guide,
		jobs: jobs.map(({ label, tool, page }) => {
			const { title, icon, category } = registry.require(tool);
			return { label, title, icon, category, href: page ? link(page) : toolHref(tool) };
		}),
		/** One list, or in groups. */
		tools: groups.length ? [] : tools,
		groups,
		shared: sharedDownload(tools),
		recipes: starterRecipes
			.filter((r) => r.steps.some((s) => registry.require(s.tool).category === category.id))
			.slice(0, 3)
			.map(recipeCard)
	};
};
