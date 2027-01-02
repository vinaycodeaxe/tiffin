import { StudioWorker } from '#lib/engine/studio-worker.js';

/** A worker that looks through files. Close it when it's done. */
export const hexWorker = () =>
	new StudioWorker(
		'hex',
		() => new Worker(new URL('./hex.worker.ts', import.meta.url), { type: 'module', name: 'hex' })
	);
