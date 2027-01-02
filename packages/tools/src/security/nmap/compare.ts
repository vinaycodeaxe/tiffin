/** What has changed in a network between two scans. */
import { byAddress, isOpen, serviceName, software, type Host, type Port, type Scan } from './scan';

export type MatchBy = 'address' | 'mac' | 'name';
export type ChangeKind = 'host-new' | 'host-gone' | 'port-new' | 'port-gone' | 'changed' | 'device';
export interface Change {
	kind: ChangeKind;
	host: string;
	name: string;
	port: string;
	before: string;
	after: string;
}
export interface Comparison {
	older: string;
	newer: string;
	changes: Change[];
	/** Hosts that are in both. */
	same: number;
	/** Ports that only one of both scans looked at, so nothing can be said about them. */
	unsure: number;
	/** The commands asked for different targets or ports. */
	other: boolean;
}

/** "1-1000,8080" as a question for a port. Undefined when the scan doesn't say what it looked at. */
function lookedAt(scan: Scan, protocol: string): ((port: number) => boolean) | undefined {
	const lists = scan.looked.filter((one) => one.protocol === protocol && one.ports);
	if (!lists.length) return scan.looked.some((one) => one.ports) ? () => false : undefined;
	const ranges = lists.flatMap(({ ports }) => ports.split(',').map((part) => part.split('-').map(Number))).map(([from = NaN, to = from]) => [from, to] as const);
	return (port) => ranges.some(([from, to]) => port >= from && port <= to);
}
const keyOf = (host: Host, by: MatchBy): string => (by === 'mac' ? host.mac : by === 'name' ? (host.names[0] ?? '').toLowerCase() : host.address) || host.address || host.mac;
const portKey = (port: Port) => `${port.number}/${port.protocol}`;
/** What a service said about itself. Names that were only guessed from the number say nothing. */
const said = (port: Port) => [port.guess ? '' : serviceName(port), software(port)].filter(Boolean).join(' · ');
const listed = (host: Host) => host.ports.filter(isOpen).map(portKey).join(', ');
const targets = (command: string) => command.replace(/(?:^|\s)-o[A-Z]\s+\S+/g, ' ').replace(/\s+/g, ' ').trim();

/** `a` is the older one. */
export function compare(a: Scan, b: Scan, by: MatchBy = 'address'): Comparison {
	const changes: Change[] = [];
	const up = (scan: Scan) => new Map(scan.hosts.filter(({ state }) => state !== 'down').map((host) => [keyOf(host, by), host]));
	const [before, after] = [up(a), up(b)];
	const looked = { a: new Map<string, ReturnType<typeof lookedAt>>(), b: new Map<string, ReturnType<typeof lookedAt>>() };
	const was = (which: 'a' | 'b', port: Port) => {
		const known = looked[which];
		if (!known.has(port.protocol)) known.set(port.protocol, lookedAt(which === 'a' ? a : b, port.protocol));
		return known.get(port.protocol)?.(port.number) ?? true;
	};
	let same = 0;
	let unsure = 0;
	const put = (kind: ChangeKind, host: Host, port = '', from = '', to = '') => changes.push({ kind, host: host.address || host.mac, name: host.names[0] ?? '', port, before: from, after: to });
	for (const [key, old] of before) {
		const now = after.get(key);
		if (!now) {
			put('host-gone', old, '', listed(old));
			continue;
		}
		same++;
		if (by !== 'mac' && old.mac && now.mac && old.mac.toLowerCase() !== now.mac.toLowerCase()) put('device', now, '', [old.mac, old.vendor].filter(Boolean).join(' '), [now.mac, now.vendor].filter(Boolean).join(' '));
		const ports = new Map(old.ports.map((port) => [portKey(port), port]));
		const now_ = new Map(now.ports.map((port) => [portKey(port), port]));
		for (const [number, port] of ports) {
			if (!isOpen(port)) continue;
			const next = now_.get(number);
			if (next && isOpen(next)) {
				const [x, y] = [said(port), said(next)];
				// A quick scan that didn't ask has nothing to compare.
				if (x && y && x !== y) put('changed', now, number, x, y);
			} else if (!next && !was('b', port)) unsure++;
			else put('port-gone', now, number, said(port) || serviceName(port), next?.state ?? '');
		}
		for (const [number, port] of now_) {
			if (!isOpen(port)) continue;
			const last = ports.get(number);
			if (last && isOpen(last)) continue;
			if (!last && !was('a', port)) unsure++;
			else put('port-new', now, number, last?.state ?? '', said(port) || serviceName(port));
		}
	}
	for (const [key, host] of after) if (!before.has(key)) put('host-new', host, '', '', listed(host));
	const order: ChangeKind[] = ['host-new', 'device', 'port-new', 'changed', 'port-gone', 'host-gone'];
	changes.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || byAddress(x.host, y.host) || parseInt(x.port) - parseInt(y.port));
	return { older: a.name, newer: b.name, changes, same, unsure, other: !!a.command && !!b.command && targets(a.command) !== targets(b.command) };
}
