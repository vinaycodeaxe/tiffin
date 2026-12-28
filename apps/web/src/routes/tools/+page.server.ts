import { categoryIcons } from '#lib/categories.js';
import { exactSizes } from '#lib/exact-sizes.server.js';
import { link } from '#lib/paths.js';
import {
	CATEGORIES,
	categoryPath,
	categoryTools,
	FEATURED,
	registry,
	sharedDownload,
	taskLinks,
	TOOL_COUNT,
	toolCard,
	toolHref
} from '#lib/registry.js';
import type { PageServerLoad } from './$types';

/** What each category shows here. The rest is on its own page, and every tool in the list at the end. */
const SHOWN = 6;

/** Runs at build time: the tools are in the page's HTML rather than its JavaScript. */
export const load: PageServerLoad = () => ({
	total: TOOL_COUNT,
	tasks: taskLinks(),
	popular: FEATURED.slice(0, 8).map((id) => toolCard(registry.require(id))),
	groups: CATEGORIES.map((c) => {
		const all = categoryTools(c.id);
		const tools = all.slice(0, SHOWN).map(toolCard);
		return {
			...c,
			icon: categoryIcons[c.id],
			href: link(categoryPath(c.id)),
			count: all.filter((t) => !t.alias).length,
			shared: sharedDownload(all.map(toolCard)),
			tools
		};
	}),
	all: [
		...registry.all().map((t) => ({ title: t.title, href: toolHref(t) })),
		...[...exactSizes].map(([slug, { name }]) => ({ title: name, href: link(`/tools/${slug}`) }))
	]
});
