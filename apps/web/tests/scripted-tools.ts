import type { Page } from '@playwright/test';

/** A text as tools send it: the English source, with what goes into its gaps (phrase() in @tiffin/core). */
export type Text = string | { source: string; values?: Record<string, Text | number> };

/** What a test lets a tool's worker say (WorkerReply in lib/engine/executor.ts). */
export type Reply =
	| { type: 'progress'; fraction: number; message?: Text; stage?: 'prepare' }
	| { type: 'log'; message: Text }
	| { type: 'words'; lines: { at: number; text: string }[] }
	| { type: 'picture'; width: number; height: number }
	| { type: 'error'; name?: string; message?: string; detail?: Text; hint?: Text }
	| { type: 'done'; files: { name: string; type: string; text?: string }[] };

interface Job {
	id: number;
	/** The page's folder for large results. */
	tab: string;
	tool: string;
	files: { name: string; blob: Blob }[];
	params: Record<string, unknown>;
	reply: (message: object) => void;
}
declare global {
	interface Window {
		jobs: Job[];
	}
}

/**
 * Tools that run in a worker do only what the test tells them, and time passes only as fast as the test says (`pass`,
 * in seconds) on top of the real time. So a test sees a run of an hour in a moment. Call it before the page opens.
 */
export async function scriptTools(page: Page) {
	await page.clock.install();
	await page.addInitScript(() => {
		const jobs: Job[] = (window.jobs = []);
		const Real = Worker;
		class Scripted extends EventTarget {
			onmessage?: (event: { data: unknown }) => void;
			constructor(url: string | URL, options?: WorkerOptions) {
				super();
				if (options?.name !== 'tiffin-tool') return new Real(url, options) as never;
			}
			postMessage(message: Omit<Job, 'reply'> & { type: string }) {
				const reply = (data: object) => this.onmessage?.({ data: { id: message.id, ...data } });
				if (message.type === 'run') jobs.push({ ...message, reply });
				else reply({ type: 'error', error: { name: 'AbortError', message: '' } });
			}
			terminate() {}
		}
		window.Worker = Scripted as unknown as typeof Worker;
	});

	/** The jobs that have begun, once there are this many. */
	async function jobs(count: number) {
		await page.waitForFunction((count) => window.jobs.length >= count, count, { polling: 50 });
		return page.evaluate(() =>
			window.jobs.map(({ tool, files, params }) => ({
				tool,
				files: files.map(({ name }) => name),
				params
			}))
		);
	}

	/** Lets the job with this number say something, once it has begun. */
	async function say(job: number, reply: Reply) {
		await jobs(job + 1);
		await page.evaluate(
			({ job, reply }) => {
				const send = (data: object) => window.jobs[job]!.reply(data);
				if (reply.type === 'words') {
					send({ type: 'show', look: { kind: 'words', lines: reply.lines } });
				} else if (reply.type === 'picture') {
					const canvas = new OffscreenCanvas(reply.width, reply.height);
					const draw = canvas.getContext('2d')!;
					draw.fillStyle = 'teal';
					draw.fillRect(0, 0, reply.width, reply.height);
					const picture = canvas.transferToImageBitmap();
					send({ type: 'show', look: { kind: 'picture', picture } });
				} else if (reply.type === 'done') {
					const files = reply.files.map(({ name, type, text = name }) => ({
						name,
						type,
						blob: new Blob([text], { type })
					}));
					send({ type: 'done', files });
				} else if (reply.type === 'error') {
					const { type, name = 'ToolError', message = '', ...error } = reply;
					send({ type, error: { name, message, ...error } });
				} else send(reply);
			},
			{ job, reply }
		);
	}

	const pass = (seconds: number) => page.clock.runFor(seconds * 1000);

	/** From here on, time passes only as fast as the test says, however busy the machine is. */
	const still = () => page.clock.pauseAt(Date.now() + 60_000);
	/** It passes by itself again, too: the page needs that to lead to another one, and to draw anything. */
	const flow = () => page.clock.resume();

	/** Progress from one share to another, evenly over this many seconds. */
	async function work(job: number, from: number, to: number, seconds: number, message?: Text) {
		const parts = 20;
		for (let i = 1; i <= parts; i++) {
			await pass(seconds / parts);
			await say(job, { type: 'progress', fraction: from + ((to - from) * i) / parts, message });
		}
	}

	return { jobs, say, pass, still, flow, work };
}
