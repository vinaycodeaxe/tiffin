/** What to do with the files: lines for servers, and how devices come to trust a certificate. */
import { phrase, type UiMessage } from '@tiffin/core';

type Files = { file: string; locked: boolean; thumbprint: string };
export const TLS_SERVERS: { id: string; name: string; lines: (made: Files) => string }[] = [
	{ id: 'nginx', name: 'Nginx', lines: ({ file: f }) => `server {\n    listen 443 ssl;\n    ssl_certificate     /etc/ssl/${f}.crt;\n    ssl_certificate_key /etc/ssl/${f}.key;\n}` },
	{ id: 'apache', name: 'Apache', lines: ({ file: f }) => `<VirtualHost *:443>\n    SSLEngine on\n    SSLCertificateFile    /etc/ssl/${f}.crt\n    SSLCertificateKeyFile /etc/ssl/${f}.key\n</VirtualHost>` },
	{ id: 'caddy', name: 'Caddy', lines: ({ file: f, locked }) => `${locked ? '# Caddy only reads keys without a passphrase.\n' : ''}tls /etc/ssl/${f}.crt /etc/ssl/${f}.key` },
	{
		// learn.microsoft.com/en-us/powershell/module/webadministration/new-webbinding
		id: 'iis', name: 'IIS', lines: ({ file: f, thumbprint }) => `# Windows PowerShell, as administrator\nImport-PfxCertificate -FilePath '.\\${f}.pfx' \`\n  -CertStoreLocation Cert:\\LocalMachine\\My \`\n  -Password (Read-Host -AsSecureString)\nNew-WebBinding -Name 'Default Web Site' -Protocol https -Port 443\n$binding = Get-WebBinding -Name 'Default Web Site' -Protocol https -Port 443\n$binding.AddSslCertificate('${thumbprint || '(thumbprint)'}', 'my')`
	},
	{ id: 'node', name: 'Node.js', lines: ({ file: f, locked }) => `https.createServer({\n  cert: fs.readFileSync('${f}.crt'),\n  key: fs.readFileSync('${f}.key')${locked ? ",\n  passphrase: process.env.KEY_PASSPHRASE" : ''}\n}, app).listen(443);` }
];

export interface Device {
	id: string;
	name: string;
	how: UiMessage;
	/** For a terminal. */
	command?: string;
	undo?: string;
}
/** `file` is the certificate to trust: the authority's, or one that signed itself. Phones and Firefox only take authorities. */
export function devices(file: string, isAuthority: boolean, sha1: string): Device[] {
	const thumb = sha1.replaceAll(':', '');
	const folder = phrase('Open a terminal in the folder with {name}.', { name: file });
	const all: Device[] = [
		{ id: 'windows', name: 'Windows', how: phrase('Open a terminal as administrator, in the folder with {name}.', { name: file }), command: `certutil -addstore -f Root "${file}"`, undo: `certutil -delstore Root ${thumb}` },
		{
			id: 'mac', name: 'macOS', how: folder, command: `sudo security add-trusted-cert -d -r trustRoot \\\n  -k /Library/Keychains/System.keychain '${file}'`,
			undo: `sudo security remove-trusted-cert -d '${file}'\nsudo security delete-certificate -Z ${thumb} \\\n  /Library/Keychains/System.keychain`
		},
		{
			id: 'linux', name: 'Linux', how: folder,
			command: `# Debian, Ubuntu\nsudo cp '${file}' /usr/local/share/ca-certificates/\nsudo update-ca-certificates\n\n# Fedora, Red Hat\nsudo cp '${file}' /etc/pki/ca-trust/source/anchors/\nsudo update-ca-trust\n\n# Chrome\ncertutil -d "sql:$HOME/.pki/nssdb" -A \\\n  -t '${isAuthority ? 'C' : 'P'},,' -n '${file}' -i '${file}'`,
			undo: `# Debian, Ubuntu\nsudo rm '/usr/local/share/ca-certificates/${file}'\nsudo update-ca-certificates --fresh\n\n# Fedora, Red Hat\nsudo rm '/etc/pki/ca-trust/source/anchors/${file}'\nsudo update-ca-trust\n\n# Chrome\ncertutil -d "sql:$HOME/.pki/nssdb" -D -n '${file}'`
		}
	];
	if (!isAuthority) return all;
	return [
		...all,
		{ id: 'firefox', name: 'Firefox', how: phrase('Open Settings, Privacy and security, Manage certificates (“View Certificates” in old versions), Authorities, and import {name}. On Windows and a Mac, Firefox also takes what the system trusts.', { name: file }) },
		{ id: 'iphone', name: 'iPhone, iPad', how: phrase('Send {name} to the device and open it. Install the profile in Settings, then switch it on under General, About, Certificate Trust Settings.', { name: file }) },
		{ id: 'android', name: 'Android', how: phrase('Copy {name} to the device. In Settings, search for “CA certificate” and install it. Browsers accept it then, but most other apps don’t.', { name: file }) }
	];
}

/** To compare a key, a request and a certificate without giving them to a website: the same line comes out. */
export const COMPARE = `openssl pkey -in server.key -pubout | openssl sha256
openssl req -in server.csr -noout -pubkey | openssl sha256
openssl x509 -in server.crt -noout -pubkey | openssl sha256`;
