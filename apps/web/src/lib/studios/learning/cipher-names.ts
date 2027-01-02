import { tr } from '#lib/i18n/messages.svelte.js';
import { methodFor, type Step } from '@tiffin/tools/security/cipher/methods';

/** What people call this step: a move of 13 places has a name of its own. */
export function nameOf({ id, settings }: Step): string {
	if (id === 'caesar' && settings.places === 13) return 'ROT13';
	const { title, name } = methodFor(id);
	return title ? tr(title) : name!;
}
/** The key in a few characters, if it's short enough to be read in a heading. */
export function keyOf({ id, settings }: Step): string {
	if (id === 'caesar') return settings.places === 13 ? '' : String(settings.places);
	if (id === 'affine') return `a = ${settings.a}, b = ${settings.b}`;
	if (id === 'rails') return String(settings.rails);
	if (id === 'base85') return String(settings.kind);
	return String(settings.key ?? '').slice(0, 40);
}
