/** What's worth a look in somebody's own network: what's reachable and shouldn't be, or is known to be weak. */
import { isOpen, serviceName, type Host, type Port, type Scan, type Script } from './scan';

export interface Spot {
	host: string;
	/** "3306/tcp", or nothing when it's about the whole host. */
	port: string;
	what: string;
}
export type FindingKind = 'weak' | 'open' | 'readable' | 'inside' | 'certificate' | 'tls' | 'smb';
export interface Finding {
	kind: FindingKind;
	list: Spot[];
	count: number;
}

/** Everything that's sent can be read on the way, passwords too. */
const READABLE = /^(?:telnet|ftp|login|shell|exec|rlogin|rsh|rexec|tftp|vnc(?:-http)?|pop3|imap|finger|snmp)$/;
/** Databases and controls that only few computers have to reach. */
const INSIDE = /^(?:mysql|mariadb|postgresql|ms-sql(?:-s)?|oracle(?:-tns)?|mongod?b?|mongodb|redis|memcached?|couchdb|cassandra(?:-native)?|elasticsearch|etcd(?:-client)?|docker|kubernetes|ms-wbt-server|ajp13|jdwp|java-rmi|rmiregistry|adb|ipmi|asf-rmcp|nfs|rsync|winrm|wsman|x11)$/;
/** The same by number, for scans that didn't ask the services who they are. */
const INSIDE_PORTS: Record<number, string> = { 1433: 'ms-sql-s', 1521: 'oracle', 2375: 'docker', 2379: 'etcd', 3306: 'mysql', 3389: 'ms-wbt-server', 5432: 'postgresql', 5555: 'adb', 5900: 'vnc', 5984: 'couchdb', 5985: 'wsman', 6379: 'redis', 8009: 'ajp13', 9200: 'elasticsearch', 10_250: 'kubelet', 11_211: 'memcache', 27_017: 'mongodb' };

/** What scripts say when something can be used without a password. */
const WITHOUT = new Map(Object.entries({
	'ftp-anon': /anonymous ftp login allowed/i,
	'mysql-empty-password': /account has empty password/i,
	'ms-sql-empty-password': /login success/i,
	'redis-info': /version|connected/i,
	'mongodb-databases': /databases|totalsize/i,
	'mongodb-info': /databases|totalsize/i,
	'http-default-accounts': /valid credentials|\[[^\]\n]{1,200}\] at /i,
	'x11-access': /access is granted/i,
	'smb-enum-shares': /(?:anonymous|guest|current user) access: (?:read|write)/i,
	'vnc-info': /\bnone \(1\)/i,
	'snmp-info': /./,
	'rsync-list-modules': /\S/,
	'nfs-showmount': /\S/,
	'docker-version': /version/i,
	'memcached-info': /process id|version/i,
	'http-open-proxy': /open proxy/i
}));
const DAY = 86_400_000;

function certificate(script: Script, when: number): string {
	const until = /not valid after:\s*(\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?)/i.exec(script.output)?.[1];
	const end = until ? Date.parse(until.length > 10 ? `${until}Z` : until) : NaN;
	if (!(end < when + 30 * DAY)) return '';
	const name = /commonname=([^/\n]+)/i.exec(script.output)?.[1]?.trim();
	return [name, until!.slice(0, 10)].filter(Boolean).join(' · ');
}
/** Protocols that a server should no longer speak, as the scripts name them. */
function oldTls(script: Script): string {
	const names = script.id === 'sslv2' ? ['SSLv2'] : ['SSLv3', 'TLSv1.0', 'TLSv1.1'].filter((name) => new RegExp(`^[ \\t]*${name.replace('.', '\\.')}:`, 'm').test(script.output));
	return names.join(', ');
}

export function findingsOf(scan: Scan): Finding[] {
	const found = new Map<FindingKind, Spot[]>();
	const when = scan.start || Date.now();
	const add = (kind: FindingKind, host: Host, port: Port | undefined, what: string) => {
		const list = found.get(kind) ?? [];
		if (!list.length) found.set(kind, list);
		list.push({ host: host.address || host.names[0] || host.mac, port: port ? `${port.number}/${port.protocol}` : '', what });
	};
	const script = (one: Script, host: Host, port?: Port) => {
		const { id, output } = one;
		// Nmap's own words, which its scripts for known weaknesses share.
		if (/^[ \t]*State: (?:LIKELY )?VULNERABLE/m.test(output)) {
			const title = /VULNERABLE:[^\S\n]*\n\s*(\S.*)/.exec(output)?.[1]?.trim();
			return add('weak', host, port, [id, title].filter(Boolean).join(' · '));
		}
		if (WITHOUT.get(id)?.test(output) && !/^\s*ERROR/i.test(output)) return add('open', host, port, id);
		if (id === 'ssl-cert') {
			const what = certificate(one, when);
			if (what) add('certificate', host, port, what);
		}
		if (id === 'ssl-enum-ciphers' || id === 'sslv2') {
			const what = oldTls(one);
			if (what) add('tls', host, port, what);
		}
		if (id === 'smb-protocols' && /smbv1/i.test(output)) add('smb', host, port, 'SMBv1');
		if (/^smb2?-security-mode$/.test(id) && /(?:signing(?: enabled but not required|: disabled)|signing enabled but not required|message_signing: disabled)/i.test(output)) add('smb', host, port, id);
	};
	for (const host of scan.hosts) {
		for (const port of host.ports) {
			if (port.state !== 'open') continue;
			const name = port.service;
			if (READABLE.test(name) && !port.secure) add('readable', host, port, serviceName(port));
			else if (INSIDE.test(name) || (!name && INSIDE_PORTS[port.number])) add('inside', host, port, name || INSIDE_PORTS[port.number]!);
			for (const one of port.scripts) script(one, host, port);
		}
		for (const one of host.scripts) script(one, host);
	}
	const order: FindingKind[] = ['weak', 'open', 'readable', 'inside', 'certificate', 'tls', 'smb'];
	return order.flatMap((kind) => {
		const list = found.get(kind);
		return list ? [{ kind, list: list.slice(0, 200), count: list.length }] : [];
	});
}
export { isOpen };
