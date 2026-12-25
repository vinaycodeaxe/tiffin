import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuardedWorker } from './guarded-worker';

type Req = { id: number; q: string };
type Res = { id: number; a: string };

/** A stand-in worker: loads after `loadMs`, then answers after `answerMs` (never if null). */
class FakeWorker {
	static made: FakeWorker[] = [];
	listeners: Record<string, ((e: { data: unknown }) => void)[]> = {};
	terminated = false;
	posted: Req[] = [];
	constructor(
		readonly loadMs: number,
		readonly answerMs: number | null,
		readonly fail = false
	) {
		FakeWorker.made.push(this);
		setTimeout(() => this.emit(fail ? 'error' : 'message', fail ? {} : { ready: true }), loadMs);
	}
	addEventListener(type: string, fn: (e: { data: unknown }) => void) {
		(this.listeners[type] ??= []).push(fn);
	}
	emit(type: string, data: unknown) {
		if (!this.terminated) for (const fn of this.listeners[type] ?? []) fn({ data });
	}
	postMessage(req: Req) {
		this.posted.push(req);
		if (this.answerMs !== null)
			setTimeout(() => this.emit('message', { id: req.id, a: req.q.toUpperCase() }), this.answerMs);
	}
	terminate() {
		this.terminated = true;
	}
}

function guarded(...workers: [number, number | null, boolean?][]) {
	let i = 0;
	return new GuardedWorker<Req, Res>(
		() => {
			const [load, answer, fail] = workers[Math.min(i++, workers.length - 1)]!;
			return new FakeWorker(load, answer, fail) as unknown as Worker;
		},
		{ limit: 1500, loadLimit: 20_000 }
	);
}

describe('GuardedWorker', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		FakeWorker.made = [];
	});
	afterEach(() => vi.useRealTimers());

	it('does not count a slow first load against the time limit', async () => {
		const g = guarded([5000, 100]);
		const out = g.run((id) => ({ id, q: 'hi' }));
		await vi.advanceTimersByTimeAsync(5200);
		await expect(out).resolves.toEqual({ status: 'done', response: { id: 1, a: 'HI' } });
		expect(FakeWorker.made).toHaveLength(1);
	});

	it('retries once in a fresh worker after a time-out', async () => {
		const g = guarded([10, null], [10, 50]);
		const out = g.run((id) => ({ id, q: 'again' }));
		await vi.advanceTimersByTimeAsync(1600);
		expect(FakeWorker.made[0]!.terminated).toBe(true);
		await vi.advanceTimersByTimeAsync(100);
		await expect(out).resolves.toMatchObject({ status: 'done', response: { a: 'AGAIN' } });
		expect(FakeWorker.made).toHaveLength(2);
	});

	it('reports a request that times out twice', async () => {
		const g = guarded([10, null]);
		const out = g.run((id) => ({ id, q: 'stuck' }));
		await vi.advanceTimersByTimeAsync(3200);
		await expect(out).resolves.toEqual({ status: 'timeout' });
		expect(FakeWorker.made.map((w) => w.terminated)).toEqual([true, true]);
	});

	it('says so after the first time-out when another try would only take as long', async () => {
		const g = new GuardedWorker<Req, Res>(() => new FakeWorker(10, null) as unknown as Worker, {
			limit: 1500,
			retry: false
		});
		const out = g.run((id) => ({ id, q: 'long' }));
		await vi.advanceTimersByTimeAsync(1600);
		await expect(out).resolves.toEqual({ status: 'timeout' });
		expect(FakeWorker.made).toHaveLength(1);
	});

	it('keeps a loading worker when a newer request arrives, but replaces a busy one', async () => {
		const g = guarded([1000, null], [10, 20]);
		const first = g.run((id) => ({ id, q: 'a' }));
		const second = g.run((id) => ({ id, q: 'b' }));
		await expect(first).resolves.toEqual({ status: 'superseded' });
		expect(FakeWorker.made).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1100);
		// "b" is now running in a worker that never answers; a third request replaces that worker.
		expect(FakeWorker.made[0]!.posted.map((r) => r.q)).toEqual(['b']);
		const third = g.run((id) => ({ id, q: 'c' }));
		await expect(second).resolves.toEqual({ status: 'superseded' });
		expect(FakeWorker.made[0]!.terminated).toBe(true);
		await vi.advanceTimersByTimeAsync(100);
		await expect(third).resolves.toMatchObject({ status: 'done', response: { a: 'C' } });
	});

	it('fails clearly when the worker cannot load', async () => {
		const g = guarded([10, 10, true]);
		const out = g.run((id) => ({ id, q: 'x' }));
		await vi.advanceTimersByTimeAsync(20);
		await expect(out).resolves.toMatchObject({ status: 'failed' });
	});

	it('settles even if browser policy prevents worker construction', async () => {
		const g = new GuardedWorker<Req, Res>(
			() => {
				throw new DOMException('Blocked', 'SecurityError');
			},
			{ limit: 100 }
		);
		await expect(g.run((id) => ({ id, q: 'x' }))).resolves.toMatchObject({ status: 'failed' });
	});

	it('releases a denied transfer without waiting for a retry', async () => {
		const g = guarded([10, null]);
		const out = g.run((id) => ({ id, q: 'x' }));
		const worker = FakeWorker.made[0]!;
		worker.postMessage = () => {
			throw new DOMException('Blocked', 'DataCloneError');
		};
		await vi.advanceTimersByTimeAsync(20);
		await expect(out).resolves.toMatchObject({ status: 'failed' });
		expect(worker.terminated).toBe(true);
	});
});
