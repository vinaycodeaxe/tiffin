import { execFileSync } from 'node:child_process';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, openAsBlob, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderMessage } from '@tiffin/core';
import { zipSync, type Zippable } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { masked } from '../src/security/leaks/collect';
import { isSkippedFile, isSkippedFolder, textOf } from '../src/security/leaks/files';
import { writeReport } from '../src/security/leaks/report';
import { listTree, scanTree, zipTree, type Entry, type Tree } from '../src/security/leaks/run';
import { sampleProject } from '../src/security/leaks/sample';
import { findLeaks } from '../src/security/leaks/scan';
import { nameKind, passwordWeight } from '../src/security/leaks/values';
import { WordSearch } from '../src/security/leaks/words';

const bytes = (text: string) => new TextEncoder().encode(text);
const SMALL = 'abcdefghijklmnopqrstuvwxyz';
const MIXED = `${SMALL}${SMALL.toUpperCase()}0123456789`;
/** Random-looking signs, the same each time. Keys are put together here, so that no scanner stumbles over this file. */
function signs(count: number, from = MIXED, seed = 77): string {
	let text = '';
	for (let i = 0; i < count; i++) text += from[((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % from.length];
	return text;
}
const HEX = '0123456789abcdef';
const find = (text: string, path = 'notes.txt') => findLeaks(bytes(text), path).map((l) => ({ ...l, title: renderMessage(l.title), value: new TextDecoder().decode(bytes(text).subarray(l.start, l.end)) }));
const one = (text: string, path?: string) => {
	const found = find(text, path);
	expect(found.length, text).toBe(1);
	return found[0]!;
};

describe('what services put in their keys', () => {
	const KEYS: [rule: string, title: string, key: string][] = [
		['github-pat', 'GitHub', `${['ghp', ''].join('_')}${signs(36)}`],
		['github-fine-grained-pat', 'GitHub', `${['github', 'pat', ''].join('_')}${signs(82)}`],
		['gitlab-pat', 'GitLab', `glpat-${signs(20)}`],
		['aws-access-token', 'Amazon Web Services', `AKIA${signs(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`],
		['stripe-access-token', 'Stripe', `${['rk', 'live', ''].join('_')}${signs(40)}`],
		['slack-bot-token', 'Slack', `xoxb-${signs(12, '123456789')}-${signs(12, '123456789', 5)}-${signs(24)}`],
		['gcp-api-key', 'Google Cloud', `AIza${signs(35)}`],
		['openai-api-key', 'OpenAI', `sk-proj-${signs(74)}T3BlbkFJ${signs(74, MIXED, 3)}`],
		['anthropic-api-key', 'Anthropic', `sk-ant-api03-${signs(93)}AA`],
		['npm-access-token', 'npm', `${['npm', ''].join('_')}${signs(36)}`],
		['huggingface-access-token', 'Hugging Face', `${['hf', ''].join('_')}${signs(34, SMALL + SMALL.toUpperCase())}`],
		['doppler-api-token', 'Doppler', `dp.pt.${signs(43)}`],
		['hashicorp-tf-api-token', 'HashiCorp Terraform', `${signs(14)}.atlasv1.${signs(67)}`]
	];
	it('finds them wherever they stand', () => {
		for (const [rule, title, key] of KEYS)
			for (const text of [key, `const t = '${key}';`, `{"a":"${key}","b":1}`, `X=${key}\n`, `https://a.example/?k=${key}&b=1`, `<b>${key}</b>`, `see ${key}.`]) expect(one(text), text).toMatchObject({ rule, title, weight: 3, value: key });
		for (const text of [`x${KEYS[3]![2]}`, `${KEYS[3]![2]}Z`, `task_${KEYS[4]![2]}`, `${KEYS[7]![2]}a`]) expect(find(text), text).toEqual([]);
	});

	it('knows a service by the name beside a value', () => {
		const key = signs(32, HEX);
		for (const text of [`DATADOG_API_KEY=${key}`, `datadog: "${key}"`, `"datadogApiKey" : "${key}"`]) expect(one(text)).toMatchObject({ rule: 'datadog-api-key', title: 'Datadog', weight: 2, value: key });
		// The name can be some lines above.
		expect(one(`deepgram:\n  region: eu\n  api_key: ${signs(40, HEX)}\n`, 'a.yml')).toMatchObject({ title: 'Deepgram' });
		expect(one(`aws_secret_access_key = ${signs(40)}`)).toMatchObject({ rule: 'aws-secret-access-key', weight: 3 });
	});

	it('says when a key is only for tests', () => {
		expect(one(`${['sk', 'test', ''].join('_')}${signs(24)}`)).toMatchObject({ weight: 1, note: expect.stringContaining('for tests') });
	});

	it('leaves out examples', () => {
		for (const text of [`AKIA${'IOSFODNN7'}EXAMPLE`, `ghp_${'x'.repeat(36)}`, `${['sk', 'live', ''].join('_')}your_key_here_1234567890`, `glpat-${'abcdefghij1234567890'}`, `AIza${'0'.repeat(35)}`]) expect(find(text), text).toEqual([]);
	});
});

describe('names with a value', () => {
	it('finds passwords and keys as programs and settings write them', () => {
		const key = signs(40);
		const files: [text: string, path: string, value: string][] = [
			['password = "Mango#4711"', 'a.py', 'Mango#4711'], ["'password' => 'Mango#4711',", 'a.php', 'Mango#4711'], ['DB_PASSWORD=Mango#4711', '.env', 'Mango#4711'], ['password: Mango#4711', 'a.yml', 'Mango#4711'],
			['String password = "Mango#4711";', 'A.java', 'Mango#4711'], ['const password: string = "Mango#4711"', 'a.ts', 'Mango#4711'], ["define('DB_PASSWORD', 'Mango#4711');", 'a.php', 'Mango#4711'], ['<password>Mango#4711</password>', 'a.xml', 'Mango#4711'],
			['<add key="DbPassword" value="Mango#4711" />', 'a.config', 'Mango#4711'], ['- name: DB_PASSWORD\n  value: Mango#4711\n', 'a.yaml', 'Mango#4711'], ['{"name": "DB_PASSWORD", "value": "Mango#4711"}', 'a.json', 'Mango#4711'], ['mysql --password Mango#4711 shop', 'a.sh', 'Mango#4711'],
			['password = "Grüße#4711"', 'a.py', 'Grüße#4711'], [`api_key = "${key}"`, 'a.rb', key], [`Authorization: Bearer ${key}`, 'a.http', key], [`app.secret_key = b'${key}'`, 'a.py', key], [`"auth": "${btoa('shop:Mango#4711')}"`, 'config.json', btoa('shop:Mango#4711')],
			[`curl -u shop:Mango#4711 https://a.example`, 'a.sh', 'Mango#4711'], [`Authorization: Basic ${btoa('shop:Mango#4711')}`, 'a.txt', btoa('shop:Mango#4711')]
		];
		for (const [text, path, value] of files) expect(one(text, path), text).toMatchObject({ value, weight: 2 });
		expect(one('password: admin123', 'a.yml')).toMatchObject({ weight: 1 });
	});

	it('finds passwords inside of connection strings, in programs too', () => {
		const word = 'Kx7!mQ2(pL)z9w';
		for (const [text, path] of [
			[`{"Default": "Server=db.shop.net;User Id=sa;Password=${word};"}`, 'appsettings.json'], [`var c = new SqlConnection("Server=db.shop.net;Pwd=${word}");`, 'Db.cs'], [`conn = 'Driver={ODBC};Uid=sa;Pwd=${word};'`, 'db.py'],
			[`DriverManager.getConnection("jdbc:mysql://db.shop.net/shop?user=sa&password=${word}&ssl=true")`, 'Db.java'], [`<add connectionString="Server=db.shop.net;Password=${word};Encrypt=true" />`, 'web.config']
		] as const) expect(one(text, path), text).toMatchObject({ value: word, weight: 2 });
		for (const text of ['"Server=a;Password={password};"', "'Password=' + pass + ';'", '"Password=%s;"', '`?password=${password}`', '"Password=$pwd;Timeout=5"', "// don't: password=config.value;", '"input[type=password]=required1"']) expect(find(text, 'a.js'), text).toEqual([]);
	});

	it('reads a password with all kinds of signs to its end', () => {
		for (const path of ['.env', 'a.yml', 'a.ini', '']) {
			let whole = 0;
			for (let i = 0; i < 300; i++) {
				const word = signs(20, `${MIXED}!"#$%&'()*+,-./:;<=>?@[]^_{|}~`, 1000 + i * 7919);
				if (find(path.endsWith('yml') ? `db:\n  password: ${word}\n` : `DB_PASSWORD=${word}\n`, path).some((l) => l.value === word.replace(/[;,]$/, ''))) whole++;
			}
			expect(whole, path).toBeGreaterThan(265);
		}
		expect(one('password = K7(m2Q)x9!Lp4z ; for the shop', 'a.ini').value).toBe('K7(m2Q)x9!Lp4z');
		for (const text of ['APP_NAME=Laravel1\n# DB_PASSWORD=\n\nSESSION_DRIVER=database', "password = 'md5$zjIiKM8EiyfX$a59a82cf344546e7bc09cb5f'", 'PASSWORD=$(pass show db1)', 'password=form["pw1"]', 'password = get_pass(7)', 'password: <your_Passw0rd>', 'PASSWORD=${PW:-none(1)}']) expect(find(text, 'a.sh'), text).toEqual([]);
	});

	it('finds the keys that Django and WordPress make for themselves', () => {
		let [django, wordpress] = [0, 0];
		for (let i = 0; i < 300; i++) {
			const key = signs(50, `${SMALL}0123456789!@#$%^&*(-_=+)`, 50 + i * 104_729);
			django += find(`SECRET_KEY = 'django-insecure-${key}'\nSECRET_KEY = '${key}'`, 'settings.py').length;
			const salt = signs(64, `${MIXED}!@#$%^&*()-_ []{}<>~\`+=,.;:/?|`, 50 + i * 104_729);
			wordpress += find(`define('AUTH_KEY',         '${salt}');\ndefine( 'NONCE_SALT', '${salt}x' );`, 'wp-config.php').length;
		}
		expect([django > 595, wordpress > 595], `${django} ${wordpress}`).toEqual([true, true]);
		for (const text of ["define('AUTH_KEY', 'put your unique phrase here');", '"api_key": "Paste a key with 32 letters & digits (found under Settings > API) to go on!"', '"secret": "{{ lookup(\'env\', \'APP_SECRET_2\') | default(\'none\') }}!@#"', '"key": "ctrl+shift+f12 && !editorReadonly && editorTextFocus && a1"']) expect(find(text, 'a.php'), text).toEqual([]);
	});

	it('isn’t alarmed by programs, labels, templates and examples', () => {
		const key = signs(40);
		for (const [text, path = 'a.js'] of [
			['password = os.environ["DB_PASSWORD"]', 'a.py'], ['const password = form.password2;'], ["password: process.env.DB_PASSWORD || ''"], ['password: ${DB_PASSWORD}', 'a.yml'], ['password={{ vault_password }}', 'a.ini'], ['PASSWORD=$1', 'a.sh'], ['token: !Ref ApiToken', 'a.yml'],
			['"password": "Passwort eingeben"', 'de.json'], ['"password": "パスワードを入力してください。"', 'ja.json'], ['"passwordHint": "At least 8 characters"', 'en.json'], ['password: "user_password"'], ["type: 'password', name: 'password2'"], ['password = "changeme123"'], ['password = "your-password-1"'], ['password="****1234"'],
			['if (password === "Mango#4711") {'], [`publicKey: '${key}'`], [`csrfToken: '${key}'`], [`nextPageToken: "${key}"`], [`primaryKey: '${key}'`], ['"tokenType": "Bearer2000Abc"'], ['"key": "Ctrl+Shift+F12"'], [`integrity="sha512-${key}"`, 'a.html'], ['keyboard = "QWERTZ_2024_Layout"'], ['password_hash = "$2b$12$abcdefghijklmnopqrstuv"'], ['secret: "projects/1/secrets/db-pass/versions/2"'],
			["PASSWORD_HASHERS = ['django.contrib.auth.hashers.PBKDF2PasswordHasher', 'django.contrib.auth.hashers.Argon2PasswordHasher']", 'a.py'], ['function f(x: Promise<Token>): string { return "a1b2c3d4e5f6a7b8"; }'], ['password: "1f7b169c-846f-218a-b552-fa82fbf86758"'], ['"cipherPassword": "AES-256-CBC"'], ['"generate-password": "~1.7.1"', 'package.json'], ['mongodb://<username>:<password>@cluster.example/app', 'a.txt']
		] as [string, string?][]) expect(find(text, path), text).toEqual([]);
	});

	it('takes values in tests and documentation less seriously', () => {
		expect(one('password = "Mango#4711"', 'tests/login.py').weight).toBe(1);
		expect(one('password = "Mango#4711"', 'docs/setup.md').weight).toBe(1);
		expect(find('password = "summer12"', 'tests/login.py')).toEqual([]);
	});

	it('reads names as words', () => {
		expect(['DB_PASSWORD', 'dbPwd', 'smtp.pass'].map(nameKind)).toEqual(['password', 'password', 'password']);
		expect(['clientSecret', 'X-Api-Key', 'JWT_SALT', 'creds', 'encryption_key', 'LOGGED_IN_KEY', 'NONCE_KEY'].map(nameKind)).toEqual(Array(7).fill('key'));
		expect(['tokenType', 'apiKeyId', 'passwordField', 'monkey', 'secretary', 'keyboard', 'PASSWORD_MIN_LENGTH', 'csp_nonce'].map(nameKind)).toEqual(Array(8).fill(null));
		expect(passwordWeight('password', 'correcthorsebattery')).toBe(0);
	});

	it('keeps quiet about a line that says so', () => {
		const line = `token = "${signs(40)}"`;
		expect(find(`${line} # gitleaks:allow`)).toEqual([]);
		expect(find(`${line} // pragma: allowlist secret\n${line}`)).toHaveLength(1);
	});
});

describe('keys and tokens that have a form of their own', () => {
	const pem = (passphrase?: string) => generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem', ...(passphrase && { cipher: 'aes-256-cbc', passphrase }) } }).privateKey;

	it('finds private keys, and says when one has a passphrase', () => {
		const key = pem();
		expect(one(key)).toMatchObject({ rule: 'private-key', weight: 3, value: key.trimEnd() });
		expect(one(`{"type":"service_account","private_key":${JSON.stringify(key)},"client_x509_cert_url":"https://a"}`)).toMatchObject({ rule: 'private-key', title: 'Google Cloud' });
		expect(one(pem('mango'))).toMatchObject({ weight: 1, note: expect.stringContaining('passphrase') });
		const ssh = (cipher: string) => `-----BEGIN OPENSSH PRIVATE KEY-----\n${btoa(`openssh-key-v1\0\0\0\0${String.fromCharCode(cipher.length)}${cipher}${signs(300)}`).replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
		expect([one(ssh('none')).weight, one(ssh('aes256-ctr')).weight]).toEqual([3, 1]);
		for (const text of ['-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----', `-----BEGIN PUBLIC KEY-----\n${signs(300)}\n-----END PUBLIC KEY-----`, '-----BEGIN PRIVATE KEY-----']) expect(find(text), text).toEqual([]);
	});

	it('finds a private key that’s commented out, and isn’t kept busy by text about one', () => {
		const key = pem();
		for (const sign of ['# ', ' * ', '// ', '-', '+ ', '> ']) expect(one(key.trim().replace(/^/gm, sign)), sign).toMatchObject({ rule: 'private-key', weight: 3 });
		const ssh = `-----BEGIN OPENSSH PRIVATE KEY-----\n${btoa(`openssh-key-v1\0\0\0\0\x04none\0\0\0\x04none${signs(300)}`).replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----`;
		expect(one(ssh.replace(/^/gm, '//')).weight).toBe(3);
		const locked = `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,${signs(32, HEX)}\n\n${signs(900).replace(/.{64}/g, '$&\n')}\n-----END RSA PRIVATE KEY-----`;
		expect(one(locked)).toMatchObject({ weight: 1, note: expect.stringContaining('passphrase') });
		const texts = Array.from({ length: 500 }, (_, i) => `"save${i}": "Save"`).join(',\n');
		for (const text of [`{"a": "Starts with -----BEGIN PRIVATE KEY-----",\n${texts},\n"b": "Ends with -----END PRIVATE KEY-----"}`, '-----BEGIN PRIVATE KEY----- and then all the lines of the key that somebody gave you with nothing left out -----END PRIVATE KEY-----']) expect(find(text, 'en.json')).toEqual([]);
	}, 20_000);

	it('reads what a token says', () => {
		const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
		const jwt = (claims: object) => {
			const head = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}`;
			return `${head}.${createHmac('sha256', 'x').update(head).digest('base64url')}`;
		};
		expect(one(`a ${jwt({ sub: 'u-77', role: 'admin' })} b`)).toMatchObject({ rule: 'jwt', weight: 2 });
		const old = one(jwt({ sub: 'u-77', exp: 1_600_000_000 }));
		expect([old.weight, renderMessage(old.note!)]).toEqual([1, 'It was good until 2020-09-13.']);
		expect(one(jwt({ iss: 'supabase', ref: 'abc', role: 'service_role' }))).toMatchObject({ title: 'Supabase', weight: 3 });
		for (const claims of [{ iss: 'supabase', role: 'anon' }, { sub: '1234567890', name: 'John Doe', iat: 1516239022 }]) expect(find(jwt(claims))).toEqual([]);
		for (const exp of [-1e15, 0, 1e300]) expect(one(jwt({ sub: 'u-77', exp }))).not.toHaveProperty('note');
	});

	it('finds passwords in addresses', () => {
		expect(one(`DATABASE_URL=postgres://shop:${signs(20)}@db.shop-hosting.net:5432/shop`)).toMatchObject({ rule: 'generic-credential-uri', weight: 3, value: signs(20), name: 'postgres://db.shop-hosting.net' });
		expect(one('redis://:Mango4711@localhost:6379').weight).toBe(1);
		const word = signs(12);
		for (const [user, host] of [['anna%40shop.net', 'smtp.shop.net:587'], ['shop', 'server.shop.net'], ['shop', 'host.shop.net/db']]) expect(one(`smtp://${user}:${word}@${host}`), host).toMatchObject({ value: word, weight: 3 });
		// Also in a log with very many others before it.
		expect(find(`${'GET https://a.example/b\n'.repeat(60_000)}smtp://shop:${word}@mail.shop.net`)).toHaveLength(1);
		for (const text of ['postgres://%USER%:%PASS1%@db.shop.net/a', `https://me:${word}@host/a`, `https://me:${word}@server.com/a`, 'postgres://user:password@localhost/db', 'https://user:pass@example.com', 'postgres://$USER:$PASS@host/db', 'http://a.b.net/x:y@z', 'mysql://root:root@db.b.net', 'git clone https://github.com/a/b']) expect(find(text), text).toEqual([]);
	});

	it('reads the Base64 in a Secret for Kubernetes', () => {
		const yaml = `apiVersion: v1\nkind: Secret\nmetadata:\n  name: db\ndata:\n  # from the vault\n  username: ${btoa('shop')}\n  password: ${btoa('Mango#4711')}\n  tls.key: ${btoa(signs(60))}\n---\nkind: ConfigMap\ndata:\n  password_hint: ${btoa('Mango#4711')}\n`;
		expect(find(yaml, 'a.yaml').map((l) => l.name)).toEqual(['password', 'tls.key']);
	});
});

describe('files', () => {
	it('searches for many words at once', () => {
		const words = ['he', 'she', 'hers', 'his', '_key'];
		const found: string[] = [];
		new WordSearch(words).search(bytes('uSHErs API_KEY'), (word, at) => found.push(`${words[word]} ${at}`));
		expect(found).toEqual(['she 1', 'he 2', 'hers 2', '_key 10']);
	});

	it('leaves out packages, lock files and what has no text', () => {
		expect(['node_modules', 'site-packages', '.venv'].every((n) => isSkippedFolder(n))).toBe(true);
		expect(['src', 'vendor', 'build', '.github'].some((n) => isSkippedFolder(n))).toBe(false);
		expect(isSkippedFolder('ruby', 'a/vendor/ruby')).toBe(true);
		expect(['a/package-lock.json', 'go.sum', 'logo.png', 'a.min.woff2', 'uv.lock'].every(isSkippedFile)).toBe(true);
		expect(['.env', 'a.json', 'Dockerfile', 'id_rsa', 'lock.js', 'a.sql'].some(isSkippedFile)).toBe(false);
		expect(textOf(Uint8Array.of(65, 0, 66))).toBeNull();
		const utf16 = new Uint8Array([0xff, 0xfe, ...[...'password=Mango#4711'].flatMap((c) => [c.charCodeAt(0), 0])]);
		expect(findLeaks(textOf(utf16)!, 'a.reg')).toHaveLength(1);
	});

	const all = { history: true, stopped: () => false, progress: () => undefined };
	const entry = (path: string, data: string | Uint8Array<ArrayBuffer>): Entry => ({ path, open: async () => (typeof data === 'string' ? bytes(data) : new Blob([data])) });

	it('reads settings in folders that are left out otherwise', async () => {
		const text = 'password=Mango#4711';
		const { secrets, skipped } = await scanTree(listTree([entry('a/.m2/settings.xml', '<password>Mango#4711</password>'), entry('a/.gradle/gradle.properties', text), entry('a/.cargo/credentials.toml', `token = "${signs(40)}"`), entry('a/.gradle/caches/x.txt', text), entry('a/node_modules/.m2/settings.xml', text)]), all);
		expect([secrets.flatMap((s) => s.places.map((p) => p.path)).sort(), skipped]).toEqual([['a/.cargo/credentials.toml', 'a/.gradle/gradle.properties', 'a/.m2/settings.xml'], 2]);
	});

	it('takes a project seriously, whatever its folder is called', async () => {
		const weights = async (...paths: string[]) => (await scanTree(listTree(paths.map((p, i) => entry(p, `password = "Mango#47${i}1"`))), all)).secrets.map((s) => s.weight);
		expect(await weights('demo/src/app.py', 'demo/src/b.py')).toEqual([2, 2]);
		expect(await weights('demo/src/app.py', 'demo/tests/b.py')).toEqual([2, 1]);
		// Without a folder that holds all of them, this is one of the project's own.
		expect(await weights('src/app.py', 'demo/b.py')).toEqual([2, 1]);
	});

	it('puts the same key together and masks the others in its line', async () => {
		const key = `glpat-${signs(20)}`;
		const { secrets, files, skipped } = await scanTree(listTree([entry('a/b.js', `x\nconst a = '${key}', password = 'Mango#4711';\n`), entry('a/c.js', `// ${key}`), entry('a/node_modules/d.js', key), entry('a/yarn.lock', key)]), all);
		expect([secrets.length, files, skipped]).toEqual([2, 2, 2]);
		expect(secrets[0]).toMatchObject({ value: key, count: 2, places: [{ path: 'a/b.js', line: 2, before: "const a = '", after: "', password = '•••••';" }, { path: 'a/c.js', line: 1 }] });
	});

	it('reads a large file in parts, and finds a key where two of them meet', async () => {
		const line = 'nothing to see here, move along\n';
		const key = `glpat-${signs(20)}`;
		const before = line.repeat(Math.floor((16 * 1024 * 1024 - 40) / line.length));
		const lines = before.length / line.length;
		const { secrets } = await scanTree(listTree([entry('big.log', bytes(`${before}${key}\n${line.repeat(50_000)}${key.replace('glpat-', 'glrt-')}\n`))]), all);
		expect(secrets.map((s) => [s.places[0]!.line, s.count])).toEqual([[lines + 1, 1], [lines + 50_002, 1]]);
	});

	it('finds a name and its value on both sides of a border', async () => {
		const MB = 1024 * 1024;
		for (const at of [16 * MB - 65_536, 16 * MB - 131_072, 16 * MB]) {
			const data = new Uint8Array(17 * MB).fill(10);
			data.set(bytes('DB_PASSWORD=Mango#4711'), at - 12);
			const { secrets } = await scanTree(listTree([entry('a.env', data)]), all);
			expect(secrets.map((s) => [s.value, s.count, s.places[0]!.line, s.places[0]!.before])).toEqual([['Mango#4711', 1, at - 11, 'DB_PASSWORD=']]);
		}
	}, 30_000);

	it('reads all of a large file in UTF-16', async () => {
		const line = 'nothing to see here, 日本語\n';
		const text = `${line.repeat(400_000)}password=Mango#4711\n${line.repeat(9000)}password=Grüße#4711\n`;
		for (const big of [false, true]) {
			const data = new Uint8Array(text.length * 2 + 2);
			const view = new DataView(data.buffer);
			view.setUint16(0, 0xfeff, !big);
			for (let i = 0; i < text.length; i++) view.setUint16(i * 2 + 2, text.charCodeAt(i), !big);
			const { secrets, files } = await scanTree(listTree([entry('dump.sql', data)]), all);
			expect([files, secrets.map((s) => [s.value, s.count, s.places[0]!.line])]).toEqual([1, [['Mango#4711', 1, 400_001], ['Grüße#4711', 1, 409_002]]]);
		}
	}, 30_000);

	it('unpacks only a few megabytes of a ZIP at a time', async () => {
		const files: Zippable = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${i}.log`, new Uint8Array(8 * 1024 * 1024).fill(10)]));
		const tree = (await zipTree(new Blob([zipSync(files, { level: 1 }) as Uint8Array<ArrayBuffer>])))!;
		let most = 0;
		let open = 0;
		const entries = [...(tree.entries() as Iterable<Entry>)].map((e) => ({ ...e, open: async () => ((most = Math.max(most, ++open)), e.open()) }));
		const result = await scanTree({ ...tree, entries: () => entries }, { ...all, progress: () => (open = 0) });
		expect([result.files, most < 30]).toEqual([40, true]);
	}, 30_000);

	it('stops when it’s told to, and says what it has', async () => {
		let n = 0;
		const result = await scanTree(listTree(Array.from({ length: 500 }, (_, i) => entry(`${i}.js`, `a = 'glpat-${signs(20, MIXED, i + 1)}'`))), { ...all, stopped: () => ++n > 300 });
		expect(result.stopped).toBe(true);
		expect(result.files).toBeGreaterThan(50);
		expect(result.files).toBeLessThan(500);
		expect(result.secrets.length).toBe(result.files);
	});

	it('goes on when a file can’t be read, and ends whatever a file holds', async () => {
		const tree: Tree = listTree([{ path: 'gone.js', open: () => Promise.reject(new Error('NotFoundError')) }, entry('a.js', `'glpat-${signs(20)}'`)]);
		expect(await scanTree(tree, all)).toMatchObject({ unread: 1, files: 1, secrets: [{}] });
		const fill = (text: string) => text.repeat(Math.ceil(150_000 / text.length));
		for (const text of ['password="', '-----BEGIN PRIVATE KEY-----', 'kind: Secret\ndata:\n a: b\n', 'xoxd-', 'curl -u ', 'influxdb token ', 'a://b:c', "pwd='secret=`token=\"", '\\', '\0']) expect(findLeaks(bytes(fill(text)), 'a.txt').length, text).toBeGreaterThanOrEqual(0);
	});

	it('writes reports without any secret', async () => {
		const { secrets } = await scanTree(listTree([...(await sampleProject()), entry('=cmd|a.js', `password = "Mango#4711"`), entry('key.pem', `-----BEGIN PRIVATE KEY-----\n${signs(400)}\n-----END PRIVATE KEY-----`), entry('b.p12', 'x')]), all);
		expect(secrets.length).toBe(9);
		for (const kind of ['csv', 'json', 'sarif'] as const) {
			const text = writeReport(secrets, kind);
			for (const { value } of secrets) if (value) expect(text, kind).not.toContain(value.startsWith('---') ? value.slice(28, 60) : value);
		}
		expect(writeReport(secrets, 'csv')).toMatch(/,'=cmd\|a\.js,1,/);
		const sarif = JSON.parse(writeReport(secrets, 'sarif'));
		expect(sarif.runs[0].results.map((r: { ruleIndex: number; ruleId: string }) => sarif.runs[0].tool.driver.rules[r.ruleIndex].id === r.ruleId)).not.toContain(false);
		const service = { rule: 'stripe-access-token', value: `${['sk', 'live', ''].join('_')}${signs(24)}` };
		expect(masked(service)).toBe('sk_live_•••••');
		// A password can be made of words, which its start would give away.
		for (const rule of ['generic-password', 'generic-credential-uri', 'curl-auth-user', 'kubernetes-secret-yaml', 'generic-api-key']) expect(masked({ rule, value: 'tiger-mango-river-stone-4711' }), rule).not.toMatch(/tiger|mango/);
	});
});

/** Git 3 stores references in tables and numbers objects with SHA-256. Older versions can't make that, but then there's nothing to read either. */
const NEW = ['--ref-format=reftable', '--object-format=sha256'];
const canNew = (() => {
	const folder = mkdtempSync(join(tmpdir(), 'leaks-'));
	try {
		execFileSync('git', ['init', '-q', ...NEW, folder], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	} finally {
		rmSync(folder, { recursive: true });
	}
})();

describe.each([['as all Git versions read it', []], ...(canNew ? [['as Git 3 makes it', NEW] as const] : [])] as [string, string[]][])('the history in .git, %s', (_, form) => {
	const folder = mkdtempSync(join(tmpdir(), 'leaks-'));
	const git = (...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'gc.auto=0', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@a.example', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@a.example', GIT_AUTHOR_DATE: now, GIT_COMMITTER_DATE: now } });
	let now = '2025-01-01T00:00:00Z';
	const key = (n: number) => `glpat-${signs(20, MIXED, n * 31)}`;
	const long = Array.from({ length: 400 }, (_, i) => `line ${i} of a file that is long enough to be packed as a difference`).join('\n');
	const commit = (day: number, files: Record<string, string | null>) => {
		now = `2025-01-${String(day).padStart(2, '0')}T00:00:00Z`;
		for (const [path, text] of Object.entries(files)) {
			if (text === null) rmSync(join(folder, path));
			else writeFileSync(join(folder, path), text);
		}
		git('add', '-A');
		git('commit', '-q', '-m', `day ${day}`);
		return git('rev-parse', 'HEAD').trim();
	};
	let second = '';
	const entries = (from = folder): Entry[] =>
		readdirSync(from, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
			const path = join(e.parentPath, e.name);
			return { path: `shop/${path.slice(from.length + 1).replaceAll('\\', '/')}`, open: () => openAsBlob(path) };
		});
	const all = { history: true, stopped: () => false, progress: () => undefined };

	beforeAll(() => {
		git('init', '-q', '-b', 'main', ...form);
		commit(1, { 'a.txt': long, 'keep.js': `'${key(9)}'` });
		second = commit(2, { 'a.txt': `${long}\n${key(1)}\n` });
		commit(3, { 'a.txt': `${long}\n`, 'logo.png': key(8) });
		git('checkout', '-q', '-b', 'try');
		commit(4, { 'b.txt': `token ${key(2)}` });
		git('checkout', '-q', 'main');
		commit(5, { 'c.txt': key(3) });
		git('tag', '-a', 'v1', '-m', 'one');
		git('reset', '-q', '--hard', 'HEAD~1');
		for (const n of [5, 4]) {
			writeFileSync(join(folder, 'a.txt'), `${long}\n${key(n)}\n`);
			git('stash', '-q');
		}
	}, 60_000);
	afterAll(() => rmSync(folder, { recursive: true }));

	async function check() {
		const { secrets, commits, unread, historyUnread, historyElsewhere } = await scanTree(listTree(entries()), all);
		const where = Object.fromEntries(secrets.map((s) => [s.value, s.places[0]!]));
		expect([unread, historyUnread, historyElsewhere]).toEqual([0, false, 0]);
		expect(commits).toBe(Number(git('rev-list', '--count', '--all', ...git('reflog', 'show', '--format=%H', 'refs/stash').trim().split('\n'))));
		expect(Object.keys(where).sort()).toEqual([1, 2, 3, 4, 5, 9].map(key).sort());
		expect(where[key(1)]).toMatchObject({ path: 'shop/a.txt', line: 401, old: true, commit: { id: second.slice(0, 10), time: Date.UTC(2025, 0, 2) / 1000 } });
		// It's in a file of today too, and since when.
		expect(where[key(9)]).toMatchObject({ path: 'shop/keep.js', commit: { time: Date.UTC(2025, 0, 1) / 1000 } });
		expect(where[key(9)]!.old).toBeUndefined();
	}
	it('finds what was deleted, on other branches, in tags and stashes', check);
	it('reads it again when Git has packed it', async () => {
		git('repack', '-adfq', '--depth=50');
		git('pack-refs', '--all');
		expect(readdirSync(join(folder, '.git/objects/pack')).some((n) => n.endsWith('.idx'))).toBe(true);
		await check();
	});
	it('reads it from a ZIP as well', async () => {
		const files: Zippable = {};
		for (const { path, open } of entries()) files[path] = new Uint8Array(await ((await open()) as Blob).arrayBuffer());
		const tree = (await zipTree(new Blob([zipSync(files) as Uint8Array<ArrayBuffer>])))!;
		expect((await scanTree(tree, all)).secrets).toHaveLength(6);
		expect(await zipTree(new Blob(['PK, but not a ZIP']))).toBeNull();
	});
	it('doesn’t fall over a damaged one', async () => {
		const broken = entries().map((e) => (/\.(?:pack|idx)$/.test(e.path) ? { ...e, open: async () => new Blob([new Uint8Array(3000).fill(255)]) } : e));
		const { secrets, historyUnread } = await scanTree(listTree(broken), all);
		expect(secrets.map((s) => s.value)).toEqual([key(9)]);
		expect(historyUnread).toBe(true);
	});

	const outside = (...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@a.example', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@a.example' } });
	const placed = (from: string, name: string) => entries(from).map((e) => ({ ...e, path: name + e.path.slice(4) }));
	const old = (secrets: { value: string; places: { path: string; old?: boolean }[] }[]) => secrets.filter((s) => s.places[0]!.old).map((s) => s.value).sort();
	const PAST = [1, 2, 3].map(key).sort();
	it('reads a copy without files, and the folder .git by itself', async () => {
		const bare = mkdtempSync(join(tmpdir(), 'leaks-'));
		outside('clone', '-q', '--mirror', folder, join(bare, 'shop.git'));
		const mirror = await scanTree(listTree(placed(bare, 'x').map((e) => ({ ...e, path: e.path.slice(2) }))), all);
		expect(old(mirror.secrets)).toEqual(expect.arrayContaining(PAST));
		expect([mirror.secrets.find((s) => s.value === key(1))!.places[0]!.path, mirror.skipped, mirror.historyUnread]).toEqual(['shop.git/a.txt', 0, false]);
		const alone = await scanTree(listTree(placed(join(folder, '.git'), '.git')), all);
		expect(alone.secrets.find((s) => s.value === key(1))!.places[0]!.path).toBe('a.txt');
		rmSync(bare, { recursive: true });
	});
	it('reads the history of a submodule, and says when it or a part is somewhere else', async () => {
		const other = mkdtempSync(join(tmpdir(), 'leaks-'));
		outside('init', '-q', ...form, join(other, 'main'));
		outside('-C', join(other, 'main'), 'submodule', 'add', '-q', folder, 'libs/shop');
		const main = await scanTree(listTree(placed(join(other, 'main'), 'main')), all);
		expect(main.secrets.find((s) => s.value === key(1))!.places[0]!.path).toBe('main/libs/shop/a.txt');
		expect([main.historyElsewhere, main.historyUnread]).toEqual([0, false]);
		const part = await scanTree(listTree(placed(join(other, 'main/libs/shop'), 'shop')), all);
		expect([part.historyElsewhere, old(part.secrets)]).toEqual([1, []]);
		git('worktree', 'add', '-q', '--detach', join(other, 'tree'));
		expect((await scanTree(listTree(placed(join(other, 'tree'), 'tree')), all)).historyElsewhere).toBe(1);
		git('worktree', 'remove', '--force', join(other, 'tree'));
		outside('clone', '-q', '--depth=1', `file://${folder}`, join(other, 'short'));
		expect((await scanTree(listTree(placed(join(other, 'short'), 'short')), all)).historyUnread).toBe(true);
		outside('init', '-q', ...form, join(other, 'new'));
		expect((await scanTree(listTree(placed(join(other, 'new'), 'new')), all)).historyUnread).toBe(false);
		rmSync(other, { recursive: true });
	}, 60_000);
});

describe('hostile histories', () => {
	const ID = 'ab'.repeat(20);
	/** One packed object that says it's the difference from itself, and an impossible date. */
	function repository(size: number): Entry[] {
		const head = [0x70 | (size & 15) | 128];
		for (let rest = size >> 4; ; rest >>= 7) {
			head.push((rest & 127) | (rest > 127 ? 128 : 0));
			if (rest < 128) break;
		}
		const id = Buffer.from(ID, 'hex');
		const pack = Buffer.concat([Buffer.from('PACK\0\0\0\x02\0\0\0\x01', 'latin1'), Buffer.from(head), id, deflateSync(Buffer.alloc(size)), Buffer.alloc(20)]);
		const index = Buffer.alloc(1032 + 28 + 40);
		index.writeUInt32BE(0xff744f63, 0);
		index.writeUInt32BE(2, 4);
		for (let i = 0xab; i < 256; i++) index.writeUInt32BE(1, 8 + i * 4);
		id.copy(index, 1032);
		index.writeUInt32BE(12, 1056);
		const files = { HEAD: `${ID}\n`, config: '[core]\n', 'objects/pack/pack-1.pack': pack, 'objects/pack/pack-1.idx': index };
		return Object.entries(files).map(([path, data]) => ({ path: `a/.git/${path}`, open: async () => new Blob([data]) }));
	}
	const all = { history: true, stopped: () => false, progress: () => undefined };
	it('don’t fill the memory', async () => {
		const before = process.memoryUsage().arrayBuffers;
		const { unread, commits } = await scanTree(listTree(repository(8 * 1024 * 1024)), all);
		expect([unread, commits]).toEqual([1, 0]);
		expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(400 * 1024 * 1024);
	}, 20_000);
	it('with impossible dates still give a report', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'leaks-'));
		const git = (...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'commit.gpgsign=false', ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@a.example', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@a.example', GIT_AUTHOR_DATE: '@99999999999999 +0000', GIT_COMMITTER_DATE: '@99999999999999 +0000' } });
		git('init', '-q');
		writeFileSync(join(folder, 'a.env'), 'DB_PASSWORD=Mango#4711');
		git('add', '-A');
		git('commit', '-q', '-m', 'one');
		const { secrets } = await scanTree(listTree(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => ({ path: join(e.parentPath, e.name).slice(folder.length + 1).replaceAll('\\', '/'), open: () => openAsBlob(join(e.parentPath, e.name)) }))), all);
		rmSync(folder, { recursive: true });
		expect(secrets.map((s) => !!s.places[0]!.commit)).toEqual([true]);
		for (const kind of ['csv', 'json', 'sarif'] as const) expect(() => writeReport(secrets, kind)).not.toThrow();
	});
});

describe('a ZIP', () => {
	const all = { history: true, stopped: () => false, progress: () => undefined };
	it('with very many files is read to its end, whatever number it gives', async () => {
		const count = 66_000;
		const files: Zippable = Object.fromEntries(Array.from({ length: count }, (_, i) => [`a/${i}.txt`, i === count - 1 ? bytes('password=Mango#4711') : new Uint8Array(0)]));
		const zip = zipSync(files, { level: 0 });
		const view = new DataView(zip.buffer);
		// The old form of its end has 16 bits for the number. Some programs write the last 16 there, and not the larger form.
		const end = zip.length - 22;
		const larger = Number(view.getBigUint64(end - 12, true));
		for (const [to, from] of [[12, 40], [16, 48]] as const) view.setUint32(end + to, Number(view.getBigUint64(larger + from, true)), true);
		for (const at of [8, 10]) view.setUint16(end + at, count % 65_536, true);
		view.setUint32(end - 20, 0, true);
		const { files: read, secrets } = await scanTree((await zipTree(new Blob([zip as Uint8Array<ArrayBuffer>])))!, all);
		expect([read, secrets.length]).toEqual([count, 1]);
	}, 60_000);
	it('can hold a file that’s too large for the memory', async () => {
		const data = new Uint8Array(150 * 1024 * 1024).fill(10);
		data.set(bytes('password=Mango#4711'), data.length - 30);
		const { secrets, unread } = await scanTree((await zipTree(new Blob([zipSync({ 'a/dump.sql': data }, { level: 1 }) as Uint8Array<ArrayBuffer>])))!, all);
		expect([secrets.length, unread]).toEqual([1, 0]);
	}, 60_000);
});
