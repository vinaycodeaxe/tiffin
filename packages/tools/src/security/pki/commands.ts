/** The same as commands for OpenSSL, for a script or to see what happens. They work from version 1.1.1 on, and with LibreSSL. */
import type { KeyKind } from './keys';
import type { Name, Owner } from './make';

export interface Order {
	way: 'self' | 'authority' | 'request';
	kind: KeyKind;
	names: Name[];
	days: number;
	owner: Partial<Owner>;
	/** What the files are called, without their ending. */
	file: string;
	locked: boolean;
	/** For an authority: its name, how long it's good, and what it may make certificates for. */
	authority: { name: string; days: number; limits: Name[]; again: boolean };
}

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const KEYS: Record<KeyKind, string> = {
	// On a Mac, the curve would be written down as numbers otherwise, which browsers refuse.
	p256: '-newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -pkeyopt ec_param_enc:named_curve -sha256', p384: '-newkey ec -pkeyopt ec_paramgen_curve:secp384r1 -pkeyopt ec_param_enc:named_curve -sha384', ed25519: '-newkey ed25519',
	rsa2048: '-newkey rsa:2048 -sha256', rsa3072: '-newkey rsa:3072 -sha256', rsa4096: '-newkey rsa:4096 -sha256'
};
const list = (names: Name[]) => names.map((n) => `${n.kind === 'ip' ? 'IP' : 'DNS'}:${n.value}`).join(',');
function subject(name: string, owner: Partial<Owner> = {}): string {
	const parts = [['C', owner.country?.toUpperCase()], ['ST', owner.state], ['L', owner.town], ['O', owner.organisation], ['OU', owner.department], ['CN', name.length > 64 ? '' : name]];
	return quoted(parts.filter(([, v]) => v?.trim()).map(([k, v]) => `/${k}=${v!.trim().replace(/[\\/+]/g, '\\$&')}`).join('') || '/');
}
/** An address with its mask, as OpenSSL wants it. */
function network({ bytes, value }: Name): string {
	const size = bytes!.length % 8 || bytes!.length === 16 ? bytes!.length : bytes!.length / 2;
	const part = (b: Uint8Array) => (size === 4 ? b.join('.') : Array.from({ length: 8 }, (_, i) => ((b[i * 2]! << 8) | b[i * 2 + 1]!).toString(16)).join(':'));
	return `${value.split('/')[0]}/${part(bytes!.length === size ? new Uint8Array(size).fill(255) : bytes!.subarray(size))}`;
}
function limits(names: Name[]): string {
	const of = (kind: Name['kind']) => names.filter((n) => n.kind === kind);
	return [
		'critical', ...of('dns').map((n) => `permitted;DNS:${n.value.replace(/^\*\./, '')}`), ...of('ip').map((n) => `permitted;IP:${network(n)}`),
		...(of('dns').length ? [] : ['excluded;DNS:']), ...(of('ip').length ? [] : ['excluded;IP:0.0.0.0/0.0.0.0', 'excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0'])
	].join(',');
}

export function commands(o: Order): string {
	const line = (...parts: (string | false)[]) => parts.filter(Boolean).join(' \\\n  ');
	const open = o.locked ? '' : '-nodes ';
	const name = (o.names.find((n) => n.kind === 'dns') ?? (o.way === 'authority' ? undefined : o.names[0]))?.value ?? '';
	const who = subject(name, o.owner);
	const names = `subjectAltName=${who === "'/'" ? 'critical,' : ''}${list(o.names)}`;
	const files = (key: string, out: string) => `-keyout ${quoted(key)} -out ${quoted(out)}`;
	const extra = (...lines: string[]) => lines.map((l) => `-addext ${quoted(l)}`);
	const server = ['basicConstraints=critical,CA:FALSE', names, 'extendedKeyUsage=serverAuth', 'subjectKeyIdentifier=hash'];
	const ask = line(`openssl req -new -utf8 ${open}${KEYS[o.kind]}`, files(`${o.file}.key`, `${o.file}.csr`), `-subj ${who}`, ...extra(names));
	if (o.way === 'request') return `${ask}\n`;
	if (o.way === 'self') return `${line(`openssl req -x509 -utf8 ${open}${KEYS[o.kind]} -days ${o.days}`, files(`${o.file}.key`, `${o.file}.crt`), `-subj ${who}`, ...extra(...server))}\n`;
	const usage = `keyUsage=critical,digitalSignature${o.kind.startsWith('rsa') ? ',keyEncipherment' : ''}`;
	return [
		...(o.authority.again ? [] : [
			`# The authority`,
			line(`openssl req -x509 -utf8 ${open}${KEYS[o.kind === 'ed25519' ? 'p256' : o.kind]} -days ${o.authority.days}`, files('authority.key', 'authority.crt'), `-subj ${subject(o.authority.name)}`, ...extra('basicConstraints=critical,CA:TRUE,pathlen:0', 'keyUsage=critical,keyCertSign,cRLSign', 'extendedKeyUsage=serverAuth', 'subjectKeyIdentifier=hash', ...(o.authority.limits.length ? [`nameConstraints=${limits(o.authority.limits)}`] : []))), ''
		]),
		`# The key of the server, and a request`,
		ask, '',
		`# The certificate`,
		`printf '%s\\n' ${[...server, usage, 'authorityKeyIdentifier=keyid'].map(quoted).join(' ')} > ${quoted(`${o.file}.ext`)}`,
		line(`openssl x509 -req ${o.kind === 'p384' ? '-sha384' : '-sha256'} -days ${o.days} -in ${quoted(`${o.file}.csr`)}`, `-CA 'authority.crt' -CAkey 'authority.key' -CAcreateserial`, `-extfile ${quoted(`${o.file}.ext`)} -out ${quoted(`${o.file}.crt`)}`), ''
	].join('\n');
}
