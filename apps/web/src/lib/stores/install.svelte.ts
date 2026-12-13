import { browser } from '$app/env';
import { detectPlatform } from '@tiffin/core';

interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'tiffin:install-dismissed';

class Install {
	deferred = $state<BeforeInstallPromptEvent | null>(null);
	standalone = $state(false);
	platform = $state<'ios' | 'android' | 'desktop'>('desktop');
	/** Gentle prompt only after a successful result, and not again for 30 days after dismissal. */
	suggest = $state(false);

	init(): void {
		if (!browser) return;
		this.platform = detectPlatform(navigator);
		this.standalone =
			matchMedia('(display-mode: standalone)').matches ||
			(navigator as unknown as { standalone?: boolean }).standalone === true;
		addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault();
			this.deferred = e as BeforeInstallPromptEvent;
		});
		addEventListener('appinstalled', () => {
			this.deferred = null;
			this.standalone = true;
			this.suggest = false;
		});
	}

	get canPrompt(): boolean {
		return !!this.deferred;
	}

	afterSuccess(): void {
		if (!browser || this.standalone) return;
		const dismissed = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
		if (Date.now() - dismissed < 30 * 24 * 3600 * 1000) return;
		if (this.deferred || this.platform === 'ios') this.suggest = true;
	}

	dismiss(): void {
		this.suggest = false;
		try {
			localStorage.setItem(DISMISS_KEY, String(Date.now()));
		} catch {
			/* ignore */
		}
	}

	async prompt(): Promise<void> {
		const d = this.deferred;
		if (!d) return;
		await d.prompt();
		const { outcome } = await d.userChoice;
		this.deferred = null;
		if (outcome === 'dismissed') this.dismiss();
		this.suggest = false;
	}
}

export const install = new Install();
