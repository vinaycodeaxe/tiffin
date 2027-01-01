import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Entry = Folder | Stored;
type Folder = Map<string, Entry>;
interface Stored {
	bytes: Uint8Array<ArrayBuffer>;
}

/** One browser with one tab: its private storage, with so many bytes free and no more than the quota for a file. */
class Browser {
	quota = Infinity;
	free = Infinity;
	readonly root: Folder = new Map();
	private readonly held = new Set<string>();
	private own: string[] = [];
	private page = new EventTarget();
	/** What the page tells the service worker. */
	told: unknown[] = [];
	readonly local = new Map<string, string>();
	session = new Map<string, string>();

	private folder(entries: Folder): object {
		const missing = () => Promise.reject(new DOMException('', 'NotFoundError'));
		const find = (name: string, create: boolean | undefined, make: () => Entry) => {
			if (!entries.has(name) && create) entries.set(name, make());
			return entries.get(name);
		};
		return {
			keys: () => [...entries.keys()].values(),
			getDirectoryHandle: (name: string, { create }: { create?: boolean } = {}) => {
				const found = find(name, create, () => new Map());
				return found instanceof Map ? Promise.resolve(this.folder(found)) : missing();
			},
			getFileHandle: (name: string, { create }: { create?: boolean } = {}) => {
				const found = find(name, create, () => ({ bytes: new Uint8Array() }));
				return found && !(found instanceof Map)
					? Promise.resolve(this.file(name, found))
					: missing();
			},
			removeEntry: (name: string) => (entries.delete(name) ? Promise.resolve() : missing())
		};
	}
	private file(name: string, stored: Stored): object {
		const resize = (size: number) => {
			const next = new Uint8Array(Math.min(size, 10_000));
			next.set(stored.bytes.subarray(0, size));
			stored.bytes = next;
		};
		return {
			name,
			getFile: () => Promise.resolve(new File([stored.bytes], name)),
			createSyncAccessHandle: () =>
				Promise.resolve({
					truncate: (size: number) => {
						if (size > this.quota) throw new DOMException('', 'QuotaExceededError');
						resize(size);
					},
					write: (data: Uint8Array, { at }: { at: number }) => {
						if (at + data.length > this.free) return 0;
						if (at + data.length > stored.bytes.length) resize(at + data.length);
						if (at < stored.bytes.length) stored.bytes.set(data.subarray(0, 10_000), at);
						return data.length;
					},
					flush() {},
					close() {}
				})
		};
	}

	/** A page of this tab, once the one before has gone. */
	async open() {
		vi.resetModules();
		this.page = new EventTarget();
		const store = (of: Map<string, string>) => ({
			getItem: (key: string) => of.get(key) ?? null,
			setItem: (key: string, value: string) => void of.set(key, value),
			removeItem: (key: string) => void of.delete(key)
		});
		vi.stubGlobal('sessionStorage', store(this.session));
		vi.stubGlobal('localStorage', store(this.local));
		vi.stubGlobal('document', {});
		vi.stubGlobal('window', this.page);
		vi.stubGlobal('navigator', {
			storage: { getDirectory: () => Promise.resolve(this.folder(this.root)) },
			serviceWorker: { controller: { postMessage: (said: unknown) => this.told.push(said) } },
			locks: {
				query: () => Promise.resolve({ held: [...this.held].map((name) => ({ name })) }),
				request: async (name: string, a: unknown, b: unknown) => {
					const use = (b ?? a) as (lock: object | null) => unknown;
					const { signal, ifAvailable } = (b ? a : {}) as LockOptions;
					while (this.held.has(name)) {
						if (ifAvailable) return use(null);
						await new Promise((done) => signal!.addEventListener('abort', done));
						if (signal?.aborted) throw new DOMException('', 'TimeoutError');
					}
					this.held.add(name);
					this.own.push(name);
					const result = await use({ name });
					this.held.delete(name);
					return result;
				}
			}
		});
		await this.worker();
		const [kept, work, folder] = await Promise.all([
			import('./kept-tasks.js'),
			import('./work-files.js'),
			import('./work-folder.js')
		]);
		return { ...kept, ...folder, work };
	}
	/** Its worker for copies, on the same thread. */
	private async worker() {
		const scope: { onmessage?: (e: object) => void; postMessage?: (data: unknown) => void } = {};
		vi.stubGlobal('self', scope);
		await import('./keep.worker.js');
		class KeepWorker {
			onmessage?: (e: object) => void;
			postMessage(data: unknown) {
				scope.postMessage = (reply) => this.onmessage?.({ data: reply });
				scope.onmessage?.({ data });
			}
			terminate() {}
		}
		vi.stubGlobal('Worker', KeepWorker);
	}
	leave() {
		this.page.dispatchEvent(new Event('pagehide'));
		this.crash();
	}
	crash() {
		for (const name of this.own) this.held.delete(name);
		this.own = [];
	}
	/** The files of each tab. */
	get files() {
		const work = (this.root.get('work') ?? new Map()) as Map<string, Folder>;
		return [...work.values()].map((files) => [...files.keys()]);
	}
}

const video = () => new Blob(['a long video'], { type: 'video/mp4' });
let browser: Browser;
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
	browser = new Browser();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('gives a tab its tasks and their files back after a refresh, and deletes the rest', async () => {
	let page = await browser.open();
	expect(await page.reopen()).toBeUndefined();
	const input = video();
	const name = await page.keep(input);
	// The same again isn't copied again.
	expect(await page.keep(input)).toBe(name);
	const disk = page.jobDisk(page.work.tab, 1, page.work.begun);
	const [result, private_] = [await disk.create('mp4'), await disk.create('mp4')];
	expect(page.describe([{ title: 'One' }], [name, result.name])).toBe(true);
	expect(browser.files).toEqual([[name, result.name, private_.name]]);

	browser.leave();
	expect(browser.told).toContainEqual({ type: 'left', tab: page.work.tab });
	page = await browser.open();
	expect(await page.reopen()).toEqual({ tasks: [{ title: 'One' }], left: true });
	await vi.advanceTimersByTimeAsync(0);
	expect(browser.files).toEqual([[name, result.name]]);
	const back = (await page.file(name))!;
	expect([back.type, back.stored, await back.text()]).toEqual(['video/mp4', name, 'a long video']);
	expect(await page.keep(back)).toBe(name);
	expect(await page.file(private_.name)).toBeUndefined();

	// Without tasks, nothing comes back.
	expect(page.describe([], [])).toBe(true);
	browser.leave();
	page = await browser.open();
	expect(await page.reopen()).toBeUndefined();
	expect(browser.files).toEqual([]);
});

it('works as before when something else is written there', async () => {
	for (const text of ['{"tasks":[1]}', 'null', 'no JSON', '{"tab":"x","files":null}']) {
		browser.session = new Map([['tiffin:tasks', text]]);
		const page = await browser.open();
		expect(await page.reopen()).toBeUndefined();
		expect(await page.keep(video())).toMatch(/^copy-/);
		browser.leave();
	}
});

it('tells a crash from a refresh, and a duplicate from both', async () => {
	let page = await browser.open();
	const name = await page.keep(video());
	page.describe(['a task'], [name]);
	const { tab } = page.work;
	const copied = new Map(browser.session);
	browser.crash();
	page = await browser.open();
	expect(await page.reopen()).toEqual({ tasks: ['a task'], left: false });

	// Its own page is still open, and this one has a copy of what's in its sessionStorage.
	browser.session = copied;
	page = await browser.open();
	expect(await page.reopen()).toBeUndefined();
	expect(page.work.tab).not.toBe(tab);
	expect(browser.files).toEqual([[name]]);
});

it('deletes a file once no task needs it and nothing uses it', async () => {
	const page = await browser.open();
	const [a, b] = await Promise.all([page.keep(video()), page.keep(video())]);
	page.describe(['a', 'b'], [a, b]);
	const release = page.work.hold([{ blob: (await page.file(b))! }]);
	page.describe(['none'], []);
	await vi.advanceTimersByTimeAsync(4000);
	expect(browser.files).toEqual([[b]]);
	release();
	await vi.advanceTimersByTimeAsync(4000);
	expect(browser.files).toEqual([[]]);
});

it('stops copying before everything is erased', async () => {
	const page = await browser.open();
	const { Worker } = globalThis;
	const slow = { postMessage() {}, terminate: vi.fn() };
	vi.stubGlobal('Worker', function () {
		return slow;
	});
	const copies = ['a', 'b'].map((text) => page.keep(new Blob([text])));
	const ends = Promise.allSettled(copies);
	await vi.advanceTimersByTimeAsync(0);
	const later = page.keep(new Blob(['c'])).catch((error: Error) => error.name);
	await vi.advanceTimersByTimeAsync(0);
	await page.work.eraseWork();
	expect((await ends).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
	expect(await later).toBe('AbortError');
	expect(slow.terminate).toHaveBeenCalledOnce();
	expect(browser.files).toEqual([]);
	vi.stubGlobal('Worker', Worker);
	expect(await page.keep(video())).toMatch(/^copy-/);
});

it('keeps nothing without room for it, and a result takes the room of copies', async () => {
	const page = await browser.open();
	const name = await page.keep(video());
	// A private window.
	browser.quota = 5;
	await expect(page.keep(video())).rejects.toThrow('QuotaExceededError');
	browser.quota = Infinity;
	browser.free = 5;
	await expect(page.keep(video())).rejects.toThrow('No room');
	expect(browser.files).toEqual([[name]]);
	const disk = page.jobDisk(page.work.tab, 1, page.work.begun);
	expect([await disk.makeRoom!(), await disk.makeRoom!(), browser.files]).toEqual([
		true,
		false,
		[[]]
	]);
});

it('tidies up after closed tabs, but not after one that may come back', async () => {
	let page = await browser.open();
	page.describe(['a task'], [await page.keep(video())]);
	browser.leave();
	// Another tab looks at once, and again later.
	browser.session = new Map();
	page = await browser.open();
	await page.work.tidy();
	expect(browser.files).toHaveLength(1);
	await vi.advanceTimersByTimeAsync(61_000);
	await page.work.tidy();
	expect(browser.files).toHaveLength(0);
	expect(browser.local.has('tiffin:work')).toBe(false);

	page.describe(['a task'], [await page.keep(video())]);
	browser.crash();
	browser.session = new Map();
	page = await browser.open();
	await page.work.tidy();
	await vi.advanceTimersByTimeAsync(3600_000);
	await page.work.tidy();
	expect(browser.files).toHaveLength(1);
	await vi.advanceTimersByTimeAsync(24 * 3600_000);
	await page.work.tidy();
	expect(browser.files).toHaveLength(0);
});
