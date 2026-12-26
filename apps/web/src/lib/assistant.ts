import { goto } from '$app/navigation';
import { page } from '$app/state';
import {
	isSafe,
	linkSettings,
	paramActive,
	readSettings,
	startParams,
	writeSettings,
	type ParamSpec,
	type ToolMeta
} from '@tiffin/core';
import { catalogue } from '#lib/catalogue.js';
import { language, tr } from '#lib/i18n/messages.svelte.js';

/**
 * Two tools for the AI assistant some browsers have (WebMCP): find one of Tiffin's tools, and open it. They see the
 * catalogue and what the assistant asks for. Files, results, notes, anything typed, history and preferences stay out
 * of their reach. Assistants read these texts, not visitors, so they are in English only.
 */
interface Offer {
	name: string;
	description: string;
	inputSchema: object;
	/** Nothing on the page changes. */
	reads: boolean;
	execute: (input: Record<string, unknown>) => Promise<object>;
}

/** Where a page registers its tools. The specification and today's browsers name and nest things differently. */
export interface AssistantHost {
	registerTool(tool: object, options: { signal: AbortSignal }): unknown;
	waitForToolsUntil?(ready: Promise<unknown>): void;
}

const noTask = 'Describe the task in a few words, such as "merge PDF" or "photo under 50 KB".';
const noMatch = 'Nothing matches. Try fewer or other words, such as the file type and what to do.';
const noTool = 'Tiffin has no such tool. Find its address with find_tool.';
const notOpened = 'The page did not open. The person may be offline or have unsaved work here.';
const chooseFile =
	'The person now chooses the file and starts the tool. The file stays on their device, and you cannot read it through Tiffin.';
const useTool =
	'The person now uses the tool. What they enter stays on their device, and you cannot read it through Tiffin.';

/** What a setting takes, as short as it can be: assistants have little room for answers. */
function accepted(spec: ParamSpec): string {
	const choices =
		spec.type === 'select' ? spec.options.map((option) => option.value) : [true, false];
	const least = spec.guard === 'up' ? (spec.start ?? spec.default) : 'min' in spec ? spec.min : '';
	const values =
		spec.type === 'number' || spec.type === 'range'
			? `${String(least ?? '')} to ${spec.max ?? ''} ${spec.unit ?? ''}`.trim()
			: spec.type === 'color'
				? 'a colour such as #0055ff'
				: choices.filter((value) => isSafe(spec, value)).join(' | ');
	const { param, equals } = spec.showIf ?? {};
	const only = [equals].flat();
	return param && only.length < 4 ? `${values}, with ${param}=${only.join('/')}` : values;
}

const addressOf = (path: string) => new URL(path, location.href).href;

async function find({ task }: Record<string, unknown>) {
	const query = typeof task === 'string' ? task.trim().slice(0, 200) : '';
	if (!query) return { error: noTask };
	const { searchTools, toolHref } = await catalogue();
	const tools = searchTools(query, 5, language.messages?.lookup).slice(0, 5);
	if (!tools.length) return { tools: [], error: noMatch };
	return {
		tools: tools.map((tool) => ({
			name: tr(tool.title),
			about: tr(tool.summary),
			address: addressOf(toolHref(tool)),
			settings: Object.fromEntries(linkSettings(tool).map((spec) => [spec.id, accepted(spec)]))
		}))
	};
}

async function open({ tool: wanted, settings }: Record<string, unknown>) {
	const { registry, slugify, toolBySlug, toolHref } = await catalogue();
	// An address, with settings of its own perhaps, or else a name or an ID.
	const [address = '', hash = ''] = String(wanted ?? '').split('#');
	const last = address.replace(/[/?]*$|\?.*$/g, '').replace(/^.*\//, '');
	const tool: ToolMeta | undefined = toolBySlug(slugify(last)) ?? registry.get(last);
	if (!tool) return { error: noTool };
	const given: Record<string, unknown> = {
		...Object.fromEntries(new URLSearchParams(hash)),
		...(settings && typeof settings === 'object' ? settings : {})
	};
	const valid = readSettings(tool, given);
	const params = { ...startParams(tool.params), ...valid };
	const used = tool.params.filter((spec) => spec.id in valid && paramActive(spec, params));
	// A tool that's open already can be set otherwise. So what was asked for is named even when a tool starts with it.
	const query = new URLSearchParams(writeSettings(tool, params));
	for (const { id } of used) query.set(id, String(valid[id]));
	const target = toolHref(tool, page.params.lang) + (query.size ? `#${query}` : '');
	await goto(target);
	if (addressOf(target) !== location.href) return { error: notOpened };
	const ignored = Object.keys(given).filter((id) => !used.some((spec) => spec.id === id));
	return {
		opened: tr(tool.title),
		address: location.href,
		settings: Object.fromEntries(used.map(({ id }) => [id, valid[id]])),
		...(ignored.length ? { ignored } : {}),
		next: tool.accepts.length ? chooseFile : useTool
	};
}

const offers: Offer[] = [
	{
		name: 'find_tool',
		description:
			'Finds free tools on this site for a task with a PDF, photo, video, recording, document, table or text, or for a calculation. Answers with up to five tools: what each does, its address and the settings it accepts. Every tool runs on the person’s own device, without uploads or an account.',
		inputSchema: {
			type: 'object',
			properties: {
				task: {
					type: 'string',
					description:
						'The task in a few plain words, such as "merge PDF", "photo under 50 KB" or "remove background".'
				}
			},
			required: ['task']
		},
		reads: true,
		execute: find
	},
	{
		name: 'open_tool',
		description:
			'Opens one of this site’s tools for the person, with settings if wanted. The person then chooses the file and starts the tool. Files stay on their device.',
		inputSchema: {
			type: 'object',
			properties: {
				tool: { type: 'string', description: 'The tool’s address from find_tool.' },
				settings: {
					type: 'object',
					description:
						'Settings by name, with values that find_tool lists for the tool, such as {"mode": "target", "targetKB": 50}.'
				}
			},
			required: ['tool']
		},
		reads: false,
		execute: open
	}
];

/** Registers both tools or, if the browser refuses one, neither. */
export async function offerTools(host: AssistantHost, specified: boolean): Promise<void> {
	const all = new AbortController();
	try {
		for (const { reads, execute, ...tool } of offers) {
			const { name, ...words } = tool;
			const run = (input: unknown) => execute((input ?? {}) as Record<string, unknown>);
			await host.registerTool(
				specified
					? {
							name,
							naturalLanguageProperties: {
								...words,
								outputSchema: { type: 'object' },
								annotations: {
									effectHint: reads ? 'none' : 'modifies',
									outputTrustHint: 'trusted',
									audienceHint: 'user'
								}
							},
							execute: run
						}
					: { ...tool, annotations: { readOnlyHint: reads }, execute: run },
				{ signal: all.signal }
			);
		}
	} catch {
		all.abort();
	}
}
