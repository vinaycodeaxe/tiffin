/** The full tool catalogue (#lib/registry.js), as a module. */
export type Catalogue = typeof import('#lib/registry.js');

let pending: Promise<Catalogue> | null = null;

/**
 * Load the full tool catalogue on first use — search, Magic Drop, next-step suggestions, recipes — so no
 * page ships every tool's metadata in its first load. (The service worker has the chunk cached.)
 */
export function catalogue(): Promise<Catalogue> {
	pending ??= import('#lib/registry.js');
	pending.catch(() => (pending = null));
	return pending;
}
