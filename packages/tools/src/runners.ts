import type { RunnerLoader } from '@tiffin/core';
import { mainRunners } from './runners.main';
import { workerRunners } from './runners.worker';

export { mainRunners, workerRunners };

/**
 * Every tool's loader, for tests and tools. The app never imports this: the page loads runners.main.ts and the
 * tool worker runners.worker.ts, so each graph carries only the code that runs there.
 */
export const runners: Record<string, RunnerLoader> = { ...mainRunners, ...workerRunners };
