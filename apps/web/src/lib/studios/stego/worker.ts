import { StudioWorker } from '#lib/engine/studio-worker.js';

/** A worker with room for one picture to hide something in and one to look into. */
export const stegoWorker = () =>
	new StudioWorker(
		'stego',
		() =>
			new Worker(new URL('./stego.worker.ts', import.meta.url), { type: 'module', name: 'stego' })
	);
