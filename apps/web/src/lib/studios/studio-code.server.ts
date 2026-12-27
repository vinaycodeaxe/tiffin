import { building } from '$app/env';
import { filesFor } from '../built.server';
import loaders from './loaders.ts?raw';

/** Where each studio is, by its tool's `ui`. A loader can't say what it imports, but its line in loaders.ts does. */
export const studioFiles = new Map(
	[...loaders.matchAll(/^\t'?([\w-]+)'?: \(\) => import\('\.\/(.+\.svelte)'\)/gm)].map(
		([, ui, file]) => [ui!, `src/lib/studios/${file}`]
	)
);

/**
 * The files of a studio that its page doesn't bring along, in `_app/immutable/`. By these names StudioHost.svelte asks for
 * all of them at once. Otherwise the list of studios would come first, and what it names in another trip.
 */
export function studioCode(ui: string | undefined): string[] {
	const studio = studioFiles.get(ui ?? '');
	if (!building || !studio) return [];
	return filesFor('src/lib/studios/loaders.ts', studio).map((file) =>
		file.replace('_app/immutable/', '')
	);
}
