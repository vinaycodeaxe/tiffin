import { renderMessage } from '@tiffin/core';
import { CATEGORIES } from '@tiffin/tools';
import { exactSizes } from '#lib/exact-sizes.server.js';
import { categoryGroups, registry, toolPath } from '#lib/registry.js';
import { publicUrl, SITE } from '#lib/site.js';

export const prerender = true;

/** One for each category, or for each group of a large one. */
const sections = CATEGORIES.flatMap(({ id, title }) => {
	const groups = categoryGroups(id);
	if (groups.length)
		return groups.map((group) => ({ ...group, title: `${title}: ${group.title}` }));
	const tools = registry.byCategory(id);
	return [{ title, tools: tools.sort((a, b) => a.title.localeCompare(b.title, 'en')) }];
});

/** For AI assistants: what the site is and every tool in one line, in the format of https://llmstxt.org. */
export function GET(): Response {
	const body = [
		`# ${SITE.name}`,
		'',
		'> Free tools for PDFs, photos, video, audio, documents, data and text. They run in the browser, on the device of the person who uses them. Files are not uploaded, and there is no sign-up, watermark or daily limit.',
		'',
		`The person opens a tool and chooses the file. A link can set up a file tool after a #, for example ${publicUrl('/tools/compress-image')}#mode=target&targetKB=50 for a photo of at most 50 KB.`,
		'',
		'## With the size already set',
		'',
		...[...exactSizes].map(
			([slug, { name, answer }]) =>
				`- [${renderMessage(name)}](${publicUrl(`/tools/${slug}`)}): ${renderMessage(answer)}`
		),
		...sections.flatMap(({ title, tools }) => [
			'',
			`## ${title}`,
			'',
			...tools.map((tool) => `- [${tool.title}](${publicUrl(toolPath(tool))}): ${tool.summary}`)
		]),
		''
	].join('\n');
	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
