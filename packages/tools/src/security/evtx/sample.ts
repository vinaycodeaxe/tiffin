/**
 * Two event logs of a server that doesn't exist, made when somebody asks for them: a stranger guesses a password, makes
 * an account and clears a log. They're real .evtx files, as Windows writes them.
 */
const HEADER = 4096;
const CHUNK = 65_536;
const SERVER = 'FILES';
const NUMBER = 'S-1-5-21-1004336348-1177238915-682003330';

const wide = (text: string): number[] => [...text].flatMap((c) => Array.from({ length: c.length }, (_, i) => c.charCodeAt(i))).flatMap((n) => [n & 255, n >> 8]);
const two = (n: number) => [n & 255, (n >> 8) & 255];
const four = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const eight = (n: bigint) => [...four(Number(n & 0xffffffffn)), ...four(Number((n >> 32n) & 0xffffffffn))];
const guid = (text: string) => {
	const b = text.match(/[0-9a-f]{2}/gi)!.map((pair) => parseInt(pair, 16));
	return [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15].map((i) => b[i]!);
};
const sid = (text: string) => {
	const [, , who, ...rest] = text.split('-').map(Number);
	return [1, rest.length, 0, 0, 0, 0, 0, who!, ...rest.flatMap((n) => four(n))];
};
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n;
});
function crc(...parts: Uint8Array[]): number {
	let c = 0xffffffff;
	for (const part of parts) for (const b of part) c = TABLE[(c ^ b) & 255]! ^ (c >>> 8);
	return ~c >>> 0;
}

/** Kinds of values: a text, a byte, a number of two, four or eight bytes, a time, an account's number. */
const KIND = { text: 1, byte: 4, short: 6, int: 8, long: 10, time: 17, sid: 19, hex4: 20, hex8: 21 };
type Value = { type: number; bytes: number[] };
const text = (value: string): Value => ({ type: KIND.text, bytes: wide(value) });
const make = {
	byte: (n: number): Value => ({ type: KIND.byte, bytes: [n] }),
	short: (n: number): Value => ({ type: KIND.short, bytes: two(n) }),
	int: (n: number): Value => ({ type: KIND.int, bytes: four(n) }),
	long: (n: number): Value => ({ type: KIND.long, bytes: eight(BigInt(n)) }),
	code: (n: number): Value => ({ type: KIND.hex4, bytes: four(n) }),
	flags: (n: bigint): Value => ({ type: KIND.hex8, bytes: eight(n) }),
	sid: (value: string): Value => ({ type: KIND.sid, bytes: sid(value) }),
	time: (ms: number): Value => ({ type: KIND.time, bytes: eight(BigInt(Math.round(ms * 10_000)) + 116_444_736_000_000_000n) })
};
interface SampleEvent {
	time: number;
	id: number;
	source: [name: string, guid: string];
	channel: string;
	level?: number;
	/** 1: allowed, 2: refused. */
	result?: number;
	fields: [name: string, value: Value][];
	/** The element around the fields, for events that don't use <EventData>. */
	around?: string;
}

/** One chunk with its tables of names and templates. */
class Chunk {
	readonly b = new Uint8Array(CHUNK);
	private readonly view = new DataView(this.b.buffer);
	private at = 512;
	private last = 0;
	private readonly names = new Map<string, number>();
	private readonly templates = new Map<string, number>();
	private put(bytes: ArrayLike<number>): void {
		this.b.set(bytes, this.at);
		this.at += bytes.length;
	}
	/** A name's place. The first time, the name comes right behind it. */
	private name(name: string): void {
		const known = this.names.get(name);
		if (known) return this.put(four(known));
		const at = this.at + 4;
		let hash = 0;
		for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 65_599) + name.charCodeAt(i)) >>> 0;
		const slot = 128 + 4 * ((hash & 0xffff) % 64);
		this.put([...four(at), ...four(this.view.getUint32(slot, true)), ...two(hash & 0xffff), ...two(name.length), ...wide(name), 0, 0]);
		this.view.setUint32(slot, at, true);
		this.names.set(name, at);
	}
	/** Fills in a length once it's known. */
	private sized(write: () => void): void {
		const at = this.at;
		this.at += 4;
		write();
		this.view.setUint32(at, this.at - at - 4, true);
	}
	private element(name: string, attributes: [string, string | number, number?][], inside?: () => void): void {
		this.put([attributes.length ? 0x41 : 0x01, 0xff, 0xff]);
		this.sized(() => {
			this.name(name);
			if (attributes.length)
				this.sized(() => {
					attributes.forEach(([key, value, type], i) => {
						this.put([i < attributes.length - 1 ? 0x46 : 0x06]);
						this.name(key);
						if (typeof value === 'number') this.slot(value, type!);
						else this.put([0x05, 0x01, ...two(value.length), ...wide(value)]);
					});
				});
			if (!inside) return this.put([0x03]);
			this.put([0x02]);
			inside();
			this.put([0x04]);
		});
	}
	private slot(index: number, type: number): void {
		this.put([0x0e, ...two(index), type]);
	}
	/** What's the same in all events with this ID. */
	private template(event: SampleEvent, values: Value[]): void {
		const { source, fields, around } = event;
		const start = this.at;
		const number = [...four(event.id * 65_537), ...guid(source[1]).slice(4)];
		const slot = 384 + 4 * ((event.id * 65_537) % 32);
		this.put([...four(this.view.getUint32(slot, true)), ...number]);
		this.view.setUint32(slot, start, true);
		this.sized(() => {
			this.put([0x0f, 1, 1, 0]);
			const one = (name: string, index: number) => this.element(name, [], () => this.slot(index, values[index]!.type));
			this.element('Event', [['xmlns', 'http://schemas.microsoft.com/win/2004/08/events/event']], () => {
				this.element('System', [], () => {
					this.element('Provider', [
						['Name', source[0]],
						['Guid', `{${source[1]}}`]
					]);
					['EventID', 'Version', 'Level', 'Task', 'Opcode', 'Keywords'].forEach(one);
					this.element('TimeCreated', [['SystemTime', 6, KIND.time]]);
					one('EventRecordID', 7);
					this.element('Execution', [
						['ProcessID', 8, KIND.int],
						['ThreadID', 9, KIND.int]
					]);
					this.element('Channel', [], () => this.put([0x05, 0x01, ...two(event.channel.length), ...wide(event.channel)]));
					one('Computer', 10);
					this.element('Security', []);
				});
				this.element(around ? 'UserData' : 'EventData', [], () => {
					const all = () => fields.forEach(([name], i) => (around ? one(name, 11 + i) : this.element('Data', [['Name', name]], () => this.slot(11 + i, values[11 + i]!.type))));
					if (around) this.element(around, [], all);
					else all();
				});
			});
			this.put([0x00]);
		});
	}
	/** Returns false when the chunk is full. */
	add(event: SampleEvent, record: number, first: number): boolean {
		// More than any of these events takes, with its template.
		if (this.at > CHUNK - 6000) return false;
		const start = this.at;
		const keywords = (event.result === 2 ? 0x10n : event.result === 1 ? 0x20n : 0x80n << 8n) << 48n;
		const values = [make.short(event.id), make.byte(0), make.byte(event.level ?? (event.result ? 0 : 4)), make.short(0), make.byte(0), make.flags(event.result ? (0x80n << 56n) | keywords : 0x80n << 56n), make.time(event.time), make.long(record), make.int(672), make.int(4120), text(SERVER), ...event.fields.map(([, value]) => value)];
		this.put([0x2a, 0x2a, 0, 0, 0, 0, 0, 0, ...eight(BigInt(record)), ...make.time(event.time).bytes, 0x0f, 1, 1, 0, 0x0c, 1, ...four(event.id * 65_537)]);
		const key = `${event.source[0]} ${event.id}`;
		const known = this.templates.get(key);
		this.put(four(known ?? this.at + 4));
		if (!known) {
			this.templates.set(key, this.at);
			this.template(event, values);
		}
		this.put([...four(values.length), ...values.flatMap(({ type, bytes }) => [...two(bytes.length), type, 0]), ...values.flatMap(({ bytes }) => bytes), 0]);
		// Windows keeps events at every eighth byte.
		const size = Math.ceil((this.at - start + 4) / 8) * 8;
		this.view.setUint32(start + 4, size, true);
		this.view.setUint32(start + size - 4, size, true);
		this.at = start + size;
		this.last = start;
		this.b.set(Uint8Array.from('ElfChnk\0', (c) => c.charCodeAt(0)));
		for (const [i, n] of [first, record, first, record].entries()) this.view.setBigUint64(8 + 8 * i, BigInt(n), true);
		return true;
	}
	end(): Uint8Array {
		const { b, view } = this;
		view.setUint32(40, 128, true);
		view.setUint32(44, this.last, true);
		view.setUint32(48, this.at, true);
		view.setUint32(52, crc(b.subarray(512, this.at)), true);
		view.setUint32(124, crc(b.subarray(0, 120), b.subarray(128, 512)), true);
		return b;
	}
}

export function writeLog(events: SampleEvent[]): Blob {
	const chunks: Chunk[] = [];
	let first = 1;
	events.forEach((event, i) => {
		if (!chunks.length || !chunks.at(-1)!.add(event, i + 1, first)) {
			chunks.push(new Chunk());
			first = i + 1;
			chunks.at(-1)!.add(event, i + 1, first);
		}
	});
	const head = new Uint8Array(HEADER);
	const view = new DataView(head.buffer);
	head.set(Uint8Array.from('ElfFile\0', (c) => c.charCodeAt(0)));
	view.setBigUint64(16, BigInt(chunks.length - 1), true);
	view.setBigUint64(24, BigInt(events.length + 1), true);
	view.setUint32(32, 128, true);
	view.setUint16(36, 1, true);
	view.setUint16(38, 3, true);
	view.setUint16(40, HEADER, true);
	view.setUint16(42, chunks.length, true);
	view.setUint32(124, crc(head.subarray(0, 120)), true);
	return new Blob([head, ...chunks.map((chunk) => chunk.end() as Uint8Array<ArrayBuffer>)], { type: 'application/x-ms-evtx' });
}

// ── The story ─────────────────────────────────────────────────────

const AUDIT: SampleEvent['source'] = ['Microsoft-Windows-Security-Auditing', '54849625-5478-4994-a5ba-3e3b0328c30d'];
const EVENTLOG: SampleEvent['source'] = ['Microsoft-Windows-Eventlog', 'fc65ddd8-d6ef-4962-83d5-6e5cfe9ce148'];
const SERVICES: SampleEvent['source'] = ['Service Control Manager', '555908d1-a6d7-4695-8e1e-26931d2012f4'];
const DAY = Date.UTC(2026, 10, 16);
const at = (clock: string): number => {
	const [h, m, s] = clock.split(':').map(Number);
	return DAY + ((h! * 60 + m!) * 60 + (s ?? 0)) * 1000;
};
const STRANGER = '192.168.10.66';
const USERS: Record<string, number> = { administrator: 500, anna: 1001, ben: 1002, backup: 1003, 'office-support': 1008 };
const security = (time: number, id: number, result: number, fields: SampleEvent['fields']): SampleEvent => ({ time, id, source: AUDIT, channel: 'Security', result, fields });
const who = (side: string, user: string): SampleEvent['fields'] => [
	[`${side}UserSid`, make.sid(USERS[user] ? `${NUMBER}-${USERS[user]}` : 'S-1-0-0')],
	[`${side}UserName`, text(user)],
	[`${side}DomainName`, text(SERVER)]
];
const signIn = (time: number, user: string, from: string, type: number, code = 0): SampleEvent =>
	security(time, code ? 4625 : 4624, code ? 2 : 1, [...who('Target', user), ...(code ? ([['Status', make.code(0xc000006d)], ['SubStatus', make.code(code)]] as SampleEvent['fields']) : []), ['LogonType', make.int(type)], ['WorkstationName', text(from === STRANGER ? 'DESKTOP-7Q2' : `PC-${user.toUpperCase()}`)], ['IpAddress', text(from)], ['IpPort', text('0')]]);
const WRONG = 0xc000006a;
const NOBODY = 0xc0000064;

export function sampleLogs(): { name: string; blob: Blob }[] {
	const events: SampleEvent[] = [];
	const day: [user: string, from: string, times: string[]][] = [
		['anna', '192.168.10.23', ['08:02:11', '09:14:40', '10:31:05', '11:02:19', '13:05:52', '15:48:03']],
		['ben', '192.168.10.31', ['08:20:45', '09:55:12', '11:47:36', '14:10:08', '16:22:51']],
		['administrator', '192.168.10.10', ['08:40:00', '14:31:20']]
	];
	for (const [user, from, times] of day) for (const time of times) events.push(signIn(at(time), user, from, user === 'administrator' ? 2 : 3), security(at(time) + 60_000 * 9, 4634, 1, [...who('Target', user), ['TargetLogonId', make.flags(0x3a51fn)], ['LogonType', make.int(3)]]));
	events.push(signIn(at('08:02:04'), 'anna', '192.168.10.23', 3, WRONG), signIn(at('13:05:41'), 'anna', '192.168.10.23', 3, WRONG));
	// A stranger tries names first and then passwords.
	const names = ['admin', 'administrator', 'guest', 'scan', 'test', 'anna', 'backup'];
	names.forEach((name, i) => events.push(signIn(at('12:03:10') + i * 4000, name, STRANGER, 3, USERS[name] ? WRONG : NOBODY)));
	for (let i = 0; i < 46; i++) events.push(signIn(at('12:05:00') + i * 6500, i % 3 ? 'backup' : 'administrator', STRANGER, 10, WRONG));
	events.push(security(at('12:09:51'), 4740, 1, [['TargetUserName', text('administrator')], ['TargetDomainName', text('DESKTOP-7Q2')], ...who('Subject', `${SERVER}$`)]));
	const by = who('Subject', 'backup');
	events.push(
		signIn(at('12:10:31'), 'backup', STRANGER, 10),
		security(at('12:10:31') + 20, 4672, 1, [...by, ['PrivilegeList', text('SeSecurityPrivilege\n\t\t\tSeBackupPrivilege\n\t\t\tSeDebugPrivilege')]]),
		security(at('12:13:02'), 4720, 1, [['TargetUserName', text('office-support')], ['TargetDomainName', text(SERVER)], ['TargetSid', make.sid(`${NUMBER}-1008`)], ...by]),
		security(at('12:13:20'), 4732, 1, [['MemberName', text('-')], ['MemberSid', make.sid(`${NUMBER}-1008`)], ['TargetUserName', text('Administrators')], ['TargetDomainName', text('Builtin')], ['TargetSid', make.sid('S-1-5-32-544')], ...by]),
		security(at('12:16:44'), 4697, 1, [...by, ['ServiceName', text('Print Helper')], ['ServiceFileName', text('C:\\ProgramData\\PrintHelper\\helper.exe')], ['ServiceStartType', make.int(2)], ['ServiceAccount', text('LocalSystem')]]),
		security(at('12:17:30'), 4698, 1, [...by, ['TaskName', text('\\Print Helper Update')], ['TaskContent', text('<Task><Actions><Exec><Command>C:\\ProgramData\\PrintHelper\\helper.exe</Command><Arguments>--update</Arguments></Exec></Actions></Task>')]]),
		security(at('12:19:10'), 4719, 1, [...by, ['CategoryId', text('%%8273')], ['SubcategoryId', text('%%12544')], ['AuditPolicyChanges', text('%%8450')]])
	);
	events.sort((a, b) => a.time - b.time);
	const state = (time: string, name: string, now: string): SampleEvent => ({ time: at(time), id: 7036, source: SERVICES, channel: 'System', fields: [['param1', text(name)], ['param2', text(now)]] });
	const system: SampleEvent[] = [
		{ time: at('12:20:02'), id: 104, source: EVENTLOG, channel: 'System', around: 'LogFileCleared', fields: [['SubjectUserName', text('backup')], ['SubjectDomainName', text(SERVER)], ['Channel', text('System')], ['BackupPath', text('')]] },
		state('12:20:40', 'Print Helper', 'running'),
		state('12:41:15', 'Windows Update', 'running'),
		state('12:52:30', 'Windows Update', 'stopped'),
		{ time: at('15:03:27'), id: 7031, level: 2, source: SERVICES, channel: 'System', fields: [['param1', text('Print Spooler')], ['param2', text('1')], ['param3', text('60000')]] },
		state('15:04:28', 'Print Spooler', 'running')
	];
	return [
		{ name: 'Security.evtx', blob: writeLog(events) },
		{ name: 'System.evtx', blob: writeLog(system) }
	];
}
