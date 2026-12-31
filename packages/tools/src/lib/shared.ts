/** Several callers on the page, one job: what two tasks need at the same time is downloaded once. */
import { CancelledError } from '@tiffin/core';

interface Job {
	result: Promise<unknown>;
	users: Set<(news: never) => void>;
	stop: AbortController;
}
const jobs = new Map<string, Job>();

export const isRunning = (key: string): boolean => jobs.has(key);

/** Starts the job, or joins the one that runs. It hears all news from then on, and the job stops only when all have stopped. */
export function share<T, News>(
	key: string,
	start: (signal: AbortSignal, tell: (news: News) => void) => Promise<T>,
	{ signal, onNews }: { signal?: AbortSignal; onNews?: (news: News) => void }
): Promise<T> {
	if (signal?.aborted) return Promise.reject(new CancelledError());
	let job = jobs.get(key);
	if (!job) {
		const users: Job['users'] = new Set();
		const stop = new AbortController();
		const result = start(stop.signal, (news) => users.forEach((user) => user(news as never)));
		jobs.set(key, (job = { result, users, stop }));
	}
	const { result, users, stop } = job;
	const user = (news: News) => onNews?.(news);
	users.add(user);
	return new Promise<T>((resolve, reject) => {
		const leave = () => {
			signal?.removeEventListener('abort', cancel);
			users.delete(user);
			if (users.size) return;
			stop.abort();
			if (jobs.get(key)?.stop === stop) jobs.delete(key);
		};
		const cancel = () => {
			leave();
			reject(new CancelledError());
		};
		signal?.addEventListener('abort', cancel);
		void result.then((made) => resolve(made as T), reject).finally(leave);
	});
}
