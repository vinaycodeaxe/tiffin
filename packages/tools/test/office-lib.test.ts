import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csvFilterOptions, sniffCsv } from '../src/lib/office-csv';
import { changesLayout, patchOdf, patchStylesXml, toMm, xlsxHasPaperSize, type PageSetup } from '../src/lib/office-layout';
import { paperForLocale, usualPaper } from '../src/lib/paper';
import {
	cacheStore,
	chunkUrl,
	downloadChunks,
	downloadOffice,
	memoryStore,
	officeChunks,
	officeDownloading,
	officeSize,
	pruneOldChunks,
	removeChunks,
	type PackChunk
} from '../src/lib/office-pack';
import { officeSupport, type OfficeEnvironment } from '../src/lib/office-support';
import { allFontPaths, fontPath, latinFamilyFor, scriptsIn, splitByScript } from '../src/lib/fonts';
import { formatListNumber } from '../src/lib/list-number';
import { bulletText, dataUrlBlob, pageStarts } from '../src/office/word-lite';
import { sha256Hex } from '../src/lib/packs';
import packs from '../src/ai/packs.json';
import type { EngineReply } from '../src/office/engine.worker';
import { bytes, ctx, file } from './helpers';

const enc = (s: string) => new TextEncoder().encode(s);

describe('CSV import options', () => {
	it('finds the separator, ignoring quoted text', () => {
		expect(sniffCsv(enc('a,b,c\n1,2,3\n'))).toMatchObject({ separator: 44 });
		expect(sniffCsv(enc('name;city\n"Rao, A";Pune\n'))).toMatchObject({ separator: 59 });
		expect(sniffCsv(enc('a|b\n1|2\n'))).toMatchObject({ separator: 124 });
		expect(sniffCsv(enc('a\tb\n1\t2\n'))).toMatchObject({ separator: 9 });
		expect(sniffCsv(enc('one column only\n'), 'list.tsv')).toMatchObject({ separator: 9 });
		// Below a title, and not in a list with one column.
		expect(sniffCsv(enc('Sales report, 2025\nCity;Amount\nPune;5\nLeh;6\n'))).toMatchObject({ separator: 59 });
		expect(sniffCsv(enc('Statement\nDate\tAmount\n1 Jan\t1,500.00\n2 Jan\t2,500.00\n'))).toMatchObject({ separator: 9 });
		expect(sniffCsv(enc('Notes\nfirst; second\nthird\nfourth; fifth\nsixth\n'))).toMatchObject({ separator: 44 });
	});

	it.each([
		// Excel leaves out blank cells at the end of a row, so the commas in the amounts can be the more regular ones.
		[';', 'Name;Preis;Notiz\nA;1,50;neu\nB;2,75\nC;3,20\nD;4,10\n'],
		['\t', 'Shop\tSale\tNote\nPune\t1,25,000\tpaid\nLeh\t2,40,500\nGoa\t3,12,000\n'],
		['|', 'Shop|Sale|Note\nPune|40,500|paid\nLeh|12,000\nGoa|15,250\n'],
		[',', 'Name,Tags\nAsha,a;b;c\nRavi\nMeena,d;e;f\nZoya\n'],
		// In every line, headings included.
		[';', 'Name, Vorname;Geboren;Notiz\nRao, Asha;1.1.1990;neu\nRoy, Ravi;2.2.1991\n'],
		[',', 'Order,Item (size; colour),Qty,Price\n1,Shirt M; blue,2,499.00\n2,Shirt L; red,1,549.00\n'],
		[',', 'Date,Page | Site,Views,Clicks\n1 May,Home | Shop,12,3\n2 May,Help | Shop,7,1\n'],
		[';', 'Name;Address, City, State\nAsha;1 MG Road, Pune, MH\nRavi;Shop 2, Leh, LA\n'],
		[',', 'Asha,a;b,12.8.2025,499\nRavi,c;d,1.9.2025,250\nMeena,e;f,3.2.2025,75\n'],
		[';', 'Asha;1,50;2,75\nRavi;3,25;4\nMeena;5,10;6,20\n'],
		// With a space after each one.
		[',', 'Name, Tags\nAsha, a;b\nRavi, c;d\n'],
		// Below a title that has another one.
		[';', 'Umsatz, 2025\nStadt;Betrag\nPune;1,50\nLeh;2,75\n'],
		['\t', 'Report for Pune, Leh and Goa\n\nShop\tSale\nPune\t1,500\nLeh\t2,500\n'],
		[',', 'Stand: Mai; ohne Leh\nName,Tags\nAsha,a;b\nRavi,c;d\n'],
		// Above a note that has one.
		[';', 'Name;Preis\nA;1,50\nB;2,75\nPreise in EUR, ohne MwSt.\n'],
		// Line breaks in a cell.
		[';', 'Name;Address;Sum\nAsha;"Flat 4, MG Road\nPune, 411001";5,50\nRavi;"Shop 2, Leh\nLadakh, 194101";7,25\n'],
		// One column.
		[',', 'Address\nFlat 4, MG Road, Pune\nLeh\nShop 2, Main Bazaar\n']
	])('finds the separator %j in %j', (separator, text) => {
		expect(String.fromCharCode(sniffCsv(enc(text)).separator)).toBe(separator);
	});

	it('detects the encoding', () => {
		expect(sniffCsv(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a,ü\n')])).charset).toBe(76);
		expect(sniffCsv(new Uint8Array([0xff, 0xfe, 0x61, 0, 0x2c, 0, 0x62, 0]))).toMatchObject({ charset: 65535, separator: 44 });
		expect(sniffCsv(new Uint8Array([...enc('a,'), 0xe9, 0x0a])).charset).toBe(1);
		expect(sniffCsv(enc('नाम,शहर\n')).charset).toBe(76);
		// One letter cut in half doesn't change what the rest is.
		expect(sniffCsv(new Uint8Array([...enc('नाम,शहर\nअनीता,'), 0xe0, 0xa4, 0x0a])).charset).toBe(76);
		// A character cut off by the end of the 256 KB sample is still UTF-8.
		const big = new Uint8Array([...enc('x,'.repeat(131071)), 0xe0, 0xa4, 0xa8, 0x0a]);
		expect(big.length).toBeGreaterThan(256 * 1024);
		expect(sniffCsv(big).charset).toBe(76);
		expect(csvFilterOptions({ separator: 59, charset: 1 })).toBe('59,34,1,1,,1033,false,true');
	});
});

describe('page setup', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});
	const base: PageSetup = { orientation: 'auto', paper: 'auto', fit: 'auto', gridlines: false, noHeaders: false, defaultPaper: 'a4' };
	const layout = (attrs: string) => `<style:page-layout style:name="pm1"><style:page-layout-properties ${attrs}/></style:page-layout>`;

	it('picks the paper of the reader’s region', () => {
		expect(paperForLocale('en-IN')).toBe('a4');
		expect(paperForLocale('en-US')).toBe('letter');
		expect(paperForLocale('es_MX')).toBe('letter');
		expect(paperForLocale('zh-Hans-CN')).toBe('a4');
		expect(paperForLocale('fr')).toBe('a4');
		expect(paperForLocale(undefined)).toBe('a4');
	});

	it('knows a browser in “English (US)” that isn’t in the US by its time zone', () => {
		for (const zone of ['Asia/Kolkata', 'Asia/Calcutta', 'Asia/Dubai', 'Africa/Lagos', 'Europe/Berlin', 'Australia/Sydney', 'Indian/Mauritius'])
			expect(paperForLocale('en-US', zone), zone).toBe('a4');
		for (const zone of ['America/New_York', 'America/Argentina/Ushuaia', 'Pacific/Honolulu', 'Asia/Manila', 'UTC', 'Etc/GMT-5', 'Etc/Unknown', '', undefined])
			expect(paperForLocale('en-US', zone), String(zone)).toBe('letter');
		// Other regions say themselves which paper they use.
		expect(paperForLocale('es-MX', 'Europe/Madrid')).toBe('letter');
		expect(paperForLocale('en-IN', 'America/New_York')).toBe('a4');
	});

	it('starts with the paper of the device’s own language and time zone', () => {
		vi.stubGlobal('navigator', { language: 'en-US' });
		const zone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
		for (const [timeZone, paper] of [['Asia/Kolkata', 'a4'], ['America/Chicago', 'letter']] as const) {
			zone.mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
			expect(usualPaper(), timeZone).toBe(paper);
		}
	});

	it('reads the lengths in office files', () => {
		expect(toMm('8.5in')).toBeCloseTo(215.9);
		expect(toMm('21cm')).toBe(210);
		expect(toMm('auto')).toBeNull();
	});

	it('only rewrites a layout when something changes', () => {
		expect(changesLayout(base, 'text')).toBe(false);
		expect(changesLayout({ ...base, fit: 'width' }, 'text')).toBe(false);
		expect(changesLayout({ ...base, fit: 'width' }, 'spreadsheet')).toBe(true);
		expect(changesLayout({ ...base, orientation: 'landscape' }, 'text')).toBe(true);
		expect(changesLayout({ ...base, forceDefaultPaper: true }, 'text')).toBe(true);
	});

	it('turns pages and sets paper sizes', () => {
		const portrait = layout('fo:page-width="21cm" fo:page-height="29.7cm" style:print-orientation="portrait" fo:margin-top="2cm"');
		const out = patchStylesXml(portrait, { ...base, orientation: 'landscape' }, 'text');
		expect(out).toContain('fo:page-width="297mm" fo:page-height="210mm" style:print-orientation="landscape" fo:margin-top="2cm"');
		// No size at all (LibreOffice's US Letter default for new pages): the default paper fills it in.
		expect(patchStylesXml(layout('style:writing-mode="lr-tb"'), base, 'text')).toContain('fo:page-width="210mm" fo:page-height="297mm"');
		const letter = patchStylesXml(portrait, { ...base, paper: 'letter' }, 'text');
		expect(letter).toContain('fo:page-width="215.9mm" fo:page-height="279.4mm"');
		// A landscape page stays landscape on another paper.
		const wide = layout('fo:page-width="11in" fo:page-height="8.5in"');
		expect(patchStylesXml(wide, { ...base, paper: 'a4' }, 'text')).toContain('fo:page-width="297mm" fo:page-height="210mm" style:print-orientation="landscape"');
	});

	it('fits sheets, prints gridlines and drops headers', () => {
		const sheet =
			layout('fo:page-width="8.5in" fo:page-height="11in" style:scale-to="100%" style:print="charts drawings objects zero-values"') +
			'<style:master-page style:name="Default"><style:header-style/><style:header><text:p>Sheet</text:p></style:header><style:footer-left/></style:master-page>';
		const width = patchStylesXml(sheet, { ...base, fit: 'width', gridlines: true, noHeaders: true }, 'spreadsheet');
		expect(width).toContain('style:scale-to-X="1" style:scale-to-Y="0"');
		expect(width).not.toContain('style:scale-to="100%"');
		expect(width).toContain('style:print="charts drawings objects zero-values grid"');
		expect(width).toContain('<style:header style:display="false">');
		expect(width).toContain('<style:footer-left style:display="false"/>');
		expect(width).toContain('<style:header-style/>');
		expect(patchStylesXml(sheet, { ...base, fit: 'page' }, 'spreadsheet')).toContain('style:scale-to-pages="1"');
		// Text documents ignore spreadsheet-only settings.
		expect(patchStylesXml(sheet, { ...base, fit: 'page', gridlines: true }, 'text')).not.toMatch(/scale-to-pages|grid"/);
	});

	it('rewrites an ODF package with its mimetype first and uncompressed', () => {
		const odt = zipSync({
			mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
			'content.xml': strToU8('<office:document-content/>'),
			'styles.xml': strToU8(layout('fo:page-width="21cm" fo:page-height="29.7cm"'))
		});
		const out = patchOdf(odt, { ...base, orientation: 'landscape' }, 'text');
		expect(strFromU8(out.subarray(30, 38))).toBe('mimetype');
		expect(out[8]).toBe(0); // stored
		expect(strFromU8(unzipSync(out)['styles.xml']!)).toContain('style:print-orientation="landscape"');
		expect(() => patchOdf(zipSync({ 'a.txt': strToU8('x') }), base, 'text')).toThrow(/OpenDocument/);
	});

	it('tells whether a workbook sets its paper', () => {
		const xlsx = (sheet: string) => zipSync({ 'xl/worksheets/sheet1.xml': strToU8(sheet) });
		expect(xlsxHasPaperSize(xlsx('<worksheet><pageSetup paperSize="9" orientation="portrait"/></worksheet>'))).toBe(true);
		expect(xlsxHasPaperSize(xlsx('<worksheet><pageSetup orientation="portrait"/></worksheet>'))).toBe(false);
		expect(xlsxHasPaperSize(new Uint8Array([1, 2, 3]))).toBe(true);
	});
});

describe('Office engine pack', () => {
	const ctx = { assetUrl: (p: string) => `https://site.example${p}`, packsUrl: 'https://packs.example/packs/' };

	it('lists the pinned runtime chunks in order', () => {
		const { wasm, data } = officeChunks();
		expect(wasm.length).toBeGreaterThan(5);
		expect(data.length).toBeGreaterThan(3);
		expect(wasm.map((c) => c.path.split('.').pop())).toEqual(wasm.map((_, i) => String(i).padStart(2, '0')));
		const pinned = packs.find((p) => p.id === 'office')!.files;
		expect(pinned.every((f) => f.path.startsWith('/models/libreoffice/') && /^[0-9a-f]{64}$/.test(f.sha256) && f.bytes > 0)).toBe(true);
		const size = officeSize();
		expect(size.disk).toBe(pinned.reduce((n, f) => n + f.bytes, 0));
		expect(size.download).toBeLessThan(size.disk / 3);
		expect(size.download).toBeLessThan(55 * 1024 * 1024);
		// Served from the pack host when the build has one, else from the site.
		expect(chunkUrl(ctx, wasm[0]!)).toBe(`https://packs.example/packs/${wasm[0]!.path.slice('/models/'.length)}`);
		expect(chunkUrl({ ...ctx, packsUrl: undefined }, wasm[0]!)).toBe(`https://site.example${wasm[0]!.path}`);
	});

	/** Chunks of a made-up pack (not in packs.json, so they resolve on the site). */
	const url = (n: number) => `https://site.example/models/libreoffice/v1/soffice.wasm.0${n}`;

	async function fakePack(texts: string[]): Promise<PackChunk[]> {
		return Promise.all(
			texts.map(async (t, i) => ({ path: `/models/libreoffice/v1/soffice.wasm.0${i}`, bytes: t.length, sha256: await sha256Hex(enc(t)), transfer: Math.ceil(t.length / 2) }))
		);
	}

	function server(content: Record<string, string>, failures: Record<string, (number | 'network' | 'corrupt' | 'hangs')[]> = {}) {
		const calls: string[] = [];
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			// Every request keeps out of the HTTP cache and the service worker's: the store holds the checked copy.
			calls.push(`${url.split('/').pop()}${init?.cache === 'no-store' ? '' : ` (cache: ${init?.cache})`}`);
			if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
			const name = url.split('/').pop()!;
			const fail = failures[name]?.shift();
			if (fail === 'network') throw new TypeError('Failed to fetch');
			if (typeof fail === 'number') return new Response('nope', { status: fail });
			if (fail === 'hangs') return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
			const body = fail === 'corrupt' ? content[name]!.toUpperCase() : content[name]!;
			return new Response(enc(body));
		});
		return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
	}

	it('downloads, checks and stores each chunk, and resumes with what is missing', async () => {
		const files = await fakePack(['alpha', 'bravo', 'charlie']);
		const store = memoryStore();
		await store.put(url(0), enc('alpha'), files[0]!.sha256);
		const { fetch, calls } = server({ 'soffice.wasm.01': 'bravo', 'soffice.wasm.02': 'charlie' });
		const progress: number[] = [];
		await downloadChunks(ctx, store, { fetch, concurrency: 1, onProgress: (p) => progress.push(p.done / p.total) }, files);
		expect(calls).toEqual(['soffice.wasm.01', 'soffice.wasm.02']);
		expect(new TextDecoder().decode((await store.get(url(2)))!)).toBe('charlie');
		expect(progress[0]).toBeCloseTo(5 / 17);
		expect(progress.at(-1)).toBe(1);
		expect(progress.every((p, i) => i === 0 || p >= progress[i - 1]!)).toBe(true);
	});

	it('retries network errors, refetches a corrupt chunk once, and explains failures', async () => {
		const files = await fakePack(['alpha', 'bravo']);
		const sleep = vi.fn(async () => {});
		const flaky = server({ 'soffice.wasm.00': 'alpha', 'soffice.wasm.01': 'bravo' }, { 'soffice.wasm.00': ['network', 'network'], 'soffice.wasm.01': ['corrupt'] });
		await downloadChunks(ctx, memoryStore(), { fetch: flaky.fetch, sleep, concurrency: 1 }, files);
		expect(flaky.calls).toEqual(['soffice.wasm.00', 'soffice.wasm.00', 'soffice.wasm.00', 'soffice.wasm.01', 'soffice.wasm.01']);
		expect(sleep).toHaveBeenCalledTimes(2);

		const corrupt = server({ 'soffice.wasm.00': 'alpha' }, { 'soffice.wasm.00': ['corrupt', 'corrupt'] });
		await expect(downloadChunks(ctx, memoryStore(), { fetch: corrupt.fetch, sleep }, files.slice(0, 1))).rejects.toThrow(/integrity check/);
		const missing = server({}, { 'soffice.wasm.00': [404] });
		await expect(downloadChunks(ctx, memoryStore(), { fetch: missing.fetch, sleep }, files.slice(0, 1))).rejects.toThrow(/HTTP 404/);
		const offline = server({}, { 'soffice.wasm.00': ['network', 'network', 'network', 'network'] });
		await expect(downloadChunks(ctx, memoryStore(), { fetch: offline.fetch, sleep }, files.slice(0, 1))).rejects.toThrow(/keeps failing|offline/);
	});

	it('tries again when a connection hangs, as nobody has cancelled it', async () => {
		const files = await fakePack(['alpha']);
		const { fetch, calls } = server({ 'soffice.wasm.00': 'alpha' }, { 'soffice.wasm.00': ['hangs'] });
		vi.useFakeTimers();
		try {
			const done = downloadChunks(ctx, memoryStore(), { fetch, sleep: async () => {} }, files);
			await vi.advanceTimersByTimeAsync(20_000);
			await done;
		} finally {
			vi.useRealTimers();
		}
		expect(calls).toHaveLength(2);
	});

	it('stops on cancel, keeping finished chunks', async () => {
		const files = await fakePack(['alpha', 'bravo']);
		const store = memoryStore();
		const controller = new AbortController();
		const { fetch } = server({ 'soffice.wasm.00': 'alpha', 'soffice.wasm.01': 'bravo' });
		const stopping = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.endsWith('.01')) controller.abort();
			return fetch(url, init);
		}) as unknown as typeof globalThis.fetch;
		await expect(downloadChunks(ctx, store, { fetch: stopping, signal: controller.signal, concurrency: 1 }, files)).rejects.toMatchObject({ name: 'AbortError' });
		expect(await store.keys()).toEqual([url(0)]);
	});

	it('shares one download between callers', async () => {
		const files = await fakePack(['alpha', 'bravo']);
		const store = memoryStore();
		const { fetch, calls } = server({ 'soffice.wasm.00': 'alpha', 'soffice.wasm.01': 'bravo' });
		const first: number[] = [];
		const second: number[] = [];
		const a = downloadOffice(ctx, store, { fetch, onProgress: (p) => first.push(p.done) }, files);
		const b = downloadOffice(ctx, store, { fetch, onProgress: (p) => second.push(p.done) }, files);
		expect(officeDownloading()).toBe(true);
		await Promise.all([a, b]);
		expect(officeDownloading()).toBe(false);
		expect(calls.sort()).toEqual(['soffice.wasm.00', 'soffice.wasm.01']);
		expect(first.at(-1)).toBe(10);
		expect(second.at(-1)).toBe(10);
	});

	it('goes on with a shared download when only one of them stops', async () => {
		const files = await fakePack(['alpha', 'bravo']);
		const store = memoryStore();
		const { fetch, calls } = server({ 'soffice.wasm.00': 'alpha', 'soffice.wasm.01': 'bravo' });
		const [one, two] = [new AbortController(), new AbortController()];
		const a = downloadOffice(ctx, store, { fetch, signal: one.signal }, files);
		const b = downloadOffice(ctx, store, { fetch, signal: two.signal }, files);
		one.abort();
		await expect(a).rejects.toMatchObject({ name: 'AbortError' });
		await b;
		expect(await store.keys()).toHaveLength(2);

		const c = downloadOffice(ctx, memoryStore(), { fetch, signal: two.signal }, files);
		two.abort();
		await expect(c).rejects.toMatchObject({ name: 'AbortError' });
		expect(officeDownloading()).toBe(false);
		calls.length = 0;
		await downloadOffice(ctx, memoryStore(), { fetch }, files);
		expect(calls).toHaveLength(2);
	});

	it('checks chunks that others cached before trusting them', async () => {
		const entries = new Map<string, Response>();
		const cache = {
			match: async (key: string) => entries.get(key)?.clone(),
			put: async (key: string, res: Response) => void entries.set(key, new Response(await res.arrayBuffer(), { headers: res.headers })),
			delete: async (key: string) => entries.delete(key),
			keys: async () => [...entries.keys()].map((u) => new Request(u))
		};
		vi.stubGlobal('caches', { open: async () => cache });
		try {
			const [good, bad] = await fakePack(['alpha', 'bravo']);
			const store = (await cacheStore())!;
			// What the service worker keeps: the response as it came, without our mark.
			entries.set(url(0), new Response('alpha'));
			entries.set(url(1), new Response('BRAVO'));
			expect(await store.has(url(0), good!.sha256)).toBe(true);
			expect(entries.get(url(0))!.headers.get('X-Tiffin-SHA256')).toBe(good!.sha256);
			expect(await store.has(url(1), bad!.sha256)).toBe(false);
			expect(entries.has(url(1))).toBe(false);
			// A good copy is fetched again: no request goes out for the one that checked out.
			const { fetch, calls } = server({ 'soffice.wasm.01': 'bravo' });
			await downloadChunks(ctx, store, { fetch }, [good!, bad!]);
			expect(calls).toEqual(['soffice.wasm.01']);
			expect(await store.has(url(1), bad!.sha256)).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('removes the engine and older versions, keeping other packs', async () => {
		const files = await fakePack(['alpha']);
		const store = memoryStore();
		for (const key of [url(0), 'https://site.example/models/libreoffice/old/soffice.data.00', 'https://site.example/models/kokoro/model.onnx'])
			await store.put(key, enc('x'), '');
		await pruneOldChunks(store, new Set([url(0)]));
		expect((await store.keys()).sort()).toEqual(['https://site.example/models/kokoro/model.onnx', url(0)]);
		await removeChunks(ctx, store, files);
		expect(await store.keys()).toEqual(['https://site.example/models/kokoro/model.onnx']);
	});
});

describe('Office engine runner', () => {
	const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
	const pinned = packs.find((p) => p.id === 'office')!.files as PackChunk[];
	const pdf = (text: string) => enc(text).buffer as ArrayBuffer;
	/** Lets the runner's promises and the stand-in's replies settle (real setImmediate; only setTimeout is faked). */
	const until = async (done: () => boolean) => {
		for (let i = 0; i < 1000 && !done(); i++) await new Promise((r) => setImmediate(r));
		expect(done()).toBe(true);
	};

	/**
	 * Converts a Word file with convertWithEngine, the engine's chunks counting as stored, against stand-ins for
	 * engine.worker.ts: each is ready at once, then answers documents with `reply(engine number, id, post)`.
	 */
	async function convert(reply: (engine: number, id: number, post: (m: EngineReply) => void) => void) {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const engines: { terminated: boolean }[] = [];
		const asked: number[] = [];
		vi.stubGlobal(
			'Worker',
			class {
				onmessage: ((e: { data: EngineReply }) => void) | null = null;
				onerror = null;
				terminated = false;
				private readonly n = engines.push(this) - 1;
				postMessage(m: { type: string; id?: number }) {
					const post = (r: EngineReply) => void Promise.resolve().then(() => this.terminated || this.onmessage?.({ data: r }));
					if (m.type === 'init') return post({ type: 'ready', ms: 1 });
					asked.push(m.id!);
					reply(this.n, m.id!, post);
				}
				terminate() {
					this.terminated = true;
				}
			}
		);
		vi.stubGlobal('crossOriginIsolated', true);
		const logs: string[] = [];
		const context = ctx(logs);
		const stored = new Map(pinned.map((f) => [chunkUrl(context, f), f.sha256]));
		const cache = { match: async (url: string) => (stored.has(url) ? new Response('', { headers: { 'X-Tiffin-SHA256': stored.get(url)! } }) : undefined) };
		vi.stubGlobal('caches', { open: async () => cache });
		const { convertWithEngine } = await import('../src/office/convert.run');
		const run = convertWithEngine(file('a.docx', DOCX, 'Word'), { to: 'pdf' }, context);
		run.catch(() => {});
		return { engines, asked, logs, run };
	}

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('replaces an engine that ran short of threads, and converts the document on the new one', async () => {
		const { engines, asked, logs, run } = await convert((engine, id, post) => {
			if (engine === 0) post({ type: 'short', id }); // and waits for that thread forever
			else post({ type: 'done', id, bytes: pdf('%PDF from the new engine'), kind: 'text' });
		});
		await until(() => asked.length === 1);
		await vi.advanceTimersByTimeAsync(10_000);
		const out = await run;
		expect(new TextDecoder().decode(await bytes(out))).toBe('%PDF from the new engine');
		expect(engines.map((e) => e.terminated)).toEqual([true, false]);
		expect(logs.join('\n')).toContain('it starts again for this file');
	});

	it('keeps an engine whose thread turned up after all', async () => {
		const { engines, asked, run } = await convert((_, id, post) => {
			post({ type: 'short', id });
			setTimeout(() => post({ type: 'done', id, bytes: pdf('%PDF'), kind: 'text' }), 3_000);
		});
		await until(() => asked.length === 1);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(new TextDecoder().decode(await bytes(await run))).toBe('%PDF');
		await vi.advanceTimersByTimeAsync(10_000);
		expect(engines.map((e) => e.terminated)).toEqual([false]);
	});

	it('says a document took too long, rather than that it was cancelled', async () => {
		const { engines, asked, run } = await convert(() => {});
		await until(() => asked.length === 1);
		await vi.advanceTimersByTimeAsync(121_000);
		await expect(run).rejects.toThrow('This document took too long to convert.');
		expect(engines.map((e) => e.terminated)).toEqual([true]);
	});
});

describe('Office engine support', () => {
	const env = (o: Partial<OfficeEnvironment>): OfficeEnvironment => ({
		platform: 'desktop',
		crossOriginIsolated: true,
		sharedArrayBuffer: true,
		webAssembly: true,
		userAgent: 'Mozilla/5.0 (Macintosh)',
		...o
	});

	it('explains why the engine can’t run', () => {
		expect(officeSupport(env({}))).toEqual({ ok: true });
		expect(officeSupport(env({ crossOriginIsolated: false }))).toMatchObject({ ok: false, reason: 'isolation', message: /cross-origin isolated/ });
		expect(officeSupport(env({ sharedArrayBuffer: false }))).toMatchObject({ reason: 'threads' });
		expect(officeSupport(env({ webAssembly: false }))).toMatchObject({ reason: 'wasm' });
		expect(officeSupport(env({ platform: 'ios', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)' }))).toMatchObject({ reason: 'phone' });
		expect(officeSupport(env({ platform: 'ios', userAgent: 'Mozilla/5.0 (Macintosh)' }))).toEqual({ ok: true });
		expect(officeSupport(env({ platform: 'android', deviceMemory: 4 }))).toMatchObject({ reason: 'phone' });
		expect(officeSupport(env({ platform: 'android', deviceMemory: 8 }))).toEqual({ ok: true });
		expect(officeSupport(env({ deviceMemory: 2 }))).toMatchObject({ reason: 'memory', message: /2 GB/ });
	});
});

describe('fonts', () => {
	it('finds scripts and splits text into runs one font can draw', () => {
		expect(scriptsIn('Invoice ₹ 1,200 — कुल राशि, மொத்தம்')).toEqual(['latin', 'devanagari', 'tamil']);
		expect(scriptsIn('12,345.00 ₹')).toEqual([]);
		expect(splitByScript('Total: कुल राशि।')).toEqual([
			{ script: 'latin', text: 'Total: ' },
			{ script: 'devanagari', text: 'कुल' },
			{ script: 'latin', text: ' ' },
			{ script: 'devanagari', text: 'राशि।' }
		]);
		// Joiners stay inside the word they shape.
		expect(splitByScript('क्\u200dष')).toEqual([{ script: 'devanagari', text: 'क्\u200dष' }]);
	});

	it('names the bundled files and the stand-ins for Office fonts', () => {
		expect(fontPath('devanagari', 'bolditalic')).toBe('/vendor/fonts/NotoSansDevanagari-Bold.ttf');
		expect(fontPath('calibri', 'italic')).toBe('/vendor/fonts/Carlito-Italic.ttf');
		expect(allFontPaths()).toHaveLength(9 * 2 + 5 * 4);
		expect(latinFamilyFor('Calibri Light')).toBe('calibri');
		expect(latinFamilyFor('Times New Roman')).toBe('serif');
		expect(latinFamilyFor('Courier New')).toBe('mono');
		expect(latinFamilyFor('Cambria Math')).toBe('cambria');
		expect(latinFamilyFor('Arial')).toBe('sans');
		expect(latinFamilyFor('Liberation Sans')).toBe('sans');
	});
});

describe('lite engine helpers', () => {
	it('breaks pages between lines, never through one', () => {
		const line = (top: number): [number, number] => [top, top + 18];
		const lines = Array.from({ length: 12 }, (_, i) => line(100 + i * 20));
		// 100px of body per page: five lines fit (100–198), the sixth starts the next page.
		expect(pageStarts(lines, 100, 100)).toEqual([100, 200, 300]);
		// A picture taller than a page is cut at the page end.
		expect(pageStarts([[100, 400]], 100, 100)).toEqual([100, 200, 300]);
		expect(pageStarts([], 100, 100)).toEqual([100]);
	});

	it('numbers and bullets list items like Word', () => {
		expect([1, 2, 26, 27, 28, 53].map((n) => formatListNumber(n, 'lowerLetter'))).toEqual(['a', 'b', 'z', 'aa', 'bb', 'aaa']);
		expect(formatListNumber(14, 'upperRoman')).toBe('XIV');
		expect(formatListNumber(7, 'decimalZero')).toBe('07');
		expect(formatListNumber(3, undefined)).toBe('3');
		expect(bulletText('\uf0b7')).toBe('•');
		expect(bulletText('o')).toBe('◦');
		expect(bulletText('\uf0e0')).toBe('•');
		expect(bulletText('–')).toBe('–');
	});

	it('reads pictures from data URLs', async () => {
		const blob = dataUrlBlob('data:image/png;base64,iVBORw0K')!;
		expect(blob.type).toBe('image/png');
		expect([...new Uint8Array(await blob.arrayBuffer())].slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
		expect(await dataUrlBlob('data:text/plain,a%20b')!.text()).toBe('a b');
		expect(dataUrlBlob('blob:https://x/1')).toBeNull();
	});
});
