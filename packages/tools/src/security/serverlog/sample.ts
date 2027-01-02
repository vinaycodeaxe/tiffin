/**
 * Two logs of a small web server that doesn't exist, made when somebody asks for them. Visitors read pages while a
 * stranger looks for secret files, finds a backup, and guesses a password. Every address is one of those kept free for
 * examples. Words that antivirus programs look for have a dot in the middle until then.
 */
const plain = (text: string) => text.replaceAll('·', '');
const DAY = Date.UTC(2026, 10, 16);
const MONTH = 'Nov';
const two = (n: number) => String(n).padStart(2, '0');

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const AGENTS = [
	CHROME,
	CHROME,
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
	'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0',
	'Mozilla/5.0 (Linux; Android 16; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0'
];
const PAGES: [path: string, size: number][] = [
	['/', 8412],
	['/', 8412],
	['/products', 15_230],
	['/products/lamp', 9120],
	['/products/desk', 9340],
	['/opening-hours', 4200],
	['/contact', 3900],
	['/style.css', 6120],
	['/logo.svg', 2210],
	['/search?q=lamp', 7020]
];
const STRANGER = '203.0.113.50';
const LOOKER = '203.0.113.99';

/** Looks random and is the same every time. */
function dice(seed: number): (n: number) => number {
	return (n) => {
		seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
		return (seed >>> 8) % n;
	};
}

export function sampleLogs(): { name: string; blob: Blob }[] {
	const random = dice(2026);
	const web: [time: number, line: string][] = [];
	const ask = (time: number, from: string, request: string, status: number, size: number, agent: string) => {
		const t = new Date(time);
		web.push([time, `${from} - - [${two(t.getUTCDate())}/${MONTH}/2026:${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())} +0000] "${plain(request)} HTTP/1.1" ${status} ${size} "-" "${plain(agent)}"`]);
	};
	const at = (clock: string) => DAY + Date.parse(`1970-01-01T${clock}Z`);
	for (let i = 0; i < 420; i++) {
		const [path, size] = PAGES[random(PAGES.length)]!;
		const visitor = random(38);
		// Most people come during the day.
		const time = DAY + (7 * 3600 + random(12 * 3600) + (random(5) ? 0 : random(4 * 3600))) * 1000;
		ask(time, visitor % 7 ? `198.51.100.${20 + visitor}` : `2001:db8:4::${visitor + 1}`, `GET ${path}`, random(30) ? 200 : 304, size, AGENTS[visitor % AGENTS.length]!);
	}
	for (let i = 0; i < 9; i++) ask(DAY + (8 * 3600 + random(36_000)) * 1000, `198.51.100.${20 + random(38)}`, 'GET /old-catalogue.pdf', 404, 512, CHROME);
	for (let i = 0; i < 26; i++) ask(DAY + i * 3_300_000 + random(600_000), '198.51.100.200', `GET ${PAGES[i % PAGES.length]![0]}`, 200, 8412, 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
	for (let i = 0; i < 14; i++) ask(DAY + i * 6_000_000 + random(900_000), '198.51.100.201', `GET ${PAGES[(i * 3) % PAGES.length]![0]}`, 200, 9120, 'Mozilla/5.0 (compatible; GPTBot/1.3; +https://openai.com/gptbot)');
	for (let i = 0; i < 22; i++) ask(at('15:20:00') + i * 7000, `198.51.100.${20 + random(38)}`, 'GET /products', 500, 290, CHROME);
	const secrets = ['/.e·nv', '/.g·it/config', '/wp-log·in.php', '/.a·ws/cred·entials', '/back·up.sql', '/phpmy·admin/', '/config.php.bak', '/server-status', '/id_r·sa', '/info.php'];
	secrets.forEach((path, i) => ask(at('11:40:12') + i * 900, STRANGER, `GET ${path}`, 404, 512, CHROME));
	ask(at('11:40:22'), STRANGER, 'GET /back·up.zip', 200, 48_213_077, CHROME);
	ask(at('11:41:03'), STRANGER, "GET /products?id=1%27%20o·r%20%271%27=%271", 500, 290, CHROME);
	ask(at('11:41:20'), STRANGER, 'GET /download?file=../../../e·tc/pass·wd', 403, 320, CHROME);
	for (let i = 0; i < 48; i++) ask(at('11:45:00') + i * 2300, STRANGER, 'POST /sign-in', 401, 640, CHROME);
	secrets.slice(0, 6).forEach((path, i) => ask(at('03:12:40') + i * 200, LOOKER, `GET ${path}`, 404, 512, 'Mozilla/5.0 zg·rab/0.x'));
	web.sort((a, b) => a[0] - b[0]);

	const ssh: [time: number, line: string][] = [];
	const say = (time: number, program: string, message: string) => {
		const t = new Date(time);
		ssh.push([time, `${MONTH} ${String(t.getUTCDate()).padStart(2)} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())} web1 ${program}: ${message}`]);
	};
	for (let hour = 0; hour < 24; hour++) say(DAY + hour * 3_600_000 + 61_000, 'CRON[4120]', 'pam_unix(cron:session): session opened for user root(uid=0) by (uid=0)');
	for (const clock of ['07:58:10', '13:04:55']) say(at(clock), 'sshd[5120]', 'Accepted publickey for anna from 198.51.100.23 port 50122 ssh2: ED25519 SHA256:8r3ExampleOnlyExampleOnlyExampleOnlyExampleO');
	const names = ['root', 'root', 'root', 'admin', 'ubuntu', 'test', 'git', 'oracle', 'backup'];
	let port = 40_000;
	const fail = (time: number, from: string, name: string) => {
		const unknown = !['root', 'backup'].includes(name);
		if (unknown) say(time, 'sshd[6001]', `Invalid user ${name} from ${from} port ${port}`);
		say(time + 1200, 'sshd[6001]', `Failed password for ${unknown ? 'invalid user ' : ''}${name} from ${from} port ${port++} ssh2`);
	};
	for (let i = 0; i < 64; i++) fail(DAY + (i * 1300 + random(900)) * 1000, `198.51.100.${210 + (i % 3)}`, names[random(names.length - 1)]!);
	for (let i = 0; i < 41; i++) fail(at('11:52:00') + i * 4100, STRANGER, i % 4 ? 'backup' : 'root');
	say(at('11:55:20'), 'sshd[6044]', `Accepted password for backup from ${STRANGER} port ${port} ssh2`);
	say(at('11:55:21'), 'sshd[6044]', 'pam_unix(sshd:session): session opened for user backup(uid=1003) by backup(uid=0)');
	ssh.sort((a, b) => a[0] - b[0]);
	const text = (lines: [number, string][], ...more: string[]) => new File([lines.map(([, line]) => `${line}\n`).join(''), ...more], 'sample.log', { type: 'text/plain', lastModified: DAY + 86_400_000 });
	return [
		{ name: 'access.log', blob: text(web, '*** log rotated ***\n') },
		{ name: 'auth.log', blob: text(ssh) }
	];
}
