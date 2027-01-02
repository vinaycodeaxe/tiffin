import { StudioWorker } from '#lib/engine/studio-worker.js';

/** A worker that checks rules and runs them. Close it when it's done. */
export const yaraWorker = () =>
	new StudioWorker(
		'yara',
		() => new Worker(new URL('./yara.worker.ts', import.meta.url), { type: 'module', name: 'yara' })
	);
