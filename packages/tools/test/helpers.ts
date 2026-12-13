import type { DeviceInfo, RunContext, TFile } from '@tiffin/core';

export const device: DeviceInfo = { platform: 'desktop', memoryBudget: 2 ** 31, poolSize: 2, webgpu: false, threads: false, opfs: false };

export function ctx(logs: string[] = []): RunContext {
	return {
		signal: new AbortController().signal,
		progress: () => {},
		log: (m) => logs.push(m),
		device,
		assetUrl: (p) => `http://localhost${p}`
	};
}

export const file = (name: string, type: string, data: BlobPart | BlobPart[]): TFile => ({
	name,
	type,
	blob: new Blob(Array.isArray(data) ? data : [data], { type })
});

export const bytes = async (f: TFile) => new Uint8Array(await f.blob.arrayBuffer());
