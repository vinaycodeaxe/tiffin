/**
 * Keeps results that are stored files (work-files.ts) for as long as something on the page uses them. On its own, so
 * that pages load the rest only once there can be such files.
 */
import type { TFile } from '@tiffin/core';

export type Hold = (files: Iterable<Pick<TFile, 'blob'>>) => () => void;

/** Comes with work-files.ts, before the first job. */
let hold: Hold | undefined;
export const holdWith = (how: Hold) => (hold = how);

/**
 * Keeps results from being deleted until the returned function is called. Whatever shows, uses or passes on results
 * holds them: `$effect(() => holdFiles(files))`. Files in memory need nothing, and pass through here unnoticed.
 */
export const holdFiles: Hold = (files) => hold?.(files) ?? (() => {});

/** For a run of several steps: holds what each one makes until the next is done with it, or the run is over. */
export function holdSteps() {
	const held = new Map<Blob, () => void>();
	return {
		step(used: TFile[], made: TFile[]) {
			const before = used.map(({ blob }) => held.get(blob));
			// Only these: as keys, all the others would stay in memory until the run is over.
			for (const file of made) if (file.blob.stored) held.set(file.blob, holdFiles([file]));
			for (const release of before) release?.();
		},
		end() {
			for (const release of held.values()) release();
		}
	};
}
