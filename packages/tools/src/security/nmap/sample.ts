/** Two scans of an office that doesn't exist, five weeks apart, made when somebody asks for them. */
const plain = (text: string) => text.replace(/[&<>"\n]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#xa;' })[c]!);
const tag = (name: string, attributes: Record<string, string | number | undefined>, inside = '') => {
	const list = Object.entries(attributes).flatMap(([key, value]) => (value === undefined ? [] : [` ${key}="${plain(String(value))}"`]));
	return inside ? `<${name}${list.join('')}>${inside}</${name}>` : `<${name}${list.join('')}/>`;
};
interface Service {
	port: number;
	name: string;
	product?: string;
	version?: string;
	extra?: string;
	secure?: boolean;
	state?: string;
	scripts?: [id: string, output: string][];
}
interface Machine {
	last: number;
	name?: string;
	mac: string;
	os?: string;
	services: Service[];
}
const ROUTER = '00:00:5E:00:53:01';

function write(start: number, machines: Machine[]): string {
	const seconds = Math.round(start / 1000);
	const hosts = machines.map(({ last, name, mac, os, services }) =>
		tag(
			'host',
			{ starttime: seconds + 2, endtime: seconds + 190 },
			[
				tag('status', { state: 'up', reason: 'arp-response', reason_ttl: 0 }),
				tag('address', { addr: `192.168.10.${last}`, addrtype: 'ipv4' }),
				tag('address', { addr: mac, addrtype: 'mac' }),
				tag('hostnames', {}, name && tag('hostname', { name, type: 'PTR' })),
				tag(
					'ports',
					{},
					tag('extraports', { state: services.length ? 'closed' : 'filtered', count: 1000 - services.length }) +
						services
							.map(({ port, name: service, product, version, extra, secure, state = 'open', scripts = [] }) =>
								tag('port', { protocol: 'tcp', portid: port }, tag('state', { state, reason: state === 'open' ? 'syn-ack' : 'reset', reason_ttl: 64 }) + tag('service', { name: service, product, version, extrainfo: extra, tunnel: secure ? 'ssl' : undefined, method: product ? 'probed' : 'table', conf: product ? 10 : 3 }) + scripts.map(([id, output]) => tag('script', { id, output })).join(''))
							)
							.join('')
				),
				os ? tag('os', {}, tag('osmatch', { name: os, accuracy: 96, line: 1 })) : ''
			].join('')
		)
	);
	return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE nmaprun>\n${tag('nmaprun', { scanner: 'nmap', args: 'nmap -sV -sC -O -oX office.xml 192.168.10.0/24', start: seconds, version: '7.98', xmloutputversion: '1.05' }, tag('scaninfo', { type: 'syn', protocol: 'tcp', numservices: 1000, services: '1-1000,1433,1883,3306,5432,8000-8100,9100' }) + hosts.join('\n') + tag('runstats', {}, tag('finished', { time: seconds + 214, elapsed: '214.20', exit: 'success' }) + tag('hosts', { up: machines.length, down: 256 - machines.length, total: 256 })))}\n`;
}

const certificate = (name: string, until: string): [string, string] => ['ssl-cert', `Subject: commonName=${name}\nIssuer: commonName=${name}\nNot valid before: 2023-03-01T00:00:00\nNot valid after:  ${until}T00:00:00`];
const title = (text: string): [string, string] => ['http-title', text];

export function sampleScans(): { name: string; blob: Blob }[] {
	const printer: Machine = { last: 40, name: 'office-printer.example', mac: '00:00:5E:00:53:40', services: [{ port: 80, name: 'http', product: 'Printer web page', scripts: [title('Printer status')] }, { port: 631, name: 'ipp' }, { port: 9100, name: 'jetdirect' }] };
	const laptop: Machine = { last: 23, name: 'annas-laptop.example', mac: '00:00:5E:00:53:23', services: [] };
	const router = (telnet: string): Machine => ({
		last: 1,
		name: 'router.example',
		mac: ROUTER,
		os: 'Linux 5.10',
		services: [
			{ port: 23, name: 'telnet', product: 'BusyBox telnetd', state: telnet },
			{ port: 53, name: 'domain', product: 'dnsmasq', version: '2.90' },
			{ port: 443, name: 'http', product: 'lighttpd', version: '1.4.76', secure: true, scripts: [title('Router'), certificate('router.example', '2031-01-01')] }
		]
	});
	const files = (ssh: string, web: string, ...more: Service[]): Machine => ({
		last: 10,
		name: 'files.example',
		mac: '00:00:5E:00:53:10',
		os: 'Linux 6.8',
		services: [
			{ port: 21, name: 'ftp', product: 'vsftpd', version: '3.0.5', scripts: [['ftp-anon', 'Anonymous FTP login allowed (FTP code 230)\n-rw-r--r--    1 0        0            8213 Oct 02 09:12 price-list.ods']] },
			{ port: 22, name: 'ssh', product: 'OpenSSH', version: ssh, extra: 'Ubuntu Linux; protocol 2.0' },
			{ port: 80, name: 'http', product: 'nginx', version: web, scripts: [title('Files')] },
			{ port: 443, name: 'http', product: 'nginx', version: web, secure: true, scripts: [certificate('files.example', '2025-03-01'), ['ssl-enum-ciphers', '  TLSv1.0: \n    ciphers: \n      TLS_RSA_WITH_AES_128_CBC_SHA (rsa 2048) - A\n  TLSv1.2: \n    ciphers: \n      TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256 (secp256r1) - A\n  least strength: A']] },
			...more
		]
	});
	const older = write(Date.UTC(2026, 9, 12, 7, 30), [router('open'), files('9.6p1', '1.24.0'), laptop, printer, { last: 52, name: 'old-laptop.example', mac: '00:00:5E:00:53:52', services: [{ port: 445, name: 'microsoft-ds' }] }]);
	const newer = write(Date.UTC(2026, 10, 16, 7, 30), [
		router('closed'),
		files('9.9p1', '1.28.0', { port: 3306, name: 'mysql', product: 'MySQL', version: '8.0.40' }),
		laptop,
		printer,
		{ last: 66, mac: '00:00:5E:00:53:66', services: [{ port: 8000, name: 'http', product: 'SimpleHTTPServer', version: '0.6', extra: 'Python 3.12.3', scripts: [title('Directory listing for /')] }] }
	]);
	const file = (name: string, text: string) => ({ name, blob: new Blob([text], { type: 'application/xml' }) });
	return [file('office-november.xml', newer), file('office-october.xml', older)];
}
