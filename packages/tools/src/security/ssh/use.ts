/** A new key with its files, and the commands to put them where they belong. */
import { uiLabel } from '@tiffin/core';
import type { MadeFile } from '../pki/order';
import { fromPair, makeSecret, md5Print, opensshFile, pemFile, publicBlob, publicLine, sha256Print, type SshKey, type SshKind } from './keys';
import { ppkFile } from './ppk';

/** ssh looks for these names by itself. */
const NAMES: Record<SshKind, { file: string; options: string }> = {
	ed25519: { file: 'id_ed25519', options: '-t ed25519' }, rsa3072: { file: 'id_rsa', options: '-t rsa -b 3072' }, rsa4096: { file: 'id_rsa', options: '-t rsa -b 4096' },
	p256: { file: 'id_ecdsa', options: '-t ecdsa -b 256' }, p384: { file: 'id_ecdsa', options: '-t ecdsa -b 384' }
};
const BINARY = 'application/octet-stream';

export interface MadeSsh {
	file: string;
	files: MadeFile[];
	publicLine: string;
	prints: { sha256: string; md5: string };
	/** The same with ssh-keygen. */
	command: string;
}
/** One line, without what a terminal would do something with. */
export const cleanComment = (text: string) => text.replace(/\p{Cc}+/gu, ' ').trim();

export async function makeSsh(kind: SshKind, typed: string, passphrase: string): Promise<MadeSsh> {
	const comment = cleanComment(typed);
	const key: SshKey = { secret: await makeSecret(kind), comment };
	const { file, options } = NAMES[kind];
	const line = publicLine(key);
	const blob = publicBlob(key.secret);
	return {
		file, publicLine: line, prints: { sha256: await sha256Print(blob), md5: await md5Print(blob) },
		files: [
			{ name: file, text: await opensshFile(key, passphrase), type: BINARY, secret: true, use: uiLabel('The private key. It stays with you, and nobody else needs it.') },
			{ name: `${file}.pub`, text: `${line}\n`, type: 'text/plain', secret: false, use: uiLabel('The public key. Servers and services get this one.') },
			{ name: `${file}.ppk`, text: await ppkFile(key, passphrase), type: BINARY, secret: true, use: uiLabel('The private key again, for PuTTY, WinSCP and FileZilla. Only needed for those.') }
		],
		command: `ssh-keygen ${options}${comment ? ` -C '${comment.replaceAll("'", `'\\''`)}'` : ''} -f ~/.ssh/${file}`
	};
}

export type Form = 'openssh' | 'ppk' | 'pem';
export const FORMS: { id: Form; name: string; ending: string }[] = [
	{ id: 'openssh', name: 'OpenSSH', ending: '' }, { id: 'ppk', name: 'PuTTY (.ppk)', ending: '.ppk' }, { id: 'pem', name: 'PEM (PKCS #8)', ending: '.pem' }
];
/** A key that somebody has, in another form or with another passphrase. */
export const saveAs = (key: SshKey, form: Form, passphrase: string) => (form === 'ppk' ? ppkFile(key, passphrase) : form === 'pem' ? pemFile(key, passphrase) : opensshFile(key, passphrase));

/** What to type on the computer where the key was made. Existing files stay as they are. */
export const place = (file: string, windows: boolean) => windows
	? `New-Item -ItemType Directory -Force "$HOME\\.ssh" | Out-Null\nMove-Item "$HOME\\Downloads\\${file}" "$HOME\\.ssh\\"\nMove-Item "$HOME\\Downloads\\${file}.pub" "$HOME\\.ssh\\"`
	: `mkdir -p ~/.ssh && chmod 700 ~/.ssh\nmv -n ~/Downloads/${file} ~/Downloads/${file}.pub ~/.ssh/\nchmod 600 ~/.ssh/${file}`;
export const copyTo = (file: string, windows: boolean) => windows
	? `Get-Content "$HOME\\.ssh\\${file}.pub" | ssh user@server.example "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys"\nssh user@server.example`
	: `ssh-copy-id -i ~/.ssh/${file}.pub user@server.example\nssh user@server.example`;

/** One of each kind that's worth showing: fine, too short, there twice, and cut off. Made on the spot. */
export async function sampleKeys(): Promise<string> {
	const short = async () => {
		const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 1024, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify']);
		const [secret, open] = await Promise.all([crypto.subtle.exportKey('pkcs8', pair.privateKey), crypto.subtle.exportKey('spki', pair.publicKey)]);
		return fromPair({ private: new Uint8Array(secret), public: new Uint8Array(open) });
	};
	const [anna, build, old] = await Promise.all([makeSecret('ed25519'), makeSecret('p256'), short()]);
	const line = publicLine({ secret: anna, comment: 'anna@laptop' });
	return [
		'# authorized_keys', line, `command="/usr/local/bin/backup",no-pty ${publicLine({ secret: build, comment: 'backup@nas' })}`,
		publicLine({ secret: old, comment: 'anna@old-computer' }), `from="192.168.1.0/24" ${line}`, `${line.slice(0, 60)} anna@phone`
	].join('\n');
}
