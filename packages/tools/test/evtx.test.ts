import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Chunk, elements, toXml, type Part } from '../src/security/evtx/binxml';
import { anything, find, gistOf, idsOf, rowsOf, type Wanted } from '../src/security/evtx/find';
import { reason } from '../src/security/evtx/codes';
import { known, knownCount, worded } from '../src/security/evtx/known';
import { EventLog, eventFields, openEvent, UNREADABLE } from '../src/security/evtx/log';
import { openLogs, type Logs } from '../src/security/evtx/open';
import type { Finding } from '../src/security/evtx/overview';
import { named, saveEvents } from '../src/security/evtx/save';
import { sampleLogs, writeLog } from '../src/security/evtx/sample';

const real = (name: string) => ({ name, blob: new Blob([readFileSync(new URL(`./fixtures/event-logs/${name}`, import.meta.url))]) });
const open = (...files: { name: string; blob: Blob }[]) => openLogs(files, { most: 1e6 });
const sample = () => open(...sampleLogs());
const wanted = (part: Partial<Wanted>): Wanted => ({ ...anything, ...part });
const finding = ({ overview }: Logs, kind: Finding['kind']) => overview.findings.find((one) => one.kind === kind);
const count = async (logs: Logs, part: Partial<Wanted>) => (await find(logs.log, wanted(part))).length;

it('reads events that Windows wrote, with their values, names and times', async () => {
	const { log, overview } = await open(real('new-user-security.evtx'));
	expect(overview).toMatchObject({ events: 4, computers: ['IE8Win7'], files: [{ damaged: 0 }] });
	const event = (await log.read(1))!;
	expect(event).toMatchObject({ id: 4720, source: 'Microsoft-Windows-Security-Auditing', channel: 'Security', computer: 'IE8Win7', record: '112', exact: '2013-10-23T16:22:39.9735000Z', keywords: '0x8020000000000000', process: '508' });
	expect(Object.fromEntries(event.fields)).toMatchObject({ TargetUserName: 'IEUser', TargetSid: 'S-1-5-21-3463664321-2923530833-3546627382-1000', PrimaryGroupId: '513', NewUacValue: '0x15' });
	const xml = await log.xml(1);
	expect(xml).toContain('<Provider Name="Microsoft-Windows-Security-Auditing" Guid="{54849625-5478-4994-A5BA-3E3B0328C30D}"/>');
	expect(xml).toContain('\t\t<Data Name="TargetUserName">IEUser</Data>');
});

it('reads what has no template, lists in a value and forwarded events with their sentence', async () => {
	const exchange = (await open(real('MSExchange_Management_wec.evtx'))).log;
	expect(exchange.length).toBe(1);
	const event = (await exchange.read(0))!;
	expect(event.source).toBe('MSExchange CmdletLogs');
	// Windows gives each item of a list an element of its own.
	expect((await exchange.xml(0)).match(/<Data>/g)!.length).toBeGreaterThan(5);
	const forwarded = await open(real('forwarded-events.evtx'));
	expect(forwarded.overview.computers[0]).toMatch(/^slad1\./);
	expect((await forwarded.log.read(0))!.message).toMatch(/^An account failed to log on\.\r?\n/);
});

it('reads an event that was still being written, and says what it couldn’t read', async () => {
	const { log, overview } = await open(real('Microsoft-Windows-LanguagePackSetup.evtx'));
	expect([log.length, overview.files[0]!.damaged]).toEqual([17, 1]);
	expect(await log.read(16)).toMatchObject({ id: 4000, record: '17' });
});

it('the sample is a real event log: several chunks, templates and checksums', async () => {
	const logs = await sample();
	expect(logs.overview).toMatchObject({ events: 95, computers: ['FILES'], files: [{ name: 'Security.evtx', damaged: 0 }, { name: 'System.evtx', damaged: 0 }] });
	expect(logs.overview.levels).toEqual([0, 0, 1, 0, 5, 0, 55, 34]);
	expect(logs.overview.timeline.all.reduce((a, b) => a + b)).toBe(95);
	const many = await open({ name: 'many.evtx', blob: writeLog(Array.from({ length: 700 }, (_, i) => ({ time: Date.UTC(2026, 0, 1) + i * 1000, id: 1000 + (i % 3), source: ['Example', '00000000-0000-0000-0000-000000000000'] as [string, string], channel: 'Application', fields: [['n', { type: 1, bytes: [...`${i}`].flatMap((c) => [c.charCodeAt(0), 0]) }]] as [string, { type: number; bytes: number[] }][] }))) });
	expect(many.overview.files[0]).toMatchObject({ events: 700, damaged: 0 });
	expect(many.overview.files[0]!.size).toBeGreaterThan(4096 + 65_536);
	expect((await many.log.read(699))!.fields).toEqual([['n', '699']]);
});

it('tells what matters most first, and not what’s everyday life', async () => {
	const logs = await sample();
	expect(logs.overview.findings.map(({ kind }) => kind)).toEqual(['guessed', 'cleared', 'off', 'groups', 'accounts', 'services', 'tasks', 'spread', 'locked', 'failures']);
	// The administrator's own computer isn't blamed for what a stranger tried.
	expect(finding(logs, 'guessed')!.list).toMatchObject([{ user: 'backup', from: '192.168.10.66', failures: 53 }]);
	expect(finding(logs, 'cleared')!.list).toMatchObject([{ what: 'System', by: 'backup', id: 104 }]);
	expect(finding(logs, 'groups')!.list).toMatchObject([{ what: 'office-support', detail: 'Administrators' }]);
	expect(finding(logs, 'services')!.list).toMatchObject([{ what: 'Print Helper', detail: 'C:\\ProgramData\\PrintHelper\\helper.exe' }]);
	expect(finding(logs, 'tasks')!.list).toMatchObject([{ what: '\\Print Helper Update', detail: 'C:\\ProgramData\\PrintHelper\\helper.exe --update' }]);
	expect(finding(logs, 'spread')!.list).toEqual([{ from: '192.168.10.66', users: 7, failures: 53 }]);
	const { rows, total } = logs.lists.signIns.page({ search: '10.66', sort: 'failed', down: true, from: 0, count: 2 });
	expect([total, rows]).toMatchObject([7, [{ user: 'backup', failed: 31, worked: 1 }, { user: 'administrator', failed: 17, worked: 0 }]]);
	expect(await logs.lists.account.table({ search: 'office', sort: 'time', down: false }, true).text()).toContain('2026-11-16T12:13:20.000Z,4732,"An account was added to a group, which can give it more rights.",office-support,Administrators,backup,FILES\r\n');
});

type Events = Parameters<typeof writeLog>[0];
const text = (value: string) => ({ type: 1, bytes: [...value].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]) });
const number = (n: number) => ({ type: 8, bytes: [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] });
const source = ['Microsoft-Windows-Security-Auditing', '54849625-5478-4994-a5ba-3e3b0328c30d'] as [string, string];
/** Events of Windows' security log, ten seconds apart. Codes are numbers, and everything else is text. */
const secure = (...events: [id: number, fields: Record<string, string | number>][]) =>
	open({ name: 'Security.evtx', blob: writeLog(events.map(([id, fields], i) => ({ time: Date.UTC(2026, 0, 1) + i * 10_000, id, source, channel: 'Security', result: fields.Status || id === 4625 ? 2 : 1, fields: Object.entries(fields).map(([name, value]) => [name, typeof value === 'number' ? { ...number(value), type: 20 } : text(value)]) }))) });
const times = <T>(count: number, one: T): T[] => Array<T>(count).fill(one);

it('doesn’t count a sign-in twice when Windows wrote it down in two places', async () => {
	const events: Events = Array.from({ length: 12 }, (_, i) => [
		{ time: Date.UTC(2026, 0, 1) + i * 10_000, id: 4776, source, channel: 'Security', result: 2, fields: [['TargetUserName', text('Anna')], ['Workstation', text('PC7')], ['Status', { ...number(0xc000006a), type: 20 }]] as Events[number]['fields'] },
		{ time: Date.UTC(2026, 0, 1) + i * 10_000 + 3, id: 4625, source, channel: 'Security', result: 2, fields: [['TargetUserName', text('anna')], ['IpAddress', text('::ffff:10.0.0.9')], ['LogonType', number(3)], ['Status', { ...number(0xc000006d), type: 20 }], ['SubStatus', { ...number(0xc000006a), type: 20 }]] as Events[number]['fields'] }
	]).flat();
	const logs = await open({ name: 'Security.evtx', blob: writeLog(events) });
	expect(finding(logs, 'failures')).toMatchObject({ count: 12, list: [{ user: 'anna', from: '10.0.0.9', failed: 12, codes: [0xc000006a] }] });
});

it('notices new administrators in every language of Windows', async () => {
	const domain = 'S-1-5-21-1004336348-1177238915-682003330';
	const added = (id: number, name: string, number: string): [number, Record<string, string>] => [id, { MemberName: '-', MemberSid: `${domain}-1008`, TargetUserName: name, TargetSid: number, SubjectUserName: 'backup' }];
	const logs = await secure(added(4732, 'Usuarios', 'S-1-5-32-545'), added(4732, 'Administradores', 'S-1-5-32-544'), added(4732, 'Администраторы', 'S-1-5-32-544'), added(4728, 'Admins du domaine', `${domain}-512`), added(4728, 'Utilisateurs du domaine', `${domain}-513`), added(4732, 'Administrators', '-'), added(4732, 'Usuarios de escritorio remoto', 'S-1-5-32-555'));
	expect(finding(logs, 'groups')).toMatchObject({ count: 5 });
	expect((finding(logs, 'groups') as { list: { detail: string }[] }).list.map(({ detail }) => detail)).toEqual(['Usuarios de escritorio remoto', 'Administrators', 'Admins du domaine', 'Администраторы', 'Administradores']);
});

it('notices a guessed password on the server of a domain, and failures without a name', async () => {
	const ticket = { TargetUserName: 'anna', IpAddress: '::ffff:203.0.113.5' };
	const kerberos = await secure(...times<[number, Record<string, string | number>]>(12, [4771, { ...ticket, Status: 0x18 }]), [4768, { ...ticket, Status: 0 }]);
	expect(finding(kerberos, 'guessed')).toMatchObject({ list: [{ user: 'anna', from: '203.0.113.5', failures: 12 }] });
	const old = { TargetUserName: 'anna', Workstation: 'PC7' };
	const check = await secure(...times<[number, Record<string, string | number>]>(12, [4776, { ...old, Status: 0xc000006a }]), [4776, { ...old, Status: 0 }]);
	expect(finding(check, 'guessed')).toMatchObject({ list: [{ user: 'anna', from: 'PC7', failures: 12 }] });
	expect(check.lists.signIns.page({ search: '', sort: 'failed', down: true, from: 0, count: 5 }).rows).toMatchObject([{ failed: 12, worked: 1 }]);
	// Linux asks twice each time it signs in, and the first answer says that the password is missing.
	const linux = await secure(...times<[number, Record<string, string | number>][]>(12, [[4768, { ...ticket, Status: 0x19 }], [4768, { ...ticket, Status: 0 }]]).flat());
	expect(linux.overview.findings).toEqual([]);
	// The same sign-in in both forms counts once, also when it worked.
	const both = Date.UTC(2026, 0, 1);
	const twice = await open({ name: 'Security.evtx', blob: writeLog([4776, 4624].map((id) => ({ time: both, id, source, channel: 'Security', result: 1, fields: [['TargetUserName', text('anna')], ['Workstation', text('PC7')], ['IpAddress', text('10.0.0.9')], ['LogonType', number(3)], ['Status', { ...number(0), type: 20 }]] as Events[number]['fields'] }))) });
	expect(twice.lists.signIns.page({ search: '', sort: 'failed', down: true, from: 0, count: 5 }).rows).toMatchObject([{ from: '10.0.0.9', worked: 1 }]);
	const nameless = await secure(...times<[number, Record<string, string | number>]>(15, [4625, { TargetUserName: '-', IpAddress: '203.0.113.5', LogonType: '3', Status: 0xc000006d, SubStatus: 0xc0000064 }]));
	expect(finding(nameless, 'failures')).toMatchObject({ count: 15, list: [{ user: '–', from: '203.0.113.5', failed: 15 }] });
});

it('puts several logs on one timeline and leaves out what isn’t one', async () => {
	const logs = await open(...sampleLogs().reverse(), { name: 'notes.txt', blob: new Blob(['just some notes']) });
	expect(logs.left).toMatchObject([{ values: { name: 'notes.txt' } }]);
	const rows = await rowsOf(logs.log, logs.facts, await find(logs.log, wanted({ from: Date.UTC(2026, 10, 16, 12, 17), to: Date.UTC(2026, 10, 16, 12, 21), newest: false })));
	expect(rows.map(({ id, channel }) => [id, channel])).toEqual([[4698, 'Security'], [4719, 'Security'], [104, 'System'], [7036, 'System']]);
	expect(rows[1]!.gist).toBe('backup · Logon/Logoff · Logon · failure removed');
});

it('finds events by words, IDs, level, source, user and time', async () => {
	const logs = await sample();
	expect(await count(logs, {})).toBe(95);
	expect(await count(logs, { text: '192.168.10.66 BACKUP' })).toBe(32);
	expect(await count(logs, { text: '"print helper"' })).toBe(3);
	expect(await count(logs, { ids: '4720 – 4735, 104' })).toBe(3);
	expect(await count(logs, { level: 'failure' })).toBe(55);
	expect(await count(logs, { level: '2' })).toBe(1);
	expect(await count(logs, { source: 'Service Control Manager' })).toBe(5);
	expect(await count(logs, { user: 'ANNA', ids: '4624' })).toBe(6);
	expect(await count(logs, { text: 'nothing like this' })).toBe(0);
	const first = await find(logs.log, wanted({ newest: false }));
	expect(logs.log.time.get(first[0]!)).toBe(logs.overview.start);
	expect(idsOf('no numbers')).toBeUndefined();
});

it('saves a column for each value, real dates for Excel and everything as JSON', async () => {
	const logs = await sample();
	const rows = await find(logs.log, wanted({ ids: '4625', newest: false }));
	const csv = (await (await saveEvents(logs.log, logs.facts, rows, 'csv', true)).text()).split('\r\n');
	expect(csv[0]).toBe('Time (UTC),Level,Event ID,Source,Log,Computer,User,Record,What happened,TargetUserSid,TargetUserName,TargetDomainName,Status,SubStatus,LogonType,WorkstationName,IpAddress,IpPort');
	expect(csv[1]).toBe('2026-11-16 08:02:04.000,Audit failure,4625,Microsoft-Windows-Security-Auditing,Security,FILES,anna,1,A sign-in failed.,S-1-5-21-1004336348-1177238915-682003330-1001,anna,FILES,0xc000006d,0xc000006a,3,PC-ANNA,192.168.10.23,0');
	expect(csv).toHaveLength(57);
	const json = JSON.parse(await (await saveEvents(logs.log, logs.facts, await find(logs.log, anything), 'json', true)).text());
	expect(json).toHaveLength(95);
	expect(json.at(-1)).toMatchObject({ time: '2026-11-16 08:02:04.000', id: 4625, values: { TargetUserName: 'anna' } });
	const book = new Uint8Array(await (await saveEvents(logs.log, logs.facts, rows, 'xlsx', true)).arrayBuffer());
	const XLSX = await import('xlsx');
	const sheet = XLSX.read(book, { cellDates: true, UTC: true }).Sheets['Log entries']!;
	expect((sheet.A2 as { v: Date }).v.toISOString()).toBe('2026-11-16T08:02:04.000Z');
	expect(sheet.C2).toMatchObject({ t: 'n', v: 4625 });
	expect([...named([['', 'a'], ['', 'b'], ['x', '1'], ['x', '2']])]).toEqual([['Data 1', 'a'], ['Data 2', 'b'], ['x', '1, 2']]);
});

it('knows about a hundred events by source, sign-in codes and Windows’ numbered words', () => {
	expect(knownCount).toBeGreaterThan(150);
	expect(known('Microsoft-Windows-Eventlog', 1102)).toMatchObject({ means: expect.stringContaining('log was cleared'), part: 'protection' });
	// The same number means something else from another source.
	expect(known('Microsoft-Windows-Sysmon', 1)!.means).toBe('A program was started.');
	expect(known('Microsoft-Windows-Kernel-General', 1)!.means).toMatch(/^The clock was set/);
	expect(known('SomethingElse', 1)).toBeUndefined();
	expect([reason(0xc0000064), reason(0x18, true), reason(0x18)]).toEqual(['There’s no such account', 'Wrong password', undefined]);
	expect(worded('%%1842, %%99999')).toBe('yes, %%99999');
	expect(gistOf({ id: 1, message: 'It started.\nAt noon.', fields: [] }, false, () => undefined)).toBe('It started.');
});

it('explains files that aren’t event logs, and empty ones', async () => {
	await expect(open({ name: 'a.evt', blob: new Blob([new Uint8Array([0x30, 0, 0, 0]), 'LfLe', new Uint8Array(40)]) })).rejects.toThrow('Windows XP');
	await expect(open({ name: 'a.pdf', blob: new Blob(['%PDF-1.7']) })).rejects.toThrow('isn’t a Windows event log');
	await expect(open({ name: 'empty.evtx', blob: writeLog([]) })).rejects.toThrow('There are no events');
});

// ── Broken and hostile files ──────────────────────────────────────

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

it('goes on behind broken events, and without the start of a chunk or file', async () => {
	const bytes = await bytesOf(sampleLogs()[0]!.blob);
	const whole = (await open({ name: 'a.evtx', blob: new Blob([bytes]) })).log;
	// Overwrites the start of the tenth event.
	const hurt = bytes.slice().fill(0xff, whole.place.get(9), whole.place.get(9) + 8);
	const { overview, log } = await open({ name: 'a.evtx', blob: new Blob([hurt]) });
	expect([overview.events, overview.files[0]!.damaged]).toEqual([88, 1]);
	expect((await log.read(9))!.record).toBe((await whole.read(10))!.record);
	for (const at of [0, 4096]) {
		const { overview: o } = await open({ name: 'a.evtx', blob: new Blob([bytes.slice().fill(0, at, at + 8)]) });
		expect([at, o.events, o.files[0]!.damaged]).toEqual([at, 89, 1]);
	}
	// The values of an event are gone, but not when it happened.
	const values = bytes.slice().fill(0xff, whole.place.get(20) + 24, whole.place.get(20) + 60);
	const broken = await open({ name: 'a.evtx', blob: new Blob([values]) });
	expect(broken.overview.events).toBe(89);
	expect([broken.log.id.get(20), broken.log.time.get(20)]).toEqual([UNREADABLE, whole.time.get(20)]);
	expect((await rowsOf(broken.log, broken.facts, [20]))[0]).toMatchObject({ id: UNREADABLE, gist: '' });
});

it('isn’t fooled by events that unfold into gigabytes', async () => {
	const b = new Uint8Array(65_536);
	const view = new DataView(b.buffer);
	let p = 600;
	const put = (...bytes: number[]) => void (b.set(bytes, p), (p += bytes.length));
	const four = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
	// The name of every element, and a template with a hundred places for the same value.
	const name = 560;
	b.set([0, 0, 0, 0, 1, 0, 1, 0, 0x45, 0, 0, 0], name);
	const template = p;
	p += 24;
	put(0x0f, 1, 1, 0, 0x01, 0xff, 0xff, ...four(500), ...four(name), 0x02);
	for (let i = 0; i < 100; i++) put(0x0d, 0, 0, 0x21);
	put(0x04, 0);
	view.setUint32(template + 20, p - template - 24, true);
	// Each value holds the next one, forty times.
	const size = (deep: number): number => (deep ? 4 + 10 + 4 + 4 + size(deep - 1) + 1 : 0);
	const nest = (deep: number): void => {
		if (!deep) return;
		put(0x0f, 1, 1, 0, 0x0c, 1, 0, 0, 0, 0, ...four(template), ...four(1), size(deep - 1) & 255, size(deep - 1) >> 8, 0x21, 0);
		nest(deep - 1);
		put(0);
	};
	const start = p;
	nest(40);
	const chunk = new Chunk(b);
	const before = performance.now();
	const parts = chunk.fragment(start, p)!;
	expect(parts).toHaveLength(1);
	expect(toXml(chunk, parts).length).toBeLessThan(20_000_000);
	expect(performance.now() - before).toBeLessThan(5000);
	// A long text that's used many times.
	const long = new Chunk(b.slice().fill(0x41, 30_000, 60_000));
	const slots = Array.from({ length: 20_000 }, () => ({ kind: 'slot' as const, index: 0, optional: false }));
	expect(toXml(long, [{ kind: 'element', name: 'E', attributes: [], inside: slots }], [{ type: 1, at: 30_000, end: 60_000 }]).length).toBeLessThan(5_000_000);
	// Templates with templates in them, and no value at all: 40 million parts.
	const filled = (count: number, parts: Part[]): Part[] => times<Part>(count, { kind: 'filled', parts, values: [] });
	const deep = filled(200, filled(200, times<Part>(1000, { kind: 'text', text: ' ' })));
	const again = performance.now();
	const [written, read] = [new Chunk(b), new Chunk(b)];
	toXml(written, deep);
	for (const _ of elements(read, deep)) expect.unreachable();
	expect([written.cut, read.cut]).toEqual([true, true]);
	expect(performance.now() - again).toBeLessThan(1000);
});

it('says when something couldn’t be read, and isn’t confused by names that JavaScript has for itself', async () => {
	expect((await sample()).overview.unseen).toBe(false);
	expect((await open(real('Microsoft-Windows-LanguagePackSetup.evtx'))).overview.unseen).toBe(true);
	// &constructor; in an element of the same name.
	const b = new Uint8Array(65_536);
	b.set([0, 0, 0, 0, 1, 0, 11, 0, ...text('constructor').bytes, 0, 0], 600);
	b.set([0x0f, 1, 1, 0, 0x01, 0xff, 0xff, 50, 0, 0, 0, 88, 2, 0, 0, 0x02, 0x09, 88, 2, 0, 0, 0x04, 0], 700);
	const chunk = new Chunk(b);
	expect(toXml(chunk, chunk.fragment(700, 723)!)).toBe('<constructor></constructor>\n');
	const logs = await secure([4732, { MemberName: '-', MemberSid: 'constructor', TargetUserName: 'x', TargetSid: 'toString' }]);
	expect(structuredClone(logs.lists.account.page({ search: '', sort: 'time', down: false, from: 0, count: 5 }).rows)).toMatchObject([{ what: 'constructor' }]);
});

it('survives random damage', async () => {
	const files = [await bytesOf(real('new-user-security.evtx').blob), await bytesOf(sampleLogs()[1]!.blob), await bytesOf(real('MSExchange_Management_wec.evtx').blob)];
	let seed = 42;
	const random = (n: number) => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) % n;
	for (let round = 0; round < 90; round++) {
		const b = files[round % 3]!.slice();
		for (let i = 0; i < 20; i++) b[4096 + 512 + random(6000)] = random(256);
		const log = new EventLog();
		await log.add(new Blob([b]), 'a.evtx', (event) => void eventFields(event));
		for (let i = 0; i < log.length; i++) expect(typeof (await log.xml(i))).toBe('string');
	}
	expect(openEvent(new Chunk(new Uint8Array(65_536)), 512)).toBeUndefined();
});
