/** Security tools for people who run a website or write code. */
import { defineTool } from '../lib/util';

const studio = { version: 1, category: 'security', kind: 'studio', batch: 'none', env: 'main', temporary: true, offlineReady: true } as const;

export const headers = defineTool({
	...studio,
	id: 'security.headers',
	title: 'Security headers checker',
	summary: 'Paste what your server sends, and see which security headers are missing or weak and what to send instead.',
	keywords: ['security headers', 'http headers check', 'content security policy', 'csp evaluator', 'csp generator', 'hsts', 'strict-transport-security', 'x-frame-options', 'clickjacking', 'permissions-policy', 'referrer-policy', 'cookie flags', 'samesite', 'httponly', 'cors', 'nginx security headers', 'htaccess headers', 'curl -I'],
	icon: 'globe-lock',
	accepts: ['application/har+json', 'text/plain'],
	maxFiles: 1,
	produces: ['text/plain'],
	params: [],
	ui: 'security-headers',
	seo: {
		title: 'Security headers and Content Security Policy checker',
		answer: 'Paste the answer of your own site to see what each security header does, what is missing and what to send instead. You also get the finished settings for your server. Nothing is asked over the network, so it works for sites that only you can reach, too.',
		steps: ['Type the address of your site, copy the command and run it in a terminal.', 'Paste what it shows. A HAR recording or only a Content-Security-Policy works as well.', 'Work through the list from the top, then copy the settings for your server.'],
		limits: ['It judges only the answer that you paste. Other pages can send something else, so check one behind the sign-in, too.', 'Good headers are one layer of protection. They don’t prove that a site is safe.'],
		faq: [
			{ q: 'Why can’t I just enter an address?', a: 'A web page isn’t allowed to read the headers of another site, and Tiffin has no server that could ask for you. The command asks your site directly, so nobody else learns about it.' },
			{ q: 'Which security header should I add first?', a: 'Strict-Transport-Security, and the missing flags of the cookie that keeps people signed in. Each takes one line and protects every visitor. A Content-Security-Policy helps most against injected scripts, but it needs testing.' },
			{ q: 'Is a Content-Security-Policy with \'unsafe-inline\' any good?', a: 'Not against injected scripts, which is its main purpose. It still limits where forms and connections may go. Give your own scripts a nonce or a hash, then remove \'unsafe-inline\'.' }
		]
	}
});

export const secrets = defineTool({
	...studio,
	id: 'security.secrets',
	title: 'Secret scanner',
	summary: 'Find API keys, passwords and private keys in your code before somebody else does, also in old versions.',
	keywords: ['api key leak checker', 'find api keys in code', 'secret detection', 'gitleaks', 'trufflehog', 'betterleaks', 'leaked credentials', 'hardcoded password', 'exposed token', 'private key finder', 'scan git history', 'git secrets', 'env file', 'sarif', 'aws key', 'github token'],
	icon: 'folder-key',
	accepts: ['application/zip', 'text/*', 'application/json', 'application/yaml'],
	maxFiles: 1000,
	produces: ['text/csv', 'application/json'],
	params: [],
	ui: 'secret-scanner',
	seo: {
		title: 'API key leak checker: find secrets in your code',
		answer: 'Choose the folder of your project, and every key, password and token in its files is listed with the file and the line. With a Git project, old versions are checked as well, because a key that was deleted is still in there. Nothing is uploaded.',
		steps: ['Choose the main folder of your project, a ZIP or single files, or paste some code.', 'Look at what was found. The secrets stay masked until you want to see them.', 'Cancel each key at its service and make a new one. Save the report if others need it.'],
		limits: ['It knows the key formats of about 290 services. Others are found by their name and because they look random.', 'Packages, lock files and pictures are left out. Minified code is only checked for known formats.', 'It doesn’t try whether a key still works, because that would mean using it.'],
		faq: [
			{ q: 'Is it enough to delete the key from my code?', a: 'No. Git keeps every old version, and so does everybody who has a copy. Cancel the key at its service first, then make a new one and keep it outside the code.' },
			{ q: 'How do I check the Git history?', a: 'Choose the main folder of the project, where the hidden folder .git is. All versions in all branches, tags and stashes are read from it, without the Git program. Safari doesn’t hand over hidden folders, so choose a ZIP of the folder there.' },
			{ q: 'Something harmless is listed. How do I leave it out?', a: 'Write gitleaks:allow in a comment on the same line. Gitleaks and Betterleaks know it, too.' }
		]
	}
});

export const makeCertificate = defineTool({
	...studio,
	id: 'security.make-certificate',
	title: 'Self-signed certificate generator',
	summary: 'Make a certificate for your own server, a small authority for your network, or a signing request. The private key is made on your device.',
	keywords: ['self signed certificate', 'csr generator', 'certificate signing request', 'create ssl certificate', 'localhost https', 'localhost certificate', 'mkcert', 'openssl req', 'certificate authority', 'root ca', 'homelab ssl', 'san certificate', 'ip address certificate', 'wildcard certificate', 'pfx', 'pkcs12', 'private key matches certificate', 'certificate key matcher', 'nginx ssl', 'iis certificate'],
	icon: 'file-badge',
	accepts: ['application/x-pem-file', 'application/pkix-cert', 'application/x-x509-ca-cert', 'application/pkcs10'],
	maxFiles: 20,
	produces: ['application/x-pem-file', 'application/x-x509-ca-cert', 'application/pkcs10', 'application/x-pkcs12'],
	params: [],
	ui: 'make-certificate',
	seo: {
		title: 'Self-signed certificate and CSR generator',
		answer: 'Type the names and IP addresses of your server, and get a private key with a self-signed certificate, a certificate from your own small authority, or a signing request (CSR). The key is made on your device, so no server ever has it.',
		steps: ['Choose what you need, and type the names and addresses of your server.', 'Make the files and save them. They’re gone when you leave the page.', 'Put them on your server, and follow the steps for your devices.'],
		limits: ['Only devices that you set up yourself trust these certificates. For a public site, send the request to a certificate authority.', 'Ed25519 is there only in newer browsers, and browsers don’t accept such certificates from a site.', 'It can’t cancel a certificate. If a key is stolen, remove the certificate or the authority from your devices.'],
		faq: [
			{ q: 'Why does my browser still show a warning?', a: 'Because nobody that your device trusts has signed the certificate. Install it, or your authority, on the device as the steps show, then start the browser again. The address must also be one of the names in the certificate.' },
			{ q: 'Self-signed certificate or an authority of my own?', a: 'For one server and one computer, a self-signed certificate is enough. With several servers or with phones, make an authority: each device trusts it once, and accepts every certificate that you make with it.' },
			{ q: 'Is it safe to make a private key in a browser?', a: 'The browser makes it with the random numbers of your system, and it never leaves your device. You can switch the network off first, or use the OpenSSL commands that are shown with the result.' }
		]
	}
});

export const sshKey = defineTool({
	...studio,
	id: 'security.ssh-key',
	title: 'SSH key generator',
	summary: 'Make an SSH key with its files for OpenSSH and PuTTY, or look for weak and double keys in the ones that you have.',
	keywords: ['ssh-keygen', 'ssh keygen online', 'ed25519 key', 'rsa 4096', 'ppk to pem', 'ppk to openssh', 'putty key', 'puttygen', 'openssh private key', 'authorized_keys', 'known_hosts', 'ssh fingerprint', 'public key from private key', 'github ssh key', 'gitlab ssh key', 'id_rsa', 'id_ed25519', 'ssh passphrase'],
	icon: 'key-square',
	accepts: ['application/x-pem-file'],
	maxFiles: 50,
	produces: ['text/plain', 'text/csv'],
	params: [],
	ui: 'ssh-key',
	seo: {
		title: 'SSH key generator: Ed25519, RSA and PuTTY .ppk',
		answer: 'Make an Ed25519, RSA or ECDSA key pair for SSH, with the files for OpenSSH and PuTTY and the steps for your server. Or open authorized_keys, known_hosts or a private key to see the type, the fingerprint and what is weak. The keys never leave your device.',
		steps: ['Choose the kind of key, and a passphrase if you want one.', 'Save the files, and put them where SSH looks for them.', 'Give the public key to your server, GitHub or GitLab.'],
		limits: ['Keys for security keys such as a YubiKey can only be made with that device.', 'DSA keys aren’t made, as OpenSSH no longer knows them. Private keys with the ChaCha20 cipher can’t be opened.', 'It reads up to 20,000 keys and 5 MB at a time.'],
		faq: [
			{ q: 'Ed25519 or RSA?', a: 'Ed25519. It’s shorter, faster and at least as strong as RSA with 3072 bits. Take RSA with 4096 bits only for old servers and devices that don’t know Ed25519.' },
			{ q: 'How do I turn a .ppk file into an OpenSSH key?', a: 'Add the file under “Look at keys that you have”, and enter its passphrase if it has one. Then choose OpenSSH under “Save it in another form”. It works the other way round, too.' },
			{ q: 'Is it safe to make an SSH key in a browser?', a: 'The browser makes it with the random numbers of your system, and nothing is sent. With ssh-keygen, which most computers have, you don’t even need to move the files. The result shows the command.' }
		]
	}
});

export const passwordHash = defineTool({
	...studio,
	id: 'security.password-hash',
	title: 'Password hash generator',
	summary: 'Turn a password into a bcrypt, Argon2id, scrypt or PBKDF2 hash or a .htpasswd line, and check whether a password fits a hash.',
	keywords: ['bcrypt generator', 'bcrypt hash', 'bcrypt checker', 'argon2 hash', 'argon2id', 'htpasswd generator', 'scrypt', 'pbkdf2', 'sha512crypt', 'mkpasswd', 'etc shadow', 'password_hash', 'password_verify', 'apache basic auth', 'nginx basic auth', 'django password hash', 'wordpress password hash', 'salted hash', 'owasp password storage', 'cloud-init password', 'ansible password hash'],
	icon: 'square-asterisk',
	accepts: [],
	produces: ['text/plain'],
	params: [],
	ui: 'password-hash',
	seo: {
		title: 'Password hash generator: bcrypt, Argon2, .htpasswd',
		answer: 'Type a password and get its hash with a fresh salt and the settings that OWASP recommends today, or a line for .htpasswd or a Linux account. It also tells you whether a password fits a hash that you have. The password never leaves your device.',
		steps: ['Say what the password is for, and choose a method if it’s for your own app.', 'Type the password, and make the hash.', 'Copy the hash, or copy the lines that do the same in your program.'],
		limits: ['It checks one password against one hash. It doesn’t try out lists of passwords.', 'yescrypt, which new Linux systems use by themselves, can’t be made or checked here. Those systems also accept SHA-crypt.', 'The time on this device says little about your server. Measure there as well.'],
		faq: [
			{ q: 'Which password hash should I use today?', a: 'Argon2id for a new app, with at least 19 MiB of memory and two rounds. If your app already uses bcrypt, keep it with a cost of 10 or more. MD5, SHA-1 and SHA-256 alone are too fast for passwords.' },
			{ q: 'Why is the hash different each time?', a: 'Because of the salt, a random part that’s written into the hash. So two people with the same password have different hashes. The check reads the salt from the hash, and that’s why it still fits.' },
			{ q: 'Can I get the password back from a hash?', a: 'No, and no tool can work it back. If somebody has lost a password, let them choose a new one.' }
		]
	}
});
