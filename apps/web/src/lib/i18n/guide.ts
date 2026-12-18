import type { SeoContent } from '@tiffin/core';

/** These strings already arrive in each prerendered tool. Keep the same order in the pack builder. */
export function guideCopy(seo: SeoContent): string[] {
	return [
		seo.title,
		seo.lead,
		seo.answer,
		...seo.steps,
		...(seo.limits ?? []),
		...(seo.faq ?? []).flatMap(({ q, a }) => [q, a])
	].filter((text): text is string => !!text);
}
