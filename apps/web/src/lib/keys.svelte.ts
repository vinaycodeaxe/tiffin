/** Shortcut hints name the keys this device has. Until the page is interactive, and on touch screens, there are none. */
class Keys {
	private mod = $state<'' | '⌘' | 'Ctrl+'>('');

	/** Call once the page has hydrated: prerendered HTML can't know the platform. */
	init(): void {
		if (matchMedia('(hover: none) and (pointer: coarse)').matches) return;
		const { userAgentData, platform } = navigator as Navigator & {
			userAgentData?: { platform?: string };
		};
		this.mod = /^(mac|iphone|ipad|ipod)/i.test(userAgentData?.platform || platform) ? '⌘' : 'Ctrl+';
	}

	/** 'V' → '⌘V' on Apple computers, 'Ctrl+V' on others, '' where there's no keyboard to hint at. */
	combo(key: string): string {
		return this.mod && this.mod + (this.mod === '⌘' && key === 'Enter' ? '↵' : key);
	}
}

export const keys = new Keys();
