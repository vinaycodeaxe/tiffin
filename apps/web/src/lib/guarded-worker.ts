/**
 * Runs requests in a worker under a time limit, so code that can run away (a catastrophic regular
 * expression, a huge input) never freezes the page.
 *
 * The limit covers only the work itself. It starts once the worker has loaded its code and posted
 * `{ ready: true }`, so a slow first load (a cold cache, a busy phone) is never mistaken for a
 * runaway request. A request that runs out of time terminates the worker and is retried once in a
 * fresh worker before it is reported as too slow, unless `retry` is false: work that is simply long
 * takes just as long again.
 */

export type Outcome<Res> =
	| { status: 'done'; response: Res }
	| { status: 'timeout' }
	| { status: 'superseded' }
	| { status: 'failed'; error: string };

interface Current<Res> {
	id: number;
	settle: (o: Outcome<Res>) => void;
	timer?: ReturnType<typeof setTimeout>;
	/** Posted to the worker and not yet answered. */
	running: boolean;
}

export class GuardedWorker<Req extends { id: number }, Res extends { id: number }> {
	#create: () => Worker;
	#limit: number;
	#loadLimit: number;
	#retry: boolean;
	#worker: Worker | null = null;
	#ready: Promise<boolean> | null = null;
	#cancelLoad?: () => void;
	#seq = 0;
	#current: Current<Res> | null = null;

	constructor(create: () => Worker, opts: { limit: number; loadLimit?: number; retry?: boolean }) {
		this.#create = create;
		this.#retry = opts.retry ?? true;
		this.#limit = opts.limit;
		this.#loadLimit = opts.loadLimit ?? 20_000;
	}

	/** Start loading the worker now, so the first request doesn't wait for it. */
	warm(): void {
		void this.#spawn();
	}

	#spawn(): Promise<boolean> {
		if (this.#ready) return this.#ready;
		let w: Worker;
		try {
			w = this.#create();
		} catch {
			// A browser policy can deny creation before a worker exists to emit an error.
			return Promise.resolve(false);
		}
		this.#worker = w;
		this.#ready = new Promise<boolean>((resolve) => {
			const timer = setTimeout(() => resolve(false), this.#loadLimit);
			this.#cancelLoad = () => {
				clearTimeout(timer);
				resolve(false);
			};
			w.addEventListener('message', (e: MessageEvent<{ ready?: boolean }>) => {
				if (e.data?.ready !== true) return;
				clearTimeout(timer);
				resolve(true);
			});
			w.addEventListener('error', () => {
				clearTimeout(timer);
				resolve(false);
			});
		});
		w.addEventListener('message', (e: MessageEvent<Res>) => this.#answer(e.data));
		return this.#ready;
	}

	#kill(): void {
		this.#cancelLoad?.();
		this.#cancelLoad = undefined;
		this.#worker?.terminate();
		this.#worker = null;
		this.#ready = null;
	}

	#answer(res: Res): void {
		const cur = this.#current;
		if (!cur || typeof res?.id !== 'number' || res.id !== cur.id) return;
		clearTimeout(cur.timer);
		this.#current = null;
		cur.settle({ status: 'done', response: res });
	}

	/** Run a request. A newer call supersedes an older one that hasn't been answered. */
	run(make: (id: number) => Req): Promise<Outcome<Res>> {
		const prev = this.#current;
		if (prev) {
			clearTimeout(prev.timer);
			// Busy with stale input: replace the worker rather than queue behind it. A worker that is
			// still loading is kept — killing it would only start the slow part over.
			if (prev.running) this.#kill();
			prev.settle({ status: 'superseded' });
		}
		const id = ++this.#seq;
		return new Promise<Outcome<Res>>((settle) => {
			const cur: Current<Res> = { id, settle, running: false };
			this.#current = cur;
			const attempt = async (retried: boolean) => {
				const ready = await this.#spawn();
				if (this.#current !== cur) return;
				if (!ready) {
					this.#kill();
					this.#current = null;
					settle({ status: 'failed', error: 'The preview couldn’t start in this browser.' });
					return;
				}
				cur.running = true;
				cur.timer = setTimeout(() => {
					if (this.#current !== cur) return;
					cur.running = false;
					this.#kill();
					if (retried || !this.#retry) {
						this.#current = null;
						settle({ status: 'timeout' });
					} else void attempt(true);
				}, this.#limit);
				const request = make(id);
				try {
					this.#worker!.postMessage(request);
				} catch {
					clearTimeout(cur.timer);
					this.#kill();
					this.#current = null;
					settle({ status: 'failed', error: 'The preview could not open this input.' });
				}
			};
			void attempt(false);
		});
	}

	dispose(): void {
		const cur = this.#current;
		this.#current = null;
		if (cur) {
			clearTimeout(cur.timer);
			cur.settle({ status: 'superseded' });
		}
		this.#kill();
	}
}
