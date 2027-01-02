import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CancelledError, ToolError } from '@tiffin/core';
import { goneMessage } from '@tiffin/tools/lib/gone';
import { StudioWorker } from './studio-worker';
import { stop, work, type StopMessage, type WorkMessage, type WorkReply } from './work';

vi.stubGlobal('location', { href: 'https://tiffin.test/' });
// Every browser has it, but Node only since version 25.
if (!('ErrorEvent' in globalThis)) vi.stubGlobal('ErrorEvent', class extends Event {});

/** Answers only when told to, so that a test can cancel in between. */
class FakeWorker {
	static all: FakeWorker[] = [];
	sent: WorkMessage[] = [];
	stopped: number[] = [];
	ended = false;
	onmessage?: (event: { data: WorkReply }) => void;
	onerror?: (event: Event) => void;
	constructor() {
		FakeWorker.all.push(this);
	}
	postMessage(message: WorkMessage | StopMessage) {
		if (message.type === 'stop') this.stopped.push(message.id);
		else this.sent.push(message);
	}
	terminate() {
		this.ended = true;
	}
	reply(index: number, reply: object) {
		this.onmessage?.({ data: { id: this.sent[index]!.id, ...reply } as WorkReply });
	}
	get jobs() {
		return this.sent.map(({ job, input }) => [job, (input as { id: number }).id]);
	}
}

const make = () => new StudioWorker('sheets', () => new FakeWorker() as unknown as Worker);
const limits = {};
const file = { name: 'a.csv', type: 'text/csv', blob: new Blob() };

beforeEach(() => (FakeWorker.all = []));

describe('a studio’s worker', () => {
	it('starts with the first job and gives each answer to the job that asked', async () => {
		const studio = make();
		expect(FakeWorker.all).toHaveLength(0);
		const progress = vi.fn();
		const one = studio.run('open', { id: 1, file, limits }, { progress });
		const two = studio.run('close', { id: 1 });
		const [worker] = FakeWorker.all;
		worker!.reply(1, { result: undefined });
		worker!.reply(0, { progress: 0.5 });
		worker!.reply(0, { error: { detail: 'Damaged.', advice: 'Save it again.' } });
		await expect(two).resolves.toBeUndefined();
		await expect(one).rejects.toEqual(new ToolError('Damaged.', 'Save it again.'));
		expect(progress).toHaveBeenCalledWith(0.5);
		expect(FakeWorker.all).toHaveLength(1);
	});

	it('can stop one job and leave the worker and everything else alone', async () => {
		const studio = make();
		const controller = new AbortController();
		const search = studio.run('open', { id: 1, file, limits }, { signal: controller.signal });
		const other = studio.run('close', { id: 1 });
		const [worker] = FakeWorker.all;
		controller.abort();
		expect(worker!.stopped).toEqual([worker!.sent[0]!.id]);
		worker!.reply(0, { stopped: true });
		worker!.reply(1, { result: undefined });
		await expect(search).rejects.toBeInstanceOf(CancelledError);
		await expect(other).resolves.toBeUndefined();
		expect(worker!.ended).toBe(false);
	});

	it('opens again what was open before it does anything else after a cancel', async () => {
		const studio = make();
		for (const id of [1, 2, 3]) {
			const opened = studio.run('open', { id, file, limits }, { keep: String(id) });
			FakeWorker.all[0]!.reply(id - 1, { result: [] });
			await opened;
		}
		studio.forget('2');
		const slow = studio.run('close', { id: 9 });
		studio.cancel();
		await expect(slow).rejects.toBeInstanceOf(CancelledError);
		expect(FakeWorker.all[0]!.ended).toBe(true);

		const next = studio.run('close', { id: 7 });
		expect(FakeWorker.all[1]!.jobs).toEqual([
			['open', 1],
			['open', 3],
			['close', 7]
		]);
		FakeWorker.all[1]!.reply(2, { result: undefined });
		await next;
	});

	it('remembers nothing that never opened, or after it’s closed', async () => {
		const studio = make();
		const failed = studio.run('open', { id: 1, file, limits }, { keep: '1' });
		FakeWorker.all[0]!.reply(0, { error: { detail: 'Empty.' } });
		await expect(failed).rejects.toThrow('Empty.');
		const opened = studio.run('open', { id: 2, file, limits }, { keep: '2' });
		FakeWorker.all[0]!.reply(1, { result: [] });
		await opened;
		studio.close();
		void studio.run('close', { id: 5 }).catch(() => undefined);
		expect(FakeWorker.all[1]!.jobs).toEqual([['close', 5]]);
	});

	it('says so when its code can’t load, and starts afresh next time', async () => {
		const studio = make();
		const job = studio.run('close', { id: 1 });
		FakeWorker.all[0]!.onerror!(new Event('error', { cancelable: true }));
		await expect(job).rejects.toThrow('Load failed');
		// The same goes for code that a job only asks for later.
		const second = studio.run('close', { id: 2 });
		expect(FakeWorker.all).toHaveLength(2);
		FakeWorker.all[1]!.reply(0, { unloaded: true });
		await expect(second).rejects.toThrow('Load failed');
		void studio.run('close', { id: 3 }).catch(() => undefined);
		expect(FakeWorker.all).toHaveLength(3);
	});
});

describe('jobs in the worker', () => {
	it('run one after another, and explain what went wrong', async () => {
		const posted: WorkReply[] = [];
		vi.stubGlobal('self', { postMessage: (reply: WorkReply) => posted.push(reply) });
		const order: string[] = [];
		const jobs = {
			slow: async () => {
				await new Promise((done) => setTimeout(done, 20));
				order.push('slow');
				return 1;
			},
			quick: () => (order.push('quick'), 2),
			memory: () => {
				throw new RangeError('Array buffer allocation failed');
			},
			refused: () => {
				throw new ToolError('No.', 'Try this.');
			},
			missing: () => Promise.reject(new TypeError('Importing a module script failed.')),
			gone: () => Promise.reject(new DOMException('Could not be read.', 'NotReadableError')),
			long: (_: unknown, { signal }: { signal: AbortSignal }) =>
				new Promise((_done, fail) =>
					signal.addEventListener('abort', () => fail(signal.reason as Error))
				),
			rest: vi.fn(() => Promise.resolve())
		};
		const send = (id: number, job: string) =>
			work({ type: 'work', id, group: 'x', job, input: {}, assets: 'https://tiffin.test/' }, () =>
				Promise.resolve(jobs)
			);
		send(1, 'slow');
		send(2, 'quick');
		send(3, 'memory');
		send(4, 'refused');
		send(5, 'missing');
		send(6, 'long');
		send(7, 'quick');
		send(8, 'quick');
		// One is running by then, and one hasn't started.
		await vi.waitFor(() => expect(posted).toHaveLength(5));
		stop({ type: 'stop', id: 8 });
		stop({ type: 'stop', id: 6 });
		send(9, 'gone');
		await vi.waitFor(() => expect(posted).toHaveLength(9));
		// What the other jobs need is loaded once, after the first one that worked.
		expect(jobs.rest).toHaveBeenCalledOnce();
		expect(order).toEqual(['slow', 'quick', 'quick']);
		expect(posted).toMatchObject([
			{ id: 1, result: 1 },
			{ id: 2, result: 2 },
			{ id: 3, error: { detail: 'This device ran out of memory.' } },
			{ id: 4, error: { detail: 'No.', advice: 'Try this.' } },
			{ id: 5, unloaded: true },
			{ id: 6, stopped: true },
			{ id: 7, result: 2 },
			{ id: 8, stopped: true },
			{ id: 9, error: { detail: goneMessage } }
		]);
	});
});
