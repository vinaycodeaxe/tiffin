/** How to do the same in a program, and where files with hashes belong. */
import { SETTINGS, type Kind } from './make';

interface Snippet {
	name: string;
	text: string;
}
/** Short and complete: a hash for a new password, and the check at the next sign-in. */
export function inCode(kind: Kind, setting: string): Snippet[] {
	const { values: [a, b = 1, c = 1], hash = 'SHA-256' } = SETTINGS[kind].find((s) => s.id === setting) ?? SETTINGS[kind][0]!;
	const sha = hash.replace('-', '').toLowerCase();
	const size = sha === 'sha512' ? 64 : 32;
	switch (kind) {
		case 'argon2id':
			return [
				{ name: 'PHP', text: `$options = ['memory_cost' => ${a}, 'time_cost' => ${b}, 'threads' => ${c}];\n$hash = password_hash($password, PASSWORD_ARGON2ID, $options);\n$fits = password_verify($typed, $hash);` },
				{ name: 'Node.js', text: `// npm install argon2\nimport argon2 from 'argon2';\n\nconst options = { memoryCost: ${a}, timeCost: ${b}, parallelism: ${c} };\nconst hash = await argon2.hash(password, options);\nconst fits = await argon2.verify(hash, typed);` },
				{ name: 'Python', text: `# pip install argon2-cffi\nfrom argon2 import PasswordHasher\nfrom argon2.exceptions import VerifyMismatchError\n\nhasher = PasswordHasher(memory_cost=${a}, time_cost=${b}, parallelism=${c})\nhash = hasher.hash(password)\ntry:\n    fits = hasher.verify(hash, typed)\nexcept VerifyMismatchError:\n    fits = False` }
			];
		case 'bcrypt':
			return [
				{ name: 'PHP', text: `$hash = password_hash($password, PASSWORD_BCRYPT, ['cost' => ${a}]);\n$fits = password_verify($typed, $hash);` },
				{ name: 'Node.js', text: `// npm install bcrypt\nimport bcrypt from 'bcrypt';\n\nconst hash = await bcrypt.hash(password, ${a});\nconst fits = await bcrypt.compare(typed, hash);` },
				{ name: 'Python', text: `# pip install bcrypt\nimport bcrypt\n\nhash = bcrypt.hashpw(password.encode(), bcrypt.gensalt(${a}))\nfits = bcrypt.checkpw(typed.encode(), hash)` }
			];
		case 'scrypt':
			return [
				{ name: 'Node.js', text: `import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';\n\nconst options = { N: 2 ** ${a}, r: ${b}, p: ${c}, maxmem: 2 ** 28 };\nconst salt = randomBytes(16);\nconst key = scryptSync(password, salt, 32, options);\nconst fits = timingSafeEqual(key, scryptSync(typed, salt, 32, options));` },
				{ name: 'Python', text: `import hashlib, hmac, os\n\noptions = dict(n=2**${a}, r=${b}, p=${c}, maxmem=2**28, dklen=32)\nsalt = os.urandom(16)\nkey = hashlib.scrypt(password.encode(), salt=salt, **options)\nfits = hmac.compare_digest(key, hashlib.scrypt(typed.encode(), salt=salt, **options))` }
			];
		case 'pbkdf2':
			return [
				{ name: 'PHP', text: `$salt = random_bytes(16);\n$key = hash_pbkdf2('${sha}', $password, $salt, ${a}, 0, true);\n$fits = hash_equals($key, hash_pbkdf2('${sha}', $typed, $salt, ${a}, 0, true));` },
				{ name: 'Node.js', text: `import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';\n\nconst salt = randomBytes(16);\nconst key = pbkdf2Sync(password, salt, ${a}, ${size}, '${sha}');\nconst fits = timingSafeEqual(key, pbkdf2Sync(typed, salt, ${a}, ${size}, '${sha}'));` },
				{ name: 'Python', text: `import hashlib, hmac, os\n\nsalt = os.urandom(16)\nkey = hashlib.pbkdf2_hmac('${sha}', password.encode(), salt, ${a})\nfits = hmac.compare_digest(key, hashlib.pbkdf2_hmac('${sha}', typed.encode(), salt, ${a}))` }
			];
		case 'shacrypt':
			return [];
	}
}

/** Where a .htpasswd file belongs. `lines` are only needed where a server has them in its own settings. */
export const inServer = (lines: string[]): Snippet[] => [
	{ name: 'Apache', text: `AuthType Basic\nAuthName "Private"\nAuthUserFile "/etc/apache2/.htpasswd"\nRequire valid-user` },
	{ name: 'Nginx', text: `# Nginx lets the system check bcrypt, which Linux can since about 2021.\nauth_basic "Private";\nauth_basic_user_file /etc/nginx/.htpasswd;` },
	{ name: 'Caddy', text: `basic_auth {\n${lines.map((line) => `    ${line.replace(':', ' ')}`).join('\n')}\n}` }
];
/** A line for somebody who signs in on Linux. */
export const inLinux = (user: string, hash: string): Snippet[] => [
	{ name: 'Terminal', text: `echo '${user}:${hash}' | sudo chpasswd -e` },
	{ name: 'Ansible', text: `- ansible.builtin.user:\n    name: ${user}\n    password: '${hash}'` },
	{ name: 'cloud-init', text: `users:\n  - name: ${user}\n    lock_passwd: false\n    passwd: '${hash}'` }
];
/** What a colon would end, and what these files can't hold. */
export const USER = /^[^\s:'"\\$]{1,64}$/;
