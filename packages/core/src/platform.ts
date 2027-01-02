import type { DeviceInfo } from './types';

export interface NavigatorLike {
	userAgent?: string;
	platform?: string;
	maxTouchPoints?: number;
	hardwareConcurrency?: number;
	deviceMemory?: number;
	gpu?: unknown;
	storage?: { getDirectory?: unknown };
}

export function detectPlatform(nav: NavigatorLike): DeviceInfo['platform'] {
	const ua = nav.userAgent ?? '';
	if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
	// iPadOS reports itself as a Mac; touch support gives it away.
	if (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return 'ios';
	if (/Android/.test(ua)) return 'android';
	return 'desktop';
}
