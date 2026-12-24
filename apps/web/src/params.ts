import { defineParams } from '@sveltejs/kit/params';
// SvelteKit also runs this file in Node, which needs the file's real name.
import { categoryLinks } from './lib/nav.ts';

export const params = defineParams({
	/** '/tools/pdf' is a category's page; any other '/tools/…' is a tool's. */
	category: (slug) =>
		categoryLinks.some(({ path }) => path === `/tools/${slug}`) ? slug : undefined
});
