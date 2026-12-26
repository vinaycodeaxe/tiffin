import { beforeEach, describe, expect, it, vi } from 'vitest';
import { offerTools, type AssistantHost } from './assistant';

const visited: string[] = [];
let blocked = false;
vi.mock('$app/navigation', () => ({
	goto: (url: string) => {
		visited.push(url);
		if (!blocked) location.href = new URL(url, location.href).href;
		return Promise.resolve();
	}
}));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('#lib/i18n/messages.svelte.js', () => ({ language: {}, tr: (text: string) => text }));

interface Registered {
	name: string;
	description?: string;
	inputSchema?: object;
	annotations?: object;
	naturalLanguageProperties?: { description: string; inputSchema: object; annotations: object };
	execute(input?: unknown): Promise<Record<string, unknown>>;
}
interface Found {
	name: string;
	about: string;
	address: string;
	settings: Record<string, string>;
}

async function offered(specified = false) {
	const tools: Registered[] = [];
	const host: AssistantHost = {
		registerTool(tool, { signal }) {
			tools.push(tool as Registered);
			signal.addEventListener('abort', () => (tools.length = 0));
		}
	};
	await offerTools(host, specified);
	const [find, open] = tools;
	return { tools, find: find!, open: open! };
}
const search = async (task: unknown) =>
	(await (await offered()).find.execute({ task })) as { tools?: Found[]; error?: string };

beforeEach(() => {
	visited.length = 0;
	blocked = false;
	vi.stubGlobal('location', { href: 'https://tiffin.example/' });
});

describe('tools for the browser’s AI assistant', () => {
	it('offers exactly two, in the form that browsers ship and in the one specified', async () => {
		const [now, next] = [await offered(), await offered(true)];
		for (const { tools } of [now, next])
			expect(tools.map((t) => t.name)).toEqual(['find_tool', 'open_tool']);
		expect(now.tools.map((t) => t.annotations)).toEqual([
			{ readOnlyHint: true },
			{ readOnlyHint: false }
		]);
		expect(now.find.inputSchema).toMatchObject({ required: ['task'] });
		expect(next.tools.map((t) => t.naturalLanguageProperties?.annotations)).toMatchObject([
			{ effectHint: 'none' },
			{ effectHint: 'modifies' }
		]);
		expect(next.find).not.toHaveProperty('description');
		// Assistants may cut or refuse longer ones.
		for (const tool of now.tools) expect(tool.description!.length, tool.name).toBeLessThan(500);
	});

	it('takes back the first when the browser refuses the second', async () => {
		const kept: object[] = [];
		await offerTools(
			{
				registerTool(tool, { signal }) {
					if (kept.length) throw new Error('One tool only');
					kept.push(tool);
					signal.addEventListener('abort', () => kept.pop());
				}
			},
			false
		);
		expect(kept).toEqual([]);
	});

	it('finds up to five tools for a task in plain words, with the settings they accept', async () => {
		const { tools } = await search('make my photo smaller than 50 KB for an exam form');
		expect(tools![0]).toEqual({
			name: 'Compress image',
			about: 'Shrink photos to a target size like 100 KB — with a live before/after.',
			address: 'https://tiffin.example/tools/compress-image',
			settings: {
				mode: 'quality | target',
				quality: '10 to 100 %, with mode=quality',
				targetKB: '5 to 50000 KB, with mode=target',
				minKB: '0 to 50000 KB, with mode=target',
				keepPixels: 'true | false, with mode=target',
				format: 'keep | jpeg | webp | png | avif',
				background: 'a colour such as #0055ff',
				maxSide: '0 to 20000 px'
			}
		});
		for (const [task, address] of [
			['combine several PDFs into one document', 'merge-pdf'],
			['sign a PDF document', 'fill-sign-pdf'],
			['photo must be at least 20 KB, increase it', 'photo-size-increaser']
		] as const)
			expect((await search(task)).tools![0]!.address, task).toBe(
				`https://tiffin.example/tools/${address}`
			);
		// A category has far more than five.
		expect((await search('pdf')).tools).toHaveLength(5);
	});

	it('lists no passwords, typed text or private workspace’s settings, and only the safe side of what protects', async () => {
		const settings = async (task: string) => (await search(task)).tools![0]!;
		expect(await settings('protect pdf')).toEqual({
			name: 'Protect PDF',
			about: expect.any(String) as string,
			address: expect.any(String) as string,
			settings: { printing: 'false', copying: 'false', modifying: 'false', strip: 'true' }
		});
		expect(await settings('blur faces')).toHaveProperty('settings.strength', '70 to 100 %');
		expect(await settings('split pdf')).toHaveProperty('settings', {});
		expect((await settings('watermark images')).settings).not.toHaveProperty('text');
	});

	it('helps when a request can’t be met', async () => {
		for (const task of [undefined, '', '   ', 5, {}])
			expect((await search(task)).error, String(task)).toMatch(/few words/);
		expect(await search('book a flight to Pune')).toMatchObject({
			tools: [],
			error: expect.stringMatching(/^Nothing matches/) as string
		});
		const { open } = await offered();
		for (const input of [undefined, {}, { tool: 'https://tiffin.example/tools/nothing' }])
			expect(await open.execute(input)).toEqual({
				error: expect.stringMatching(/no such tool/) as string
			});
		expect(visited).toEqual([]);
	});

	it('opens a tool with checked settings and leaves the file to the person', async () => {
		const { open } = await offered();
		expect(
			await open.execute({
				tool: 'https://tiffin.example/tools/compress-image',
				settings: { mode: 'target', targetKB: '50', format: 'gif', password: 'x', quality: 40 }
			})
		).toEqual({
			opened: 'Compress image',
			address: 'https://tiffin.example/tools/compress-image#mode=target&targetKB=50',
			settings: { mode: 'target', targetKB: 50 },
			// An unknown format, no such setting, and one that has no effect in this mode.
			ignored: ['format', 'password', 'quality'],
			next: expect.stringMatching(/chooses the file.*stays on their device/) as string
		});
		for (const [tool, path] of [
			['Compress image', '/tools/compress-image'],
			['image.compress', '/tools/compress-image'],
			['/tools/compress-pdf/', '/tools/compress-pdf'],
			[
				'https://tiffin.example/tools/compress-image?a=1#mode=target&targetKB=20',
				'/tools/compress-image#mode=target&targetKB=20'
			]
		]) {
			await open.execute({ tool });
			expect(visited.at(-1), tool).toBe(path);
		}
		// It says what the page has then, also when that's what the tool starts with.
		expect(
			await open.execute({
				tool: 'photo-size-increaser',
				settings: { minKB: 20, maxKB: 50, keepPixels: true }
			})
		).toMatchObject({
			address: 'https://tiffin.example/tools/photo-size-increaser#keepPixels=true&minKB=20&maxKB=50'
		});
		// Only the person at the device can turn off what protects them.
		expect(
			await open.execute({ tool: 'compress-video', settings: { strip: false } })
		).toMatchObject({
			address: 'https://tiffin.example/tools/compress-video',
			ignored: ['strip']
		});
		const calculator = await open.execute({ tool: 'EMI calculator', settings: 'none' });
		expect(calculator).toMatchObject({
			next: expect.stringMatching(/uses the tool/) as string
		});
		expect(calculator).toHaveProperty('settings', {});
	});

	it('says so when the page stays where it is', async () => {
		blocked = true;
		const { open } = await offered();
		expect(await open.execute({ tool: 'merge-pdf' })).toEqual({
			error: expect.stringMatching(/did not open/) as string
		});
	});
});
