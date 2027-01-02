/** What TLS says before it's encrypted: names, versions, ciphers, certificates, and the fingerprints JA3 and JA4. */
import { md5 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex, u16, u24, words } from './bytes';

/** From IANA's list: the ones that are in use, or were and shouldn't be any more. */
const SUITES = new Map(
	`0000 NULL_WITH_NULL_NULL
0001 RSA_WITH_NULL_MD5
0002 RSA_WITH_NULL_SHA
0003 RSA_EXPORT_WITH_RC4_40_MD5
0004 RSA_WITH_RC4_128_MD5
0005 RSA_WITH_RC4_128_SHA
0006 RSA_EXPORT_WITH_RC2_CBC_40_MD5
0007 RSA_WITH_IDEA_CBC_SHA
0008 RSA_EXPORT_WITH_DES40_CBC_SHA
0009 RSA_WITH_DES_CBC_SHA
000a RSA_WITH_3DES_EDE_CBC_SHA
000d DH_DSS_WITH_3DES_EDE_CBC_SHA
0010 DH_RSA_WITH_3DES_EDE_CBC_SHA
0011 DHE_DSS_EXPORT_WITH_DES40_CBC_SHA
0012 DHE_DSS_WITH_DES_CBC_SHA
0013 DHE_DSS_WITH_3DES_EDE_CBC_SHA
0014 DHE_RSA_EXPORT_WITH_DES40_CBC_SHA
0015 DHE_RSA_WITH_DES_CBC_SHA
0016 DHE_RSA_WITH_3DES_EDE_CBC_SHA
0017 DH_anon_EXPORT_WITH_RC4_40_MD5
0018 DH_anon_WITH_RC4_128_MD5
0019 DH_anon_EXPORT_WITH_DES40_CBC_SHA
001a DH_anon_WITH_DES_CBC_SHA
001b DH_anon_WITH_3DES_EDE_CBC_SHA
002f RSA_WITH_AES_128_CBC_SHA
0030 DH_DSS_WITH_AES_128_CBC_SHA
0031 DH_RSA_WITH_AES_128_CBC_SHA
0032 DHE_DSS_WITH_AES_128_CBC_SHA
0033 DHE_RSA_WITH_AES_128_CBC_SHA
0034 DH_anon_WITH_AES_128_CBC_SHA
0035 RSA_WITH_AES_256_CBC_SHA
0036 DH_DSS_WITH_AES_256_CBC_SHA
0037 DH_RSA_WITH_AES_256_CBC_SHA
0038 DHE_DSS_WITH_AES_256_CBC_SHA
0039 DHE_RSA_WITH_AES_256_CBC_SHA
003a DH_anon_WITH_AES_256_CBC_SHA
003b RSA_WITH_NULL_SHA256
003c RSA_WITH_AES_128_CBC_SHA256
003d RSA_WITH_AES_256_CBC_SHA256
0040 DHE_DSS_WITH_AES_128_CBC_SHA256
0041 RSA_WITH_CAMELLIA_128_CBC_SHA
0044 DHE_DSS_WITH_CAMELLIA_128_CBC_SHA
0045 DHE_RSA_WITH_CAMELLIA_128_CBC_SHA
0067 DHE_RSA_WITH_AES_128_CBC_SHA256
006a DHE_DSS_WITH_AES_256_CBC_SHA256
006b DHE_RSA_WITH_AES_256_CBC_SHA256
006c DH_anon_WITH_AES_128_CBC_SHA256
006d DH_anon_WITH_AES_256_CBC_SHA256
0084 RSA_WITH_CAMELLIA_256_CBC_SHA
0087 DHE_DSS_WITH_CAMELLIA_256_CBC_SHA
0088 DHE_RSA_WITH_CAMELLIA_256_CBC_SHA
008a PSK_WITH_RC4_128_SHA
008b PSK_WITH_3DES_EDE_CBC_SHA
008c PSK_WITH_AES_128_CBC_SHA
008d PSK_WITH_AES_256_CBC_SHA
0096 RSA_WITH_SEED_CBC_SHA
009a DHE_RSA_WITH_SEED_CBC_SHA
009c RSA_WITH_AES_128_GCM_SHA256
009d RSA_WITH_AES_256_GCM_SHA384
009e DHE_RSA_WITH_AES_128_GCM_SHA256
009f DHE_RSA_WITH_AES_256_GCM_SHA384
00a2 DHE_DSS_WITH_AES_128_GCM_SHA256
00a3 DHE_DSS_WITH_AES_256_GCM_SHA384
00a6 DH_anon_WITH_AES_128_GCM_SHA256
00a7 DH_anon_WITH_AES_256_GCM_SHA384
00a8 PSK_WITH_AES_128_GCM_SHA256
00a9 PSK_WITH_AES_256_GCM_SHA384
00aa DHE_PSK_WITH_AES_128_GCM_SHA256
00ab DHE_PSK_WITH_AES_256_GCM_SHA384
00ae PSK_WITH_AES_128_CBC_SHA256
00af PSK_WITH_AES_256_CBC_SHA384
00ff EMPTY_RENEGOTIATION_INFO_SCSV
1301 AES_128_GCM_SHA256
1302 AES_256_GCM_SHA384
1303 CHACHA20_POLY1305_SHA256
1304 AES_128_CCM_SHA256
1305 AES_128_CCM_8_SHA256
5600 FALLBACK_SCSV
c002 ECDH_ECDSA_WITH_RC4_128_SHA
c003 ECDH_ECDSA_WITH_3DES_EDE_CBC_SHA
c004 ECDH_ECDSA_WITH_AES_128_CBC_SHA
c005 ECDH_ECDSA_WITH_AES_256_CBC_SHA
c006 ECDHE_ECDSA_WITH_NULL_SHA
c007 ECDHE_ECDSA_WITH_RC4_128_SHA
c008 ECDHE_ECDSA_WITH_3DES_EDE_CBC_SHA
c009 ECDHE_ECDSA_WITH_AES_128_CBC_SHA
c00a ECDHE_ECDSA_WITH_AES_256_CBC_SHA
c00c ECDH_RSA_WITH_RC4_128_SHA
c00d ECDH_RSA_WITH_3DES_EDE_CBC_SHA
c00e ECDH_RSA_WITH_AES_128_CBC_SHA
c00f ECDH_RSA_WITH_AES_256_CBC_SHA
c010 ECDHE_RSA_WITH_NULL_SHA
c011 ECDHE_RSA_WITH_RC4_128_SHA
c012 ECDHE_RSA_WITH_3DES_EDE_CBC_SHA
c013 ECDHE_RSA_WITH_AES_128_CBC_SHA
c014 ECDHE_RSA_WITH_AES_256_CBC_SHA
c015 ECDH_anon_WITH_NULL_SHA
c016 ECDH_anon_WITH_RC4_128_SHA
c017 ECDH_anon_WITH_3DES_EDE_CBC_SHA
c018 ECDH_anon_WITH_AES_128_CBC_SHA
c019 ECDH_anon_WITH_AES_256_CBC_SHA
c023 ECDHE_ECDSA_WITH_AES_128_CBC_SHA256
c024 ECDHE_ECDSA_WITH_AES_256_CBC_SHA384
c025 ECDH_ECDSA_WITH_AES_128_CBC_SHA256
c026 ECDH_ECDSA_WITH_AES_256_CBC_SHA384
c027 ECDHE_RSA_WITH_AES_128_CBC_SHA256
c028 ECDHE_RSA_WITH_AES_256_CBC_SHA384
c029 ECDH_RSA_WITH_AES_128_CBC_SHA256
c02a ECDH_RSA_WITH_AES_256_CBC_SHA384
c02b ECDHE_ECDSA_WITH_AES_128_GCM_SHA256
c02c ECDHE_ECDSA_WITH_AES_256_GCM_SHA384
c02d ECDH_ECDSA_WITH_AES_128_GCM_SHA256
c02e ECDH_ECDSA_WITH_AES_256_GCM_SHA384
c02f ECDHE_RSA_WITH_AES_128_GCM_SHA256
c030 ECDHE_RSA_WITH_AES_256_GCM_SHA384
c031 ECDH_RSA_WITH_AES_128_GCM_SHA256
c032 ECDH_RSA_WITH_AES_256_GCM_SHA384
c035 ECDHE_PSK_WITH_AES_128_CBC_SHA
c036 ECDHE_PSK_WITH_AES_256_CBC_SHA
c072 ECDHE_ECDSA_WITH_CAMELLIA_128_CBC_SHA256
c073 ECDHE_ECDSA_WITH_CAMELLIA_256_CBC_SHA384
c076 ECDHE_RSA_WITH_CAMELLIA_128_CBC_SHA256
c077 ECDHE_RSA_WITH_CAMELLIA_256_CBC_SHA384
c09c RSA_WITH_AES_128_CCM
c09d RSA_WITH_AES_256_CCM
c09e DHE_RSA_WITH_AES_128_CCM
c09f DHE_RSA_WITH_AES_256_CCM
c0a0 RSA_WITH_AES_128_CCM_8
c0a1 RSA_WITH_AES_256_CCM_8
c0a2 DHE_RSA_WITH_AES_128_CCM_8
c0a3 DHE_RSA_WITH_AES_256_CCM_8
c0a4 PSK_WITH_AES_128_CCM
c0a5 PSK_WITH_AES_256_CCM
c0a8 PSK_WITH_AES_128_CCM_8
c0a9 PSK_WITH_AES_256_CCM_8
c0ac ECDHE_ECDSA_WITH_AES_128_CCM
c0ad ECDHE_ECDSA_WITH_AES_256_CCM
c0ae ECDHE_ECDSA_WITH_AES_128_CCM_8
c0af ECDHE_ECDSA_WITH_AES_256_CCM_8
cca8 ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256
cca9 ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256
ccaa DHE_RSA_WITH_CHACHA20_POLY1305_SHA256
ccab PSK_WITH_CHACHA20_POLY1305_SHA256
ccac ECDHE_PSK_WITH_CHACHA20_POLY1305_SHA256
ccad DHE_PSK_WITH_CHACHA20_POLY1305_SHA256`
		.split('\n')
		.map((line) => [parseInt(line, 16), `TLS_${line.slice(5)}`] as const)
);
/** Every suite with a name here, for checking the list against another one. */
export const suites: ReadonlyMap<number, string> = SUITES;
/** Numbers that browsers send only to keep servers from relying on a fixed list. */
export const isGrease = (n: number): boolean => (n & 0x0f0f) === 0x0a0a && n >> 8 === (n & 0xff);
export const suiteName = (n: number): string => SUITES.get(n) ?? (isGrease(n) ? 'GREASE' : `0x${n.toString(16).padStart(4, '0')}`);
/** Broken, without encryption, or without knowing who the other side is. */
export const isWeakSuite = (n: number): boolean => /_(NULL|RC4|RC2|DES|DES40|3DES|EXPORT|anon|IDEA)_/.test(`${suiteName(n)}_`);

export const TLS_VERSIONS: Record<number, string> = { 0x0002: 'SSL 2.0', 0x0300: 'SSL 3.0', 0x0301: 'TLS 1.0', 0x0302: 'TLS 1.1', 0x0303: 'TLS 1.2', 0x0304: 'TLS 1.3', 0xfeff: 'DTLS 1.0', 0xfefd: 'DTLS 1.2', 0xfefc: 'DTLS 1.3' };
export const versionName = (n: number): string => TLS_VERSIONS[n] ?? (isGrease(n) ? 'GREASE' : n >> 8 === 0x7f ? `TLS 1.3 draft ${n & 255}` : `0x${n.toString(16).padStart(4, '0')}`);
/** Withdrawn because their protection can be broken. */
export const isOldVersion = (n: number): boolean => n === 2 || (n >= 0x0300 && n <= 0x0302) || n === 0xfeff;

export const TLS_RECORDS: Record<number, string> = { 20: 'Change cipher spec', 21: 'Alert', 22: 'Handshake', 23: 'Application data', 24: 'Heartbeat' };
export const TLS_HANDSHAKES: Record<number, string> = {
	0: 'Hello request', 1: 'Client hello', 2: 'Server hello', 3: 'Hello verify request', 4: 'New session ticket', 5: 'End of early data', 8: 'Encrypted extensions', 11: 'Certificate', 12: 'Server key exchange', 13: 'Certificate request', 14: 'Server hello done', 15: 'Certificate verify', 16: 'Client key exchange', 20: 'Finished', 21: 'Certificate URL', 22: 'Certificate status', 24: 'Key update',
	25: 'Compressed certificate', 67: 'Next protocol'
};
export const TLS_EXTENSIONS: Record<number, string> = {
	0: 'server_name', 1: 'max_fragment_length', 5: 'status_request', 10: 'supported_groups', 11: 'ec_point_formats', 13: 'signature_algorithms', 14: 'use_srtp', 15: 'heartbeat', 16: 'application_layer_protocol_negotiation', 17: 'status_request_v2', 18: 'signed_certificate_timestamp', 19: 'client_certificate_type', 20: 'server_certificate_type', 21: 'padding', 22: 'encrypt_then_mac',
	23: 'extended_master_secret', 24: 'token_binding', 27: 'compress_certificate', 28: 'record_size_limit', 34: 'delegated_credentials', 35: 'session_ticket', 41: 'pre_shared_key', 42: 'early_data', 43: 'supported_versions', 44: 'cookie', 45: 'psk_key_exchange_modes', 47: 'certificate_authorities', 48: 'oid_filters', 49: 'post_handshake_auth', 50: 'signature_algorithms_cert', 51: 'key_share',
	54: 'connection_id', 57: 'quic_transport_parameters', 13172: 'next_protocol_negotiation', 17513: 'application_settings', 17613: 'application_settings', 30032: 'channel_id', 64768: 'ech_outer_extensions', 65037: 'encrypted_client_hello', 65281: 'renegotiation_info', 65445: 'quic_transport_parameters'
};
export const TLS_GROUPS: Record<number, string> = {
	1: 'sect163k1', 9: 'sect283k1', 10: 'sect283r1', 11: 'sect409k1', 12: 'sect409r1', 13: 'sect571k1', 14: 'sect571r1', 21: 'secp224r1', 22: 'secp256k1', 23: 'secp256r1', 24: 'secp384r1', 25: 'secp521r1', 26: 'brainpoolP256r1', 27: 'brainpoolP384r1', 28: 'brainpoolP512r1', 29: 'x25519', 30: 'x448', 256: 'ffdhe2048', 257: 'ffdhe3072', 258: 'ffdhe4096', 259: 'ffdhe6144', 260: 'ffdhe8192',
	512: 'MLKEM512', 513: 'MLKEM768', 514: 'MLKEM1024', 4587: 'SecP256r1MLKEM768', 4588: 'X25519MLKEM768', 4589: 'SecP384r1MLKEM1024', 25497: 'X25519Kyber768Draft00'
};
export const TLS_SIGNATURES: Record<number, string> = {
	0x0201: 'rsa_pkcs1_sha1', 0x0202: 'dsa_sha1', 0x0203: 'ecdsa_sha1', 0x0301: 'rsa_pkcs1_sha224', 0x0303: 'ecdsa_sha224', 0x0401: 'rsa_pkcs1_sha256', 0x0403: 'ecdsa_secp256r1_sha256', 0x0501: 'rsa_pkcs1_sha384', 0x0503: 'ecdsa_secp384r1_sha384', 0x0601: 'rsa_pkcs1_sha512', 0x0603: 'ecdsa_secp521r1_sha512', 0x0804: 'rsa_pss_rsae_sha256', 0x0805: 'rsa_pss_rsae_sha384',
	0x0806: 'rsa_pss_rsae_sha512', 0x0807: 'ed25519', 0x0808: 'ed448', 0x0809: 'rsa_pss_pss_sha256', 0x080a: 'rsa_pss_pss_sha384', 0x080b: 'rsa_pss_pss_sha512', 0x0904: 'mldsa44', 0x0905: 'mldsa65', 0x0906: 'mldsa87'
};
export const TLS_ALERTS: Record<number, string> = {
	0: 'close_notify', 10: 'unexpected_message', 20: 'bad_record_mac', 21: 'decryption_failed', 22: 'record_overflow', 30: 'decompression_failure', 40: 'handshake_failure', 41: 'no_certificate', 42: 'bad_certificate', 43: 'unsupported_certificate', 44: 'certificate_revoked', 45: 'certificate_expired', 46: 'certificate_unknown', 47: 'illegal_parameter', 48: 'unknown_ca', 49: 'access_denied', 50: 'decode_error',
	51: 'decrypt_error', 70: 'protocol_version', 71: 'insufficient_security', 80: 'internal_error', 86: 'inappropriate_fallback', 90: 'user_canceled', 100: 'no_renegotiation', 109: 'missing_extension', 110: 'unsupported_extension', 112: 'unrecognized_name', 113: 'bad_certificate_status_response', 115: 'unknown_psk_identity', 116: 'certificate_required', 120: 'no_application_protocol'
};

export interface Extension {
	type: number;
	at: number;
	end: number;
}
export interface Hello {
	client: boolean;
	/** What the message itself says. Newer versions are announced in an extension. */
	version: number;
	/** The newest version offered, or the one that was chosen. */
	best: number;
	random: number;
	session: number;
	sessionEnd: number;
	/** Offered, or chosen. */
	ciphers: number[];
	ciphersAt: number;
	extensions: Extension[];
	name: string;
	alpn: string[];
	groups: number[];
	formats: number[];
	signatures: number[];
	versions: number[];
	shares: number[];
	/** The server wants another hello. */
	retry: boolean;
	/** It ends too early. */
	short: boolean;
}

const pairs = (b: Uint8Array, at: number, end: number): number[] => {
	const list: number[] = [];
	for (let p = at; p + 2 <= end; p += 2) list.push(u16(b, p));
	return list;
};
/** Always the same when a server asks for another hello. */
const RETRY = 'cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c';

/** A client or server hello without its four bytes of header. */
export function readHello(b: Uint8Array, at: number, end: number, client: boolean, dtls = false): Hello | undefined {
	if (end - at < 35) return undefined;
	const version = u16(b, at);
	const hello: Hello = { client, version, best: version, random: at + 2, session: at + 35, sessionEnd: 0, ciphers: [], ciphersAt: 0, extensions: [], name: '', alpn: [], groups: [], formats: [], signatures: [], versions: [], shares: [], retry: false, short: false };
	let p = at + 35 + b[at + 34]!;
	hello.sessionEnd = p;
	hello.retry = !client && hex(b, at + 2, at + 34) === RETRY;
	if (client) {
		if (dtls) p += 1 + b[p]!;
		const size = u16(b, p);
		hello.ciphersAt = p + 2;
		if (p + 2 + size > end || size & 1) return undefined;
		hello.ciphers = pairs(b, p + 2, p + 2 + size);
		p += 2 + size;
		p += 1 + b[p]!;
	} else {
		if (p + 3 > end) return undefined;
		hello.ciphersAt = p;
		hello.ciphers = [u16(b, p)];
		p += 3;
	}
	if (p + 2 > end) return hello;
	const stop = Math.min(end, p + 2 + u16(b, p));
	hello.short = p + 2 + u16(b, p) > end;
	p += 2;
	while (p + 4 <= stop && hello.extensions.length < 256) {
		const type = u16(b, p);
		const from = p + 4;
		const to = from + u16(b, p + 2);
		if (to > stop) {
			hello.short = true;
			break;
		}
		hello.extensions.push({ type, at: from, end: to });
		if (type === 0 && to - from >= 5) hello.name = words(b, from + 5, Math.min(to, from + 5 + u16(b, from + 3)));
		else if (type === 16) for (let q = from + 2; q < to && hello.alpn.length < 64; q += 1 + b[q]!) hello.alpn.push(words(b, q + 1, Math.min(to, q + 1 + b[q]!)));
		else if (type === 10) hello.groups = pairs(b, from + 2, to);
		else if (type === 11) hello.formats = [...b.subarray(from + 1, to)];
		else if (type === 13) hello.signatures = pairs(b, from + 2, to);
		else if (type === 43) hello.versions = client ? pairs(b, from + 1, to) : pairs(b, from, to);
		else if (type === 51) {
			if (client) for (let q = from + 2; q + 4 <= to; q += 4 + u16(b, q + 2)) hello.shares.push(u16(b, q));
			else hello.shares.push(u16(b, from));
		}
		p = to;
	}
	// The numbers of DTLS count downwards.
	const rank = (v: number) => (v >= 0xfe00 ? 0x10000 - v : v >> 8 === 0x7f ? 0x0304 : v);
	for (const v of hello.versions) if (!isGrease(v) && rank(v) > rank(hello.best)) hello.best = v;
	return hello;
}

const encode = new TextEncoder();
/** JA3, and for the server's answer JA3S: what's offered, as one short number. */
export function ja3(hello: Hello): { text: string; hash: string } {
	const list = (numbers: number[]) => numbers.filter((n) => !isGrease(n)).join('-');
	const types = list(hello.extensions.map((e) => e.type));
	const text = hello.client ? [hello.version, list(hello.ciphers), types, list(hello.groups), hello.formats.join('-')].join(',') : [hello.version, hello.ciphers[0], types].join(',');
	return { text, hash: hex(md5(encode.encode(text))) };
}

const JA4_VERSIONS: Record<number, string> = { 0x0002: 's2', 0x0300: 's3', 0x0301: '10', 0x0302: '11', 0x0303: '12', 0x0304: '13', 0xfeff: 'd1', 0xfefd: 'd2', 0xfefc: 'd3' };
/** JA4, for clients only. It stays the same when a browser shuffles its list. */
export function ja4(hello: Hello, transport: 't' | 'q' | 'd'): string {
	const short = (text: string) => (text ? hex(sha256(encode.encode(text)), 0, 6) : '000000000000');
	const four = (n: number) => n.toString(16).padStart(4, '0');
	const two = (n: number) => String(Math.min(99, n)).padStart(2, '0');
	const ciphers = hello.ciphers.filter((n) => !isGrease(n));
	const types = hello.extensions.map((e) => e.type).filter((n) => !isGrease(n));
	const alpn = hello.alpn[0] ?? '';
	const [first, last] = [alpn.charCodeAt(0), alpn.charCodeAt(alpn.length - 1)];
	const letter = (c: number) => /[0-9A-Za-z]/.test(String.fromCharCode(c));
	const ends = !alpn ? '00' : letter(first) && letter(last) ? alpn[0]! + alpn.at(-1)! : first.toString(16).padStart(2, '0')[0]! + last.toString(16).padStart(2, '0')[1]!;
	const others = types
		.filter((n) => n !== 0 && n !== 16)
		.map(four)
		.sort();
	const signatures = hello.signatures.filter((n) => !isGrease(n)).map(four);
	// The largest number counts here, even when it's the number of a draft.
	const version = transport === 'd' || !hello.versions.length ? hello.best : Math.max(...hello.versions.filter((n) => !isGrease(n)));
	return [
		transport + (JA4_VERSIONS[version] ?? '00') + (types.includes(0) ? 'd' : 'i') + two(ciphers.length) + two(types.length) + ends,
		short(ciphers.map(four).sort().join(',')),
		short(others.join(',') + (others.length && signatures.length ? `_${signatures.join(',')}` : ''))
	].join('_');
}

/** Where each certificate of a certificate message starts and ends. Before TLS 1.3 everybody can read them. */
export function certificatesIn(b: Uint8Array, at: number, end: number): [number, number][] {
	const list: [number, number][] = [];
	const stop = Math.min(end, at + 3 + u24(b, at));
	for (let p = at + 3; p + 3 <= stop && list.length < 12; ) {
		const size = u24(b, p);
		if (!size || p + 3 + size > stop) break;
		list.push([p + 3, p + 3 + size]);
		p += 3 + size;
	}
	return list;
}

/** Whether a TLS record starts here. */
export const looksLikeTls = (b: Uint8Array, at: number, end: number): boolean => end - at >= 5 && b[at]! >= 20 && b[at]! <= 24 && b[at + 1] === 3 && b[at + 2]! <= 4 && u16(b, at + 3) <= 16_640 && u16(b, at + 3) > 0;
export const looksLikeDtls = (b: Uint8Array, at: number, end: number): boolean => end - at >= 13 && b[at]! >= 20 && b[at]! <= 25 && b[at + 1] === 0xfe && b[at + 2]! >= 0xfc && at + 13 + u16(b, at + 11) <= end + 0;
