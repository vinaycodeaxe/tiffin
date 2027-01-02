import { detectPlatform, type NavigatorLike } from './platform';
import type { DeviceInfo } from './types';

const MB = 1024 * 1024;

/** Whose engine the browser has, for what only one of them gets wrong. On iPhones and iPads it's Safari's in every browser. */
export function engineOf({ userAgent = '' }: NavigatorLike = navigator): 'chromium' | 'webkit' | 'gecko' {
	if (/ Firefox\//.test(userAgent)) return 'gecko';
	// Without a window, Chrome calls itself HeadlessChrome/.
	return / AppleWebKit\//.test(userAgent) && !/Chrome\//.test(userAgent) ? 'webkit' : 'chromium';
}

/**
 * Conservative working-set budgets. iOS kills tabs near ~2 GB (WebGPU buffers count), so we stay far below.
 * These are engineering heuristics, tuned with device testing.
 */
export function memoryBudget(platform: DeviceInfo['platform'], deviceMemoryGB?: number): number {
	if (platform === 'ios') return 700 * MB;
	if (platform === 'android') {
		const gb = deviceMemoryGB ?? 4;
		return Math.min(1024 * MB, Math.round(gb * 1024 * MB * 0.25));
	}
	return 2048 * MB;
}

/** Two need the processor and the memory of a good computer. Not every browser says how much memory there is. */
export function bigTasks(platform: DeviceInfo['platform'], cores?: number, deviceMemoryGB = 8): number {
	return platform === 'desktop' && (cores ?? 4) >= 8 && deviceMemoryGB >= 8 ? 2 : 1;
}

export function poolSize(platform: DeviceInfo['platform'], cores?: number): number {
	const hc = Math.max(1, cores ?? 4);
	if (platform === 'ios') return 2;
	if (platform === 'android') return Math.min(3, Math.max(1, hc - 1));
	return Math.min(8, Math.max(1, hc - 1));
}

export function detectDevice(
	nav: NavigatorLike = globalThis.navigator as unknown as NavigatorLike,
	g: { crossOriginIsolated?: boolean; SharedArrayBuffer?: unknown } = globalThis as never
): DeviceInfo {
	const platform = detectPlatform(nav ?? {});
	return {
		platform,
		memoryBudget: memoryBudget(platform, nav?.deviceMemory),
		bigTasks: bigTasks(platform, nav?.hardwareConcurrency, nav?.deviceMemory),
		poolSize: poolSize(platform, nav?.hardwareConcurrency),
		webgpu: !!nav && 'gpu' in nav && !!nav.gpu,
		threads: !!g.crossOriginIsolated && typeof g.SharedArrayBuffer === 'function',
		opfs: !!nav?.storage && typeof nav.storage.getDirectory === 'function'
	};
}

/** Pixel cap before decoding images (decompression-bomb guard + iOS canvas limits). */
export function maxPixels(platform: DeviceInfo['platform']): number {
	return platform === 'desktop' ? 100_000_000 : 36_000_000;
}
