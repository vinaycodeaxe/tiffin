// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** Build settings from site.config.js, injected by vite.config.ts. Read them through SITE (#lib/site.js). */
	const __SITE_URL__: string;
	const __SOURCE_URL__: string;

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
