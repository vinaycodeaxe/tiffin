import { browser } from '$app/env';

export type Theme = 'dark' | 'light' | 'system';
const KEY = 'tiffin:prefs';

interface Saved {
	theme: Theme;
	calm: boolean;
	hyperlegible: boolean;
	keepShelf: boolean;
	stats: boolean;
	showUpdated: boolean;
	autoOffline: boolean;
	offlineAll: boolean;
}

function read(): Partial<Saved> {
	try {
		return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved> | null) ?? {};
	} catch {
		return {}; // Storage is unavailable or couldn't be read.
	}
}

class Prefs {
	theme = $state<Theme>('dark');
	/** Calm mode: no celebrations, counters or tips (the "switch off engaging features" right). */
	calm = $state(false);
	hyperlegible = $state(false);
	/** Keep shelf files between visits (stored only in this browser). */
	keepShelf = $state(false);
	/** Show impact counters on the home page. */
	stats = $state(true);
	/** Browser-only opt-in to the deployment time in the footer. */
	showUpdated = $state(false);
	/** Download every tool for offline use in the background, on fast connections that aren't mobile data. */
	autoOffline = $state(true);
	/** The user made every tool work offline (Settings): keep it that way after updates. */
	offlineAll = $state(false);

	constructor() {
		if (!browser) return;
		const s = read();
		if (s.theme) this.theme = s.theme;
		this.calm = !!s.calm;
		this.hyperlegible = !!s.hyperlegible;
		this.keepShelf = !!s.keepShelf;
		this.stats = s.stats ?? true;
		this.showUpdated = s.showUpdated === true;
		this.autoOffline = s.autoOffline ?? true;
		this.offlineAll = !!s.offlineAll;
		window.addEventListener('storage', (event) => {
			if (event.key === KEY || event.key === null) this.showUpdated = read().showUpdated === true;
		});
		matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => this.apply());
	}

	get resolvedTheme(): 'dark' | 'light' {
		if (this.theme !== 'system') return this.theme;
		return browser && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
	}

	save(): void {
		if (!browser) return;
		const s: Saved = {
			theme: this.theme,
			calm: this.calm,
			hyperlegible: this.hyperlegible,
			keepShelf: this.keepShelf,
			stats: this.stats,
			showUpdated: this.showUpdated,
			autoOffline: this.autoOffline,
			offlineAll: this.offlineAll
		};
		try {
			localStorage.setItem(KEY, JSON.stringify(s));
		} catch {
			/* storage blocked */
		}
		this.apply();
	}

	apply(): void {
		if (!browser) return;
		const d = document.documentElement;
		d.dataset.theme = this.resolvedTheme;
		if (this.calm) d.dataset.calm = 'true';
		else delete d.dataset.calm;
		if (this.hyperlegible) d.dataset.font = 'hyper';
		else delete d.dataset.font;
		document
			.querySelector('meta[name="theme-color"]')
			?.setAttribute('content', this.resolvedTheme === 'dark' ? '#0E0F12' : '#F7F8FA');
	}
}

export const prefs = new Prefs();
