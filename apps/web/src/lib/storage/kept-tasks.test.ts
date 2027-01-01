import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CopyOrder } from './copies';

type Entry = Folder | Stored;
type Folder = Map<string, Entry>;
interface Stored {
	bytes: Uint8Array<ArrayBuffer>;
}

/** One browser with one tab: its private storage with so many bytes free, and its database of copies (copies.ts). */
class Browser {
	free = Infinity;
	readonly root: Folder = new Map();
	readonly copies = new Map<string, Map<string, Blob>>();
	/** How long it takes to copy a file, and why it won't. */
	copying = 0;
	refuses = '';
	/** How many were opened. Their space isn't free before they're closed. */
	opened = 0;
	/** Requests are done one after another. */
	private turn: Promise<unknown> = Promise.resolve();
	serviceWorker: 'new' | 'old' | 'none' = 'new';
	userAgent = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0 Safari/537.36';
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
					truncate: resize,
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

	private database() {
		const request = <T>(what: () => T | Promise<T>): Promise<T> => {
			const done = this.turn.then(what);
			this.turn = done.catch(() => {});
			return done;
		};
		const of = (tab: string) => this.copies.get(tab) ?? new Map<string, Blob>();
		return {
			putCopy: (tab: string, name: string, blob: Blob, begun?: () => void) => {
				begun?.();
				return request(async () => {
					if (this.refuses) throw new DOMException(this.refuses, this.refuses);
					await new Promise((done) => setTimeout(done, this.copying));
					this.copies.set(tab, of(tab).set(name, blob));
				});
			},
			hasCopy: (tab: string, name: string) => request(() => of(tab).has(name)),
			openCopy: (tab: string, name: string) =>
				request(() => {
					const copy = of(tab).get(name);
					this.opened++;
					return copy && new File([copy], 'its own name', { type: copy.type });
				}),
			copiesOf: (tab: string) => request(() => [...of(tab).keys()]),
			tabsWithCopies: () => request(() => [...this.copies.keys()]),
			removeCopies: (tab: string, name?: string) =>
				request(() => {
					if (name !== undefined) of(tab).delete(name);
					if (name === undefined || !of(tab).size) this.copies.delete(tab);
				}),
			eraseCopies: () => request(() => this.copies.clear())
		};
	}
	/** The service worker, which stays when the page goes. */
	private tell(said: { type: string } & CopyOrder, ports?: MessagePort[]) {
		this.told.push(said.type === 'copy' ? said.type : said);
		if (said.type !== 'copy' || this.serviceWorker === 'old') return;
		const answer = (text = '') => ports![0]!.postMessage(text);
		void this.database()
			.putCopy(said.tab, said.name, said.blob, () => void setTimeout(answer, 250))
			.then(
				() => answer(),
				(error: Error) => answer(error.name)
			);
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
			userAgent: this.userAgent,
			storage: { getDirectory: () => Promise.resolve(this.folder(this.root)) },
			serviceWorker: {
				controller: this.serviceWorker === 'none' ? null : { postMessage: this.tell.bind(this) }
			},
			locks: {
				query: () =>
					Promise.resolve({ held: [...this.held].map((name) => ({ name })), pending: [] }),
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
		vi.doMock('./copies.js', async (original) => ({
			...(await original<object>()),
			...this.database()
		}));
		await this.worker();
		const [kept, work, folder] = await Promise.all([
			import('./kept-tasks.js'),
			import('./work-files.js'),
			import('./work-folder.js')
		]);
		return { ...kept, ...folder, work };
	}
	/** Its worker that looks for room, on the same thread. */
	private async worker() {
		const scope: { onmessage?: (e: object) => void; postMessage?: (data: unknown) => void } = {};
		vi.stubGlobal('self', scope);
		await import('@tiffin/tools/lib/room.worker');
		class RoomWorker {
			onmessage?: (e: object) => void;
			postMessage(data: unknown) {
				scope.postMessage = (reply) => this.onmessage?.({ data: reply });
				scope.onmessage?.({ data });
			}
			terminate() {}
		}
		vi.stubGlobal('Worker', RoomWorker);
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
		const tabs = new Set([...work.keys(), ...this.copies.keys()]);
		const names = (of?: ReadonlyMap<string, unknown>) => [...(of?.keys() ?? [])];
		return [...tabs].map((tab) => [...names(this.copies.get(tab)), ...names(work.get(tab))]);
	}
}
/** Lets so much time go by, messages included. */
async function pass(ms = 0) {
	await vi.advanceTimersByTimeAsync(ms);
	await new Promise((done) => setImmediate(done));
	await vi.advanceTimersByTimeAsync(0);
}
/** What a promise brings while so much time goes by. */
async function within<T>(promise: Promise<T>, ms = 1000): Promise<T> {
	let over = false;
	const end = () => void (over = true);
	promise.then(end, end);
	for (let at = 0; !over && at < ms; at += 50) await pass(50);
	if (!over) throw new Error(`Not within ${ms} ms`);
	return promise;
}

const video = () => new Blob(['a long video'], { type: 'video/mp4' });
const large = (megabytes: number) =>
	Object.defineProperty(video(), 'size', { value: megabytes * 2 ** 20 });
let browser: Browser;
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	browser = new Browser();
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});
const kept = (page: Awaited<ReturnType<Browser['open']>>, blob = video()) =>
	within(page.keep(blob));

it('gives a tab its tasks and their files back after a refresh, and deletes the rest', async () => {
	let page = await browser.open();
	expect(await page.reopen()).toBeUndefined();
	const input = video();
	const name = await kept(page, input);
	// The same again isn't copied again.
	expect(await page.keep(input)).toBe(name);
	expect(browser.told).toEqual(['copy']);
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
	await pass(3000);
	page = await browser.open();
	expect(await page.reopen()).toBeUndefined();
	await vi.advanceTimersByTimeAsync(0);
	expect(browser.files.flat()).toEqual([]);
});

it('works as before when something else is written there', async () => {
	for (const text of ['{"tasks":[1]}', 'null', 'no JSON', '{"tab":"x","files":null}']) {
		browser.session = new Map([['tiffin:tasks', text]]);
		const page = await browser.open();
		expect(await page.reopen()).toBeUndefined();
		expect(await kept(page)).toMatch(/^copy-/);
		browser.leave();
	}
});

it('tells a crash from a refresh, and a duplicate from both', async () => {
	let page = await browser.open();
	const name = await kept(page);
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

it('counts a file as soon as the browser copies it, which goes on when the page goes', async () => {
	let page = await browser.open();
	browser.copying = 2000;
	const both = Promise.all([page.keep(video()), page.keep(new Blob(['another one']))]);
	const [a, b] = await within(both, 500);
	page.describe(['a', 'b'], [a, b]);
	expect(browser.files.flat()).toEqual([]);
	browser.leave();
	page = await browser.open();
	expect(await within(page.reopen(), 5000)).toEqual({ tasks: ['a', 'b'], left: true });
	expect(await (await page.file(b))!.text()).toBe('another one');
});

it('copies by itself without a service worker, beside an old one, and in Safari', async () => {
	const ways = [
		['none', 0],
		['old', 3000],
		// Its service worker could do nothing else meanwhile.
		['new', 0]
	] as const;
	browser.copying = 2000;
	for (const [serviceWorker, wait] of ways) {
		browser.serviceWorker = serviceWorker;
		if (serviceWorker === 'new')
			browser.userAgent =
				'Mozilla/5.0 AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';
		const page = await browser.open();
		const keeping = page.keep(video());
		// It would end with the page.
		await expect(within(keeping, wait + 1500)).rejects.toThrow('Not within');
		const name = await within(keeping);
		expect(browser.files.flat()).toContain(name);
		browser.leave();
	}
	expect(browser.told.filter((said) => said === 'copy')).toHaveLength(1);
});

it('keeps nothing where the browser refuses it, as in a private window', async () => {
	browser.refuses = 'QuotaExceededError';
	for (browser.serviceWorker of ['new', 'none'] as const)
		await expect(kept(await browser.open())).rejects.toThrow('QuotaExceededError');
	expect(browser.files.flat()).toEqual([]);
});

it('looks for room after the copies, and deletes them if the disk is full, but not if it is slow', async () => {
	const page = await browser.open();
	const first = await kept(page, large(300));
	await pass();
	browser.free = 0;
	// Too little to look.
	const second = await kept(page, large(200));
	await pass();
	expect(browser.files).toEqual([[first, second]]);
	const third = await kept(page, large(100));
	await pass(1000);
	expect(browser.files).toEqual([[first]]);
	expect([...page.gone]).toEqual([second, third]);
	expect(browser.opened).toBe(0);

	browser.free = Infinity;
	let time = 0;
	vi.spyOn(performance, 'now').mockImplementation(() => (time += 4000));
	const fourth = await kept(page, large(300));
	await pass(1000);
	expect(time).toBeGreaterThan(10_000);
	expect(browser.files).toEqual([[first, fourth]]);
});

it('deletes a file once no task needs it and nothing uses it', async () => {
	const page = await browser.open();
	const [a, b] = await within(Promise.all([page.keep(video()), page.keep(video())]));
	page.describe(['a', 'b'], [a, b]);
	const release = page.work.hold([{ blob: (await page.file(b))! }]);
	page.describe(['none'], []);
	await pass(4000);
	expect(browser.files).toEqual([[b]]);
	release();
	await pass(4000);
	expect(browser.files.flat()).toEqual([]);
});

it('erases what is still being copied, too', async () => {
	const page = await browser.open();
	browser.copying = 2000;
	page.describe(['a'], [await kept(page)]);
	// One that is under way, and one that somebody has asked for in the same moment.
	const late = [page.keep(video())];
	await pass(100);
	late.push(page.keep(video()));
	const ends = Promise.all(
		late.map((copy) => expect(copy).rejects.toMatchObject({ name: 'AbortError' }))
	);
	await within(page.work.eraseWork(), 8000);
	await pass(1000);
	await ends;
	await pass(2000);
	expect(browser.files).toEqual([]);
	expect(browser.session.size).toBe(0);
	browser.copying = 0;
	expect(await kept(page)).toMatch(/^copy-/);
});

it('gives results the room of copies, but not of what a task works on since a refresh', async () => {
	let page = await browser.open();
	const before = await kept(page);
	page.describe(['a'], [before]);
	browser.leave();
	await pass(100);
	const job = Date.now();
	page = await browser.open();
	await page.reopen();
	await pass(100);
	await kept(page);
	const disk = page.jobDisk(page.work.tab, job, page.work.begun);
	expect([await disk.makeRoom!(), await disk.makeRoom!()]).toEqual([true, false]);
	expect(browser.files).toEqual([[before]]);
});

it('tidies up after closed tabs, but not after one that may come back', async () => {
	let page = await browser.open();
	page.describe(['a task'], [await kept(page)]);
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

	page.describe(['a task'], [await kept(page)]);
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
