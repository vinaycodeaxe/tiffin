/** What the events say about sign-ins, accounts, programs and protection, noted while the files are read. */
import { Column } from '../pcap/bytes';
import { identity, known, knownSource, worded, type Known } from './known';
import { eventFields, fieldValues, type EventLog, type Opened } from './log';
import { partsText } from './binxml';

/** Something that somebody did to accounts, programs or the protection of the computer. */
export interface Act {
	row: number;
	part: NonNullable<Known['part']>;
	/** The account that did it. */
	by: string;
	/** What it was done to: an account, a service, a task, a log or a piece of malware. */
	what: string;
	/** The group an account was put into, or the program behind a service or task. */
	detail: string;
	/** The group's number. Its name depends on the language of Windows. */
	group?: string;
}

/** How a sign-in came in. Numbers are Windows' own logon types. */
export const VIA = { domain: 100, session: 101, check: 102 };
/** More than anybody reads. The events themselves are all there. */
const MOST_ACTS = 50_000;

/** The value of the first field that has one. `-` is how Windows writes that there's none. */
export type Look = (...names: string[]) => string;
export function looker(event: Opened): Look {
	const places = new Map<string, Parameters<typeof partsText> extends [unknown, infer P, infer V] ? { parts: P; values: V } : never>();
	for (const { name, parts, values } of fieldValues(event)) if (!places.has(name)) places.set(name, { parts, values });
	return (...names) => {
		for (const name of names) {
			const place = places.get(name);
			const text = place && partsText(event.chunk, place.parts, place.values).trim();
			if (text && text !== '-') return text;
		}
		return '';
	};
}

/** Addresses as people write them. */
export const plainAddress = (text: string): string => (text === 'LOCAL' ? '' : text.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, ''));
const codeOf = (text: string): number => (/^0x[0-9a-f]{1,8}$/i.test(text) ? parseInt(text, 16) : Number(text) >>> 0);
/** The parts of Windows that sign in as well. */
const MACHINE = /\$$|^(?:SYSTEM|LOCAL SERVICE|NETWORK SERVICE|ANONYMOUS LOGON|DWM-\d+|UMFD-\d+|IUSR|DefaultAppPool)$/i;

const ABOUT_TARGET = new Set([4624, 4625, 4634, 4647, 4648, 4768, 4769, 4770, 4771, 4776, 4777, 4720, 4722, 4723, 4724, 4725, 4726, 4738, 4740, 4767, 4781, 4741, 4742, 4743]);

export class LogFacts {
	// One row for each try to sign in.
	readonly row = new Column(Uint32Array);
	readonly user = new Column(Uint32Array);
	readonly from = new Column(Uint32Array);
	readonly via = new Column(Uint8Array);
	readonly worked = new Column(Uint8Array);
	readonly code = new Column(Float64Array);
	readonly acts: Act[] = [];
	/** Names for the numbers of accounts and groups, as far as some event has both. */
	readonly names = new Map<string, string>();

	constructor(private readonly log: EventLog) {}

	readonly watch = (event: Opened, row: number): void => {
		const { log } = this;
		const source = log.words.text(log.source.get(row));
		const kind = knownSource(source);
		if (!kind) return;
		const id = log.id.get(row);
		const look = looker(event);
		if (kind === 'security') {
			this.learn(look, 'Target');
			this.learn(look, 'Subject');
			const who = (ABOUT_TARGET.has(id) && look('TargetUserName')) || look('SubjectUserName', 'TargetUserName');
			if (who) log.user.set(row, log.words.number(who));
			this.security(id, row, look);
		} else if (kind === 'sessions') {
			const who = look('User') || look('Param1');
			const from = look('Address') || look('Param3');
			if (who) log.user.set(row, log.words.number(who));
			if ([21, 25, 1149].includes(id)) this.signIn(row, who.replace(/^.*\\/, ''), from, VIA.session, true, 0);
		} else {
			const who = look('User', 'SubjectUserName', 'Detection User', 'UserContext', 'UserName');
			if (who) log.user.set(row, log.words.number(who));
		}
		const about = known(source, id);
		if (about?.part && this.acts.length < MOST_ACTS) this.act(event, row, kind, id, about.part, look);
	};
	private learn(look: Look, whose: 'Target' | 'Subject'): void {
		const sid = look(`${whose}UserSid`, `${whose}Sid`);
		if (!sid.startsWith('S-1-5-21-') || this.names.has(sid)) return;
		const name = look(`${whose}UserName`);
		if (name) this.names.set(sid, name);
	}
	/** The name for the number of an account or group, if there is one. */
	nameOf(sid: string): string | undefined {
		return this.names.get(sid) ?? identity(sid);
	}

	private signIn(row: number, user: string, from: string, via: number, worked: boolean, code: number): void {
		if (worked && (!user || MACHINE.test(user))) return;
		const { words } = this.log;
		this.row.push(row);
		// Programs that guess also try it without a name.
		this.user.push(words.number(user || '–'));
		this.from.push(words.number(plainAddress(from)));
		this.via.push(via);
		this.worked.push(worked ? 1 : 0);
		this.code.push(code);
	}
	private security(id: number, row: number, look: Look): void {
		const user = look('TargetUserName');
		switch (id) {
			case 4624: {
				const type = Number(look('LogonType'));
				// Tasks and services sign in all the time, and that says nothing about people.
				if (type && type !== 4 && type !== 5) this.signIn(row, user, look('IpAddress', 'WorkstationName'), type, true, 0);
				break;
			}
			case 4625: {
				const code = codeOf(look('SubStatus'));
				this.signIn(row, user, look('IpAddress', 'WorkstationName'), Number(look('LogonType')), false, code || codeOf(look('Status')));
				break;
			}
			case 4771:
				this.signIn(row, user, look('IpAddress'), VIA.domain, false, codeOf(look('Status')));
				break;
			case 4768: {
				const status = look('Status');
				// Linux asks without the password first and is told to send it, which is no failure.
				if (status && codeOf(status) !== 0x19) this.signIn(row, user, look('IpAddress'), VIA.domain, !codeOf(status), codeOf(status));
				break;
			}
			case 4776: {
				const status = look('Status');
				if (status) this.signIn(row, user, look('Workstation'), VIA.check, !codeOf(status), codeOf(status));
				break;
			}
		}
	}
	private act(event: Opened, row: number, kind: string, id: number, part: Act['part'], look: Look): void {
		let what = look('TargetUserName', 'ServiceName', 'TaskName');
		let detail = look('ServiceFileName', 'ImagePath');
		let group: string | undefined;
		const by = look('SubjectUserName', 'UserContext', 'User', 'Detection User');
		if (kind === 'security' && [4728, 4729, 4732, 4733, 4756, 4757].includes(id)) {
			// The target is the group here. A name like CN=Anna Berg,OU=Office is longer than what people call her.
			const member = look('MemberName');
			const sid = look('MemberSid');
			detail = what;
			group = look('TargetSid');
			what = /^CN=((?:\\.|[^,])+)/i.exec(member)?.[1]?.replace(/\\(.)/g, '$1') || this.nameOf(sid) || member || sid;
		} else if (kind === 'security' && id === 4781) {
			what = look('OldTargetUserName');
			detail = look('NewTargetUserName');
		} else if (kind === 'security' && (id === 4698 || id === 4702)) {
			const content = look('TaskContent', 'TaskContentNew');
			const inside = (tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(content)?.[1] ?? '';
			detail = plainXml(`${inside('Command')} ${inside('Arguments')}`.trim());
		} else if (kind === 'log') {
			what = look('Channel') || this.log.words.text(this.log.channel.get(row));
		} else if (kind === 'defender') {
			what = look('Threat Name') || look('Feature Name');
			detail = look('Path', 'Process Name');
		} else if (kind === 'wmi' || kind === 'sysmon') {
			what = look('Name', 'CONSUMER', 'Consumer');
			detail = look('Destination', 'Query', 'PossibleCause');
		} else if (!what) {
			// 4719 and the like: what was changed, in Windows' own words.
			const fields = eventFields(event).filter(([name, value]) => value && value !== '-' && !/^Subject|^Keywords$/.test(name));
			what = fields
				.slice(0, 3)
				.map(([, value]) => worded(value))
				.join(' · ');
		}
		this.acts.push({ row, part, by, what, detail, group });
	}
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plainXml = (text: string): string => text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name: string) => ENTITIES[name]!);
