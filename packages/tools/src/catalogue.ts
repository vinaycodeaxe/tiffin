// The production build precomputes these same exports as JSON, without importing all guides.
import packs from './ai/packs.json';
import { catalogueTools, tools as definitions } from './index';

export { CATEGORIES, starterRecipes } from './index';

export const tools = catalogueTools(definitions);

/**
 * Bytes a tool's first run downloads for each model pack, as the host sends them (chunks it stores compressed
 * have a `transfer` size), and without the engine that runs it. A first run needs one of a pack's voices.
 */
export const packDownloads: Record<string, number> = Object.fromEntries(
	packs.map(({ id, files }: { id: string; files: { path: string; bytes: number; transfer?: number }[] }) => {
		const voice = files.find((f) => f.path.includes('/voices/'));
		const needed = files.filter((f) => f === voice || !f.path.includes('/voices/'));
		return [id, needed.reduce((n, f) => n + (f.transfer ?? f.bytes), 0)];
	})
);
