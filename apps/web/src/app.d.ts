// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** Build settings from site.config.js, injected by vite.config.ts. Read them through SITE (#lib/site.js). */
	const __SITE_URL__: string;
	const __SOURCE_URL__: string;
	const __BUY_ME_A_COFFEE_URL__: string;
	const __CHECKED__: boolean;
	/** PACKS_URL: '' (this site's /models/), a path on this site, or https://… on another site. Read it via #lib/paths.js. */
	const __PACKS_URL__: string;
	/** Digest of the optional lookup index emitted by scripts/messages.mjs. */
	const __LANGUAGE_INDEX_HASH__: string;

	/** For the AI assistants of browsers: the specification's name, what browsers ship now, and what came before. */
	interface Window {
		/** Presses the button that somebody pressed before the app was ready (app.html). */
		early?: () => void;
		toolManager?: import('./lib/assistant').AssistantHost;
	}
	interface Document {
		modelContext?: import('./lib/assistant').AssistantHost;
	}
	interface Navigator {
		modelContext?: import('./lib/assistant').AssistantHost;
	}

	namespace App {
		// interface Error {}
		// interface Locals {}
		interface PageData {
			prerendered?: {
				locale: import('./lib/i18n/tool-pages').ToolLocale;
				copy: Record<string, string>;
			};
		}
		interface PageState {
			/** The task that this entry of the browser's history shows (lib/run/TaskPlace.svelte). */
			task?: string;
		}
		// interface Platform {}
	}
}

export {};
