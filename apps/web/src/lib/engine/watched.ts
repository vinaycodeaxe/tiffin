import { ToolError, type JobHooks, type Params, type TFile, type ToolMeta } from '@tiffin/core';
import { executor } from './executor';

/** Seconds of silence after which a job counts as stuck. */
const PATIENCE = 60;

/** What studios do before anybody decides anything: they look at a file, or make an example. */
const LOOKS = ['inspect', 'open', 'sample', 'demo'];
/** A look takes a moment and little memory, so it needn't wait until a long task has made room. */
const costOf = (tool: ToolMeta, { action }: Params): ToolMeta =>
	LOOKS.includes(String(action)) ? { ...tool, heavy: false, memory: 150 } : tool;

/**
 * Runs a job that can get stuck, as video encoders do, and gives up on it when it stops responding. Only time in which
 * it could respond counts: not its wait behind another job, nor time when the page was hidden, frozen or asleep.
 */
export async function runWatched(
	tool: ToolMeta,
	files: TFile[],
	params: Params,
	{
		signal,
		onStart,
		onProgress
	}: Pick<JobHooks, 'signal' | 'onStart'> & Partial<Pick<JobHooks, 'onProgress'>>
): Promise<TFile[]> {
	signal.throwIfAborted();
	const controller = new AbortController();
	const stop = () => controller.abort();
	signal.addEventListener('abort', stop, { once: true });
	let silent = 0;
	let clock: ReturnType<typeof setInterval> | undefined;
	try {
		return await executor.run(costOf(tool, params), files, params, {
			signal: controller.signal,
			onLog: () => {},
			onStart() {
				onStart?.();
				// Second by second: one timer for the whole minute goes off as soon as a frozen page wakes up.
				clock = setInterval(() => {
					silent = document.hidden ? 0 : silent + 1;
					if (silent >= PATIENCE) stop();
				}, 1000);
			},
			onProgress(fraction, message, stage) {
				silent = 0;
				onProgress?.(fraction, message, stage);
			}
		});
	} catch (error) {
		if (silent < PATIENCE || signal.aborted) throw error;
		throw new ToolError(
			'The video stopped responding. Nothing was saved. Try a shorter clip or another browser.'
		);
	} finally {
		clearInterval(clock);
		signal.removeEventListener('abort', stop);
	}
}
