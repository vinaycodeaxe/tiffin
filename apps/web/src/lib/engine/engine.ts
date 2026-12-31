/** What runs tools and tells how long that still takes. Pages load it with the first file (loadEngine in run.svelte.ts). */
export { runPipeline } from '@tiffin/core/pipeline';
export { executor, newTask } from './executor.js';
export { sampled, steady, timeLeft } from './time-left.js';
