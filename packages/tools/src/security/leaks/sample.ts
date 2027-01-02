/**
 * A small invented project with the usual mistakes, and a Git history that still has keys somebody took out. Its keys are
 * made up each time from random-looking signs, so that no scanner of other people stumbles over this program's own code.
 */
import { zlibSync } from 'fflate';
import type { Entry } from './run';

const SMALL = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const MIXED = SMALL + SMALL.toUpperCase() + DIGITS;
/** The same signs every time. */
function signs(count: number, from: string, seed: number): string {
	let text = '';
	for (let i = 0; i < count; i++) {
		seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
		text += from[(seed >> 8) % from.length];
	}
	return text;
}
/** What services put in front of their keys, in two parts. */
const key = (start: string[], ...rest: Parameters<typeof signs>) => start.join('_') + signs(...rest);

const bytes = (text: string) => new TextEncoder().encode(text);
const hex = (data: Uint8Array) => [...data].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sampleProject(): Promise<Entry[]> {
	const files: Record<string, string> = {
		'shop/src/payments.js': `import Stripe from 'stripe';\n\n// Takes the payments of the shop.\nconst stripe = new Stripe('${key(['sk', 'live', ''], 24, MIXED, 71)}');\nexport default stripe;\n`,
		'shop/src/mail.js': "export const transport = {\n\thost: 'smtp.shop.example',\n\tuser: 'hello@shop.example',\n\tpassword: process.env.SMTP_PASSWORD\n};\n",
		'shop/.env': `# Settings of the live shop\nPORT=3000\nSMTP_PASSWORD=Mango${signs(3, DIGITS, 5)}!kulfi\nGITHUB_TOKEN=${key(['ghp', ''], 36, MIXED, 23)}\n`,
		'shop/.env.example': 'PORT=3000\nSMTP_PASSWORD=your-password-here\nGITHUB_TOKEN=\n',
		'shop/docker-compose.yml': `services:\n  web:\n    image: shop\n    environment:\n      DATABASE_URL: postgres://shop:${signs(14, MIXED, 41)}@db.shop.test:5432/shop\n`,
		'shop/README.md': '# Shop\n\nCopy `.env.example` to `.env` and fill it in.\n'
	};
	const old = { 'config/aws.js': `module.exports = {\n\taccessKeyId: '${['AK', 'IA'].join('')}${signs(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 90)}',\n\tsecretAccessKey: '${signs(40, MIXED, 12)}'\n};\n` };
	const entries = new Map<string, Blob>(Object.entries(files).map(([path, text]) => [path, new Blob([text])]));
	for (const [path, data] of await history([
		{ time: Date.UTC(2025, 2, 3, 9) / 1000, message: 'First version', files: { 'README.md': '# Shop\n', ...old } },
		{ time: Date.UTC(2025, 2, 4, 15) / 1000, message: 'Take the keys out', files: { 'README.md': '# Shop\n' } }
	])) entries.set(`shop/.git/${path}`, data);
	return [...entries].map(([path, blob]) => ({ path, open: async () => blob }));
}

interface Version {
	time: number;
	message: string;
	files: Record<string, string>;
}
/** The files that Git would write for these commits. */
async function history(versions: Version[]): Promise<Map<string, Blob>> {
	const out = new Map<string, Blob>([['config', new Blob(['[core]\n\trepositoryformatversion = 0\n'])], ['HEAD', new Blob(['ref: refs/heads/main\n'])]]);
	async function add(type: string, data: Uint8Array): Promise<string> {
		const head = bytes(`${type} ${data.length}\0`);
		const all = new Uint8Array(head.length + data.length);
		all.set(head);
		all.set(data, head.length);
		const id = hex(new Uint8Array(await crypto.subtle.digest('SHA-1', all)));
		out.set(`objects/${id.slice(0, 2)}/${id.slice(2)}`, new Blob([zlibSync(all)]));
		return id;
	}
	async function folder(files: Record<string, string>): Promise<string> {
		const inside = new Map<string, Record<string, string> | string>();
		for (const [path, text] of Object.entries(files)) {
			const [name = '', ...rest] = path.split('/');
			if (rest.length) inside.set(name, { ...(inside.get(name) as Record<string, string> | undefined), [rest.join('/')]: text });
			else inside.set(name, text);
		}
		const parts: number[] = [];
		for (const [name, item] of [...inside].sort(([a], [b]) => (a < b ? -1 : 1))) {
			const id = typeof item === 'string' ? await add('blob', bytes(item)) : await folder(item);
			parts.push(...bytes(`${typeof item === 'string' ? '100644' : '40000'} ${name}\0`), ...id.match(/../g)!.map((b) => parseInt(b, 16)));
		}
		return add('tree', Uint8Array.from(parts));
	}
	let parent = '';
	for (const { time, message, files } of versions) {
		const who = `Shop <hello@shop.example> ${time} +0000`;
		parent = await add('commit', bytes(`tree ${await folder(files)}\n${parent && `parent ${parent}\n`}author ${who}\ncommitter ${who}\n\n${message}\n`));
	}
	out.set('refs/heads/main', new Blob([`${parent}\n`]));
	return out;
}
