/// <reference lib="webworker" />
import type { DeviceInfo, Params, TFile } from '@tiffin/core';
import { vendorPath } from '@tiffin/tools/lib/vendor';
import { workerRunners } from '@tiffin/tools/runners.worker';

type RunMessage = {
	type: 'run';
	id: number;
	tool: string;
	files: TFile[];
	params: Params;
	device: DeviceInfo;
	/** Absolute URL of the site root, base path included: ctx.assetUrl() paths resolve against it. */
	assets: string;
	/** Where optional model packs download from (PACKS_URL), if not this site. */
	packs?: string;
};
type CancelMessage = { type: 'cancel'; id: number };

const controllers = new Map<number, AbortController>();
const post = (m: unknown) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = async (e: MessageEvent<RunMessage | CancelMessage>) => {
	const msg = e.data;
	if (msg.type === 'cancel') {
		controllers.get(msg.id)?.abort();
		return;
	}
	const { id } = msg;
	const controller = new AbortController();
	controllers.set(id, controller);
	let lastProgress = 0;
	try {
		const load = workerRunners[msg.tool];
		if (!load) throw new Error(`Unknown tool ${msg.tool}`);
		const mod = await load();
		const files = await mod.run(msg.files, msg.params, {
			signal: controller.signal,
			progress: (fraction, message) => {
				const now = performance.now();
				// ≤10 updates per second keeps the main thread free.
				if (now - lastProgress < 100 && fraction < 1) return;
				lastProgress = now;
				post({ type: 'progress', id, fraction, message });
			},
			log: (message) => post({ type: 'log', id, message }),
			device: msg.device,
			assetUrl: (p) => new URL(vendorPath(p).replace(/^\/+/, ''), msg.assets).href,
			packsUrl: msg.packs
		});
		post({ type: 'done', id, files });
	} catch (err) {
		const e2 = err as Error & { hint?: string };
		post({
			type: 'error',
			id,
			error: { name: e2?.name ?? 'Error', message: e2?.message ?? String(err), hint: e2?.hint }
		});
	} finally {
		controllers.delete(id);
	}
};
