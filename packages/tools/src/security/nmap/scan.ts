/** What's in the XML of a scan by Nmap, or by a program that writes the same, such as masscan. */
import { phrase, ToolError } from '@tiffin/core';
import { parseAddress } from '../pcap/addresses';
import { gunzipped } from '../../lib/gunzip';
import { isGzip, own, type Hooks } from '../serverlog/lines';
import { sane } from '../when';
import { readXml, type Attributes, type XmlSink } from './xml';

export interface Script {
	id: string;
	output: string;
}
export interface Port {
	protocol: string;
	number: number;
	state: string;
	service: string;
	/** "OpenSSH", "9.6p1", "Ubuntu Linux; protocol 2.0" */
	product: string;
	version: string;
	extra: string;
	/** It speaks TLS. */
	secure: boolean;
	/** Nmap only guessed the service from the number. */
	guess: boolean;
	cpe: string[];
	scripts: Script[];
}
export interface Host {
	address: string;
	mac: string;
	vendor: string;
	names: string[];
	state: string;
	os: { name: string; accuracy: number }[];
	ports: Port[];
	/** Ports that weren't listed one by one: 998 filtered. */
	rest: { state: string; count: number }[];
	scripts: Script[];
	/** Hops on the way to it. */
	distance: number;
	/** Seconds since it was started. */
	uptime: number;
}
export interface Scan {
	name: string;
	program: string;
	version: string;
	/** The command that was run. */
	command: string;
	/** Milliseconds since 1970, or 0. */
	start: number;
	end: number;
	/** It ran to its end. */
	complete: boolean;
	up: number;
	down: number;
	total: number;
	/** What was looked at: "tcp" and "1-1000,8080". */
	looked: { protocol: string; ports: string; type: string }[];
	hosts: Host[];
	/** What scripts said about the whole scan. */
	scripts: Script[];
	/** There was more in it than was kept. */
	cut: boolean;
}

/** Seconds since 1970 as milliseconds, or 0 when that's no time of a scan. */
const timeOf = (seconds: string | undefined): number => (sane(Number(seconds) * 1000) ? Number(seconds) * 1000 : 0);
/** More than this is no report that anybody reads, and it would have to fit in memory. */
const MOST = { hosts: 500_000, ports: 3_000_000, output: 200_000 };

class Collector implements XmlSink {
	readonly scan: Scan;
	found = false;
	private host: Host | undefined;
	private port: Port | undefined;
	private hint = false;
	private cpe = '';
	private inCpe = false;
	private ports = 0;
	/** What older versions say when they don't know a system exactly. */
	private kinds: Host['os'] = [];
	private readonly known = new Map<string, Host>();
	constructor(name: string) {
		this.scan = { name, program: '', version: '', command: '', start: 0, end: 0, complete: false, up: 0, down: 0, total: 0, looked: [], hosts: [], scripts: [], cut: false };
	}

	open(name: string, a: Attributes): void {
		const { scan, host, port } = this;
		switch (name) {
			case 'nmaprun': {
				this.found = true;
				scan.program ||= a.scanner || 'nmap';
				scan.version ||= a.version ?? '';
				scan.command ||= own(a.args ?? '');
				scan.start ||= timeOf(a.start);
				break;
			}
			case 'scaninfo':
				if (scan.looked.length < 50) scan.looked.push({ protocol: a.protocol ?? '', ports: own(a.services ?? ''), type: a.type ?? '' });
				break;
			case 'hosthint':
				this.hint = true;
				break;
			case 'host':
				this.hint = false;
				this.kinds = [];
				this.host = { address: '', mac: '', vendor: '', names: [], state: 'up', os: [], ports: [], rest: [], scripts: [], distance: 0, uptime: 0 };
				scan.end = Math.max(scan.end, timeOf(a.endtime));
				break;
			case 'status':
				if (host) host.state = a.state ?? '';
				break;
			case 'address':
				if (!host || this.hint) break;
				if (a.addrtype === 'mac') {
					host.mac = own(a.addr ?? '');
					host.vendor = own(a.vendor ?? '');
				} else if (!host.address || a.addrtype === 'ipv4') host.address = own(a.addr ?? '');
				break;
			case 'hostname':
				if (host && a.name && host.names.length < 20 && !host.names.includes(a.name)) host.names.push(own(a.name));
				break;
			case 'extraports':
				if (host) host.rest.push({ state: a.state ?? '', count: Number(a.count) || 0 });
				break;
			case 'port':
				if (host) this.port = { protocol: a.protocol ?? '', number: Number(a.portid) || 0, state: '', service: '', product: '', version: '', extra: '', secure: false, guess: false, cpe: [], scripts: [] };
				break;
			case 'state':
				if (port) port.state = a.state ?? '';
				break;
			case 'service':
				if (!port) break;
				port.service = own(a.name ?? '');
				port.product = own(a.product ?? '');
				port.version = own(a.version ?? '');
				port.extra = own(a.extrainfo ?? a.banner ?? '');
				port.secure = a.tunnel === 'ssl';
				port.guess = a.method === 'table';
				break;
			case 'cpe':
				this.inCpe = true;
				this.cpe = '';
				break;
			case 'script': {
				const said = a.output ?? '';
				if (said.length > MOST.output) scan.cut = true;
				const script = { id: own(a.id ?? ''), output: own(said.slice(0, MOST.output).trimEnd().replace(/^\n+/, '')) };
				if (script.output || script.id) (port ? port.scripts : host ? host.scripts : scan.scripts).push(script);
				break;
			}
			case 'osmatch':
				if (host && host.os.length < 5) host.os.push({ name: own(a.name ?? ''), accuracy: Number(a.accuracy) || 0 });
				break;
			case 'osclass':
				if (this.kinds.length < 5) this.kinds.push({ name: own([a.vendor === a.osfamily ? '' : a.vendor, a.osfamily, a.osgen].filter(Boolean).join(' ')), accuracy: Number(a.accuracy) || 0 });
				break;
			case 'distance':
				if (host) host.distance = Number(a.value) || 0;
				break;
			case 'uptime':
				if (host) host.uptime = Number(a.seconds) || 0;
				break;
			case 'finished':
				scan.end = timeOf(a.time) || scan.end;
				scan.complete = a.exit !== 'error';
				break;
			case 'hosts':
				scan.up = Number(a.up) || 0;
				scan.down = Number(a.down) || 0;
				scan.total = Number(a.total) || 0;
				break;
		}
	}
	text(text: string): void {
		if (this.inCpe) this.cpe += text;
	}
	close(name: string): void {
		const { host, port } = this;
		if (name === 'cpe') {
			this.inCpe = false;
			const cpe = this.cpe.trim();
			if (port && cpe.startsWith('cpe:') && port.cpe.length < 10) port.cpe.push(own(cpe));
		} else if (name === 'hosthint') this.hint = false;
		else if (name === 'port' && host && port) {
			if (this.ports++ < MOST.ports) host.ports.push(port);
			else this.scan.cut = true;
			this.port = undefined;
		} else if (name === 'host' && host) {
			this.host = undefined;
			if (!host.os.length) host.os = this.kinds.filter(({ name: kind }, i, all) => all.findIndex((one) => one.name === kind) === i);
			this.add(host);
		}
	}
	/** Masscan names a host again for each port, and a scan that went on writes some hosts twice. */
	private add(host: Host): void {
		const key = host.address || host.mac || host.names[0] || '';
		const before = this.known.get(key);
		if (!before) {
			if (this.scan.hosts.length >= MOST.hosts) return void (this.scan.cut = true);
			this.scan.hosts.push(host);
			this.known.set(key, host);
			return;
		}
		if (host.state === 'up') before.state = 'up';
		before.mac ||= host.mac;
		before.vendor ||= host.vendor;
		for (const name of host.names) if (!before.names.includes(name)) before.names.push(name);
		if (host.os.length) before.os = host.os;
		if (host.rest.length) before.rest = host.rest;
		before.scripts.push(...host.scripts);
		for (const port of host.ports) {
			const same = before.ports.findIndex((one) => one.number === port.number && one.protocol === port.protocol);
			if (same < 0) before.ports.push(port);
			// What's known about a service can come after the port itself.
			else before.ports[same] = { ...before.ports[same]!, ...Object.fromEntries(Object.entries(port).filter(([, value]) => (Array.isArray(value) ? value.length : value))) };
		}
	}
}

/** In the order of their numbers, as people expect it. */
export function byAddress(a: string, b: string): number {
	const [x, y] = [parseAddress(a), parseAddress(b)];
	if (typeof x === 'number' && typeof y === 'number') return x - y;
	if (typeof x !== typeof y) return typeof x === 'number' ? -1 : typeof y === 'number' ? 1 : x === undefined ? 1 : -1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** The first lines. What the file is stands there, behind comments at most. */
async function start(blob: Blob): Promise<string> {
	const most = 262_144;
	if (!(await isGzip(blob))) return blob.slice(0, most).text();
	const decoder = new TextDecoder();
	let text = '';
	for await (const block of gunzipped(blob)) if ((text += decoder.decode(block, { stream: true })).length > most) break;
	return text;
}

export async function readScan(blob: Blob, name: string, hooks: Hooks = {}): Promise<Scan> {
	const collector = new Collector(name);
	const head = await start(blob);
	const whole = head.includes('<nmaprun') && (await readXml(blob, collector, hooks));
	const { scan } = collector;
	if (!collector.found)
		throw /^# (?:Nmap|Masscan)|^Starting Nmap|^Nmap scan report/m.test(head)
			? new ToolError(phrase('“{name}” is a scan as text, and this page needs it as XML.', { name }), 'Run Nmap with -oX scan.xml, or with -oA to get all forms at once.')
			: new ToolError(phrase('“{name}” isn’t a scan by Nmap as XML.', { name }), 'Run Nmap with -oX scan.xml and choose that file.');
	if (!whole) scan.complete = false;
	scan.hosts.sort((a, b) => byAddress(a.address, b.address));
	for (const host of scan.hosts) host.ports.sort((a, b) => (a.protocol < b.protocol ? -1 : a.protocol > b.protocol ? 1 : a.number - b.number));
	scan.up ||= scan.hosts.filter(({ state }) => state === 'up').length;
	return scan;
}

export const isOpen = (port: Port): boolean => port.state === 'open' || port.state === 'open|filtered';
/** "ssl/http" in Nmap's words. */
export const serviceName = (port: Port): string => (port.secure && port.service && port.service !== 'https' ? `ssl/${port.service}` : port.service);
export const software = (port: Port): string => [port.product, port.version, port.extra && `(${port.extra})`].filter(Boolean).join(' ');
export const titleOf = (host: Host): string => host.names[0] || host.address || host.mac;
