export const SITE = {
	name: 'Tiffin',
	url: 'https://tiffin.tools',
	tagline: 'Private tools and one-click recipes that run on your device',
	repo: 'https://github.com/vinaycodeaxe/tiffin'
} as const;

/** "Merge PDF — free, private, offline | Tiffin" */
export function pageTitle(title?: string): string {
	return title ? `${title} | ${SITE.name}` : `${SITE.name} — ${SITE.tagline}`;
}
