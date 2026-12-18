import { phrase, type UiMessage, type DeviceInfo } from '@tiffin/core';

/**
 * Can this browser run the Office engine? LibreOffice for WebAssembly needs threads (SharedArrayBuffer, so a
 * cross-origin isolated page) and about 2 GB of memory: phones and small devices get a clear reason instead.
 */
export type OfficeSupport =
	| { ok: true }
	| { ok: false; reason: 'wasm' | 'isolation' | 'threads' | 'phone' | 'memory'; message: UiMessage; hint: string };

export interface OfficeEnvironment {
	platform: DeviceInfo['platform'];
	crossOriginIsolated?: boolean;
	sharedArrayBuffer: boolean;
	webAssembly: boolean;
	userAgent?: string;
	/** navigator.deviceMemory in GB (Chromium only; capped at 8). */
	deviceMemory?: number;
}

export function officeEnvironment(platform: DeviceInfo['platform']): OfficeEnvironment {
	const nav = (globalThis.navigator ?? {}) as Navigator & { deviceMemory?: number };
	return {
		platform,
		crossOriginIsolated: globalThis.crossOriginIsolated,
		sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
		webAssembly: typeof WebAssembly === 'object',
		userAgent: nav.userAgent,
		deviceMemory: nav.deviceMemory
	};
}

export function officeSupport(env: OfficeEnvironment): OfficeSupport {
	if (!env.webAssembly)
		return {
			ok: false,
			reason: 'wasm',
			message: "This browser can't run the Office engine (no WebAssembly).",
			hint: 'Use a current version of Chrome, Edge, Firefox or Safari.'
		};
	if (!env.crossOriginIsolated)
		return {
			ok: false,
			reason: 'isolation',
			message: "The Office engine needs a cross-origin isolated page, and this one isn't.",
			hint: "This copy of Tiffin is served without the headers that allow it; tiffin.tools has them."
		};
	if (!env.sharedArrayBuffer)
		return {
			ok: false,
			reason: 'threads',
			message: "This browser doesn't support the threads the Office engine needs.",
			hint: 'Use a current version of Chrome, Edge, Firefox or Safari on a computer.'
		};
	const iphone = env.platform === 'ios' && /iPhone|iPod/.test(env.userAgent ?? '');
	const smallAndroid = env.platform === 'android' && !(env.deviceMemory !== undefined && env.deviceMemory >= 8);
	if (iphone || smallAndroid)
		return {
			ok: false,
			reason: 'phone',
			message: 'Phones don’t have enough memory for the Office engine (it needs about 2 GB).',
			hint: 'Use a computer or a tablet for this file.'
		};
	if (env.deviceMemory !== undefined && env.deviceMemory < 4)
		return {
			ok: false,
			reason: 'memory',
			message: phrase('This device has {deviceMemory} GB of memory; the Office engine needs about 2 GB free.', {
				deviceMemory: env.deviceMemory
			}),
			hint: 'Use a computer with at least 4 GB of memory.'
		};
	return { ok: true };
}
