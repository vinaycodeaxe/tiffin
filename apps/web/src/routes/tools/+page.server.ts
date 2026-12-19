import { CATEGORIES, registry, taskLinks, TOOL_COUNT, toolCard } from '#lib/registry.js';
import type { PageServerLoad } from './$types';

/** Runs at build time: every tool's tile, in the page's HTML rather than its JavaScript. */
export const load: PageServerLoad = () => ({
	total: TOOL_COUNT,
	tasks: taskLinks(),
	groups: CATEGORIES.map((c) => ({ ...c, tools: registry.byCategory(c.id).map(toolCard) })).filter(
		(g) => g.tools.length
	)
});
