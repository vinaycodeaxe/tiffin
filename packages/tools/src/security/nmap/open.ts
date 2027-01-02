/** One scan, or two to compare, with the lists that a page shows of them. */
import type { Hooks } from '../serverlog/lines';
import { Listing, sourceOf } from '../listing';
import { compare, type Change, type Comparison, type MatchBy } from './compare';
import { findingsOf, type Finding } from './findings';
import { byAddress, isOpen, readScan, serviceName, software, type Host, type Port, type Scan } from './scan';

export interface HostRow {
	id: number;
	address: string;
	names: string[];
	mac: string;
	vendor: string;
	os: string;
	open: number;
	/** "22 ssh", the first ones. */
	services: string[];
}
export interface ServiceRow {
	service: string;
	software: string;
	ports: string[];
	hosts: number;
	/** The first hosts. */
	where: string[];
}
export interface ScanOverview {
	name: string;
	program: string;
	version: string;
	command: string;
	start: number;
	end: number;
	complete: boolean;
	up: number;
	down: number;
	total: number;
	open: number;
	findings: Finding[];
	/** There was more in it than was read, so nobody can say that it's harmless. */
	unseen: boolean;
	counts: { hosts: number; services: number };
}
export interface ScanLists {
	hosts: Listing<HostRow>;
	services: Listing<ServiceRow>;
}
export interface Changes extends Omit<Comparison, 'changes'> {
	counts: Partial<Record<Change['kind'], number>>;
	start: [older: number, newer: number];
}

const portText = (port: Port) => `${port.number}/${port.protocol}`;
const searched = (host: Host) =>
	[
		host.address,
		...host.names,
		host.mac,
		host.vendor,
		host.os[0]?.name ?? '',
		...host.ports.filter(isOpen).flatMap((port) => [`${portText(port)} ${serviceName(port)} ${software(port)}`, ...port.cpe, ...port.scripts.flatMap(({ id, output }) => [id, output])]),
		...host.scripts.flatMap(({ id, output }) => [id, output])
	].join('\n');

function servicesOf(scan: Scan): ServiceRow[] {
	const rows = new Map<string, ServiceRow>();
	for (const host of scan.hosts) {
		const seen = new Set<string>();
		for (const port of host.ports) {
			if (!isOpen(port)) continue;
			const [service, program] = [serviceName(port) || '–', software(port)];
			const key = `${service}\n${program}`;
			let row = rows.get(key);
			if (!row) rows.set(key, (row = { service, software: program, ports: [], hosts: 0, where: [] }));
			const number = portText(port);
			if (row.ports.length < 12 && !row.ports.includes(number)) row.ports.push(number);
			if (seen.has(key)) continue;
			seen.add(key);
			row.hosts++;
			if (row.where.length < 6) row.where.push(host.address || host.names[0] || host.mac);
		}
	}
	return [...rows.values()].sort((a, b) => b.hosts - a.hosts || (a.service < b.service ? -1 : 1));
}

export class Scans {
	/** The scan that the overview and the lists are about. */
	scan!: Scan;
	lists!: ScanLists;
	overview!: ScanOverview;
	/** An earlier one to compare it with. */
	other?: Scan;
	changes: Change[] = [];
	changeList?: Listing<Change>;
	private constructor(scan: Scan) {
		this.show(scan);
	}
	private show(scan: Scan): void {
		this.scan = scan;
		const up = scan.hosts.filter(({ state }) => state !== 'down');
		const services = servicesOf(scan);
		const hostRow = (host: Host): HostRow => {
			const open = host.ports.filter(isOpen);
			return { id: scan.hosts.indexOf(host), address: host.address, names: host.names, mac: host.mac, vendor: host.vendor, os: host.os[0]?.name ?? '', open: open.length, services: open.slice(0, 8).map((port) => `${port.number} ${serviceName(port)}`.trim()) };
		};
		const order = new Map([...up].sort((a, b) => byAddress(a.address, b.address)).map((host, i) => [host, i]));
		this.lists = {
			hosts: new Listing({ length: up.length, row: (i) => hostRow(up[i]!), text: (i) => searched(up[i]!), key: (i, sort) => (sort === 'open' ? up[i]!.ports.filter(isOpen).length : order.get(up[i]!)!) }, ['Address', 'Names', 'MAC', 'Vendor', 'System', 'Open ports', 'Services'], (row) => [row.address, row.names.join(' '), row.mac, row.vendor, row.os, row.open, row.services.join(', ')]),
			services: new Listing(sourceOf(services, (row) => `${row.service} ${row.software} ${row.ports.join(' ')} ${row.where.join(' ')}`, (row, sort) => (sort === 'name' ? `${row.service} ${row.software}`.toLowerCase() : row.hosts)), ['Service', 'Software', 'Ports', 'Hosts', 'Addresses'], (row) => [row.service, row.software, row.ports.join(' '), row.hosts, row.where.join(' ') + (row.hosts > row.where.length ? ' …' : '')])
		};
		const { name, program, version, command, start, end, complete, down, total } = scan;
		this.overview = { name, program, version, command, start, end, complete, up: Math.max(scan.up, up.length), down, total: Math.max(total, scan.hosts.length), open: scan.hosts.reduce((sum, host) => sum + host.ports.filter(isOpen).length, 0), findings: findingsOf(scan), unseen: scan.cut, counts: { hosts: up.length, services: services.length } };
	}
	static async open(blob: Blob, name: string, hooks?: Hooks): Promise<Scans> {
		return new Scans(await readScan(blob, name, hooks));
	}
	/** Whichever was opened first, the later scan is shown: it says how things are now. */
	async add(blob: Blob, name: string, by: MatchBy, hooks?: Hooks): Promise<Changes> {
		const [shown, added] = [this.scan, await readScan(blob, name, hooks)];
		const later = !!shown.start && added.start > shown.start;
		this.other = later ? shown : added;
		if (later) this.show(added);
		return this.match(by);
	}
	match(by: MatchBy): Changes {
		const [older, newer] = [this.other!, this.scan];
		const { changes, ...rest } = compare(older, newer, by);
		this.changes = changes;
		this.changeList = new Listing(sourceOf(changes, (row) => `${row.host} ${row.name} ${row.port} ${row.before} ${row.after}`, (row, sort) => (sort === 'host' ? changes.length - changes.findIndex((one) => one.host === row.host) : changes.length - changes.indexOf(row))), ['Change', 'Address', 'Name', 'Port', 'Before', 'After'], (row) => [CHANGES[row.kind], row.host, row.name, row.port, row.before, row.after]);
		const counts: Changes['counts'] = {};
		for (const { kind } of changes) counts[kind] = (counts[kind] ?? 0) + 1;
		return { ...rest, counts, start: [older.start, newer.start] };
	}
}
/** In tables that other programs read. */
export const CHANGES: Record<Change['kind'], string> = { 'host-new': 'new host', 'host-gone': 'host gone', 'port-new': 'port opened', 'port-gone': 'port closed', changed: 'service changed', device: 'other device' };
