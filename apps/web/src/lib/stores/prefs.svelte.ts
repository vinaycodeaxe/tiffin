import { browser } from '$app/env';
import { isLocale, type Locale } from '#lib/i18n/languages.js';
import { language } from '#lib/i18n/messages.svelte.js';
import { toasts } from './toasts.svelte';

export type Theme = 'dark' | 'light' | 'system';
const KEY = 'tiffin:prefs';

// Privacy center can list and erase these keys without loading a studio's settings codec.
export const toolSettingsPrefix = 'tiffin:tool-settings:';
export function toolSettingKeys() {
	return Object.keys(localStorage).filter((k) => k.startsWith(toolSettingsPrefix));
}

export function clearToolSettings() {
	for (const k of toolSettingKeys()) localStorage.removeItem(k);
}

interface Saved {
	theme: Theme;
	language: Locale;
	calm: boolean;
	hyperlegible: boolean;
	keepShelf: boolean;
	stats: boolean;
	showUpdated: boolean;
	backgroundTools: boolean;
	offlineAll: boolean;
}

function read(): Partial<Saved> {
	try {
		const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved> | null;
		if (!saved || typeof saved !== 'object') return {};
		if (saved.theme !== 'dark' && saved.theme !== 'light') saved.theme = 'system';
		if (!isLocale(saved.language)) saved.language = 'en';
		return saved;
	} catch {
		return {}; // Storage is unavailable or couldn't be read.
	}
}

class Prefs {
	/** Follows the device until the visitor chooses. static/theme.js applies the same rule before paint. */
	theme = $state<Theme>('system');
	private systemLight = $state(false);
	private savedLanguage: Locale = 'en';
	/** Calm mode: no celebrations, counters or tips (the "switch off engaging features" right). */
	calm = $state(false);
	hyperlegible = $state(false);
	/** Keep shelf files between visits (stored only in this browser). */
	keepShelf = $state(false);
	/** Show impact counters on the home page. */
	stats = $state(true);
	/** Browser-only opt-in to the deployment time in the footer. */
	showUpdated = $state(false);
	/** Explicit opt-in: the old autoOffline flag was saved as true even on unrelated changes. */
	backgroundTools = $state(false);
	/** The user chose the combined download in Settings: keep the tool code up to date. */
	offlineAll = $state(false);

	constructor() {
		if (!browser) return;
		const s = read();
		this.savedLanguage = s.language ?? 'en';
		this.adopt(s);
		window.addEventListener('storage', (event) => {
			if (event.key !== KEY && event.key !== null) return;
			const saved = read();
			const locale = saved.language ?? 'en';
			if (event.newValue === null) language.forget();
			if (locale !== this.savedLanguage || event.newValue === null) {
				this.savedLanguage = locale;
				void this.selectLanguage(locale, false);
			}
			this.adopt(saved);
			this.apply();
		});
		const scheme = matchMedia('(prefers-color-scheme: light)');
		this.systemLight = scheme.matches;
		scheme.addEventListener('change', (event) => {
			this.systemLight = event.matches;
			this.apply();
		});
	}

	/** Everything but the language, which has to load first. Saving writes all of it, so other tabs keep up. */
	private adopt(saved: Partial<Saved>): void {
		this.theme = saved.theme ?? 'system';
		this.calm = saved.calm === true;
		this.hyperlegible = saved.hyperlegible === true;
		this.keepShelf = saved.keepShelf === true;
		this.stats = saved.stats !== false;
		this.showUpdated = saved.showUpdated === true;
		this.backgroundTools = saved.backgroundTools === true;
		this.offlineAll = saved.offlineAll === true;
	}

	get resolvedTheme(): 'dark' | 'light' {
		if (this.theme !== 'system') return this.theme;
		return this.systemLight ? 'light' : 'dark';
	}

	toggleTheme(): void {
		this.theme = this.resolvedTheme === 'light' ? 'dark' : 'light';
		this.save();
	}

	/** Explicit language links never replace the saved interface preference. */
	restoreLanguage(): Promise<void> {
		return this.selectLanguage(this.savedLanguage, false);
	}

	async selectLanguage(locale: Locale, save = true): Promise<void> {
		try {
			await language.select(locale, () => {
				if (!save) return;
				this.savedLanguage = locale;
				this.save();
			});
		} catch {
			toasts.show({
				kind: 'error',
				title: 'Could not load this language. Check your connection and try again.'
			});
		}
	}

	reset(): void {
		this.theme = 'system';
		this.savedLanguage = 'en';
		void this.selectLanguage('en', false);
		this.calm = this.hyperlegible = this.keepShelf = this.showUpdated = false;
		this.backgroundTools = this.offlineAll = false;
		this.stats = true;
		this.apply();
	}

	save(): void {
		if (!browser) return;
		const s: Saved = {
			theme: this.theme,
			language: this.savedLanguage,
			calm: this.calm,
			hyperlegible: this.hyperlegible,
			keepShelf: this.keepShelf,
			stats: this.stats,
			showUpdated: this.showUpdated,
			backgroundTools: this.backgroundTools,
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
