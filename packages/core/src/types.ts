import { MessageError, phrase, renderMessage, uiLabel, type UiMessage } from './message';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type Params = Record<string, Json>;

export type Category =
	| 'pdf'
	| 'office'
	| 'image'
	| 'ai'
	| 'media'
	| 'text'
	| 'data'
	| 'dev'
	| 'security'
	| 'archive'
	| 'utility'
	| 'calculator';

/** A file flowing through tools. `type` is a MIME type; `blob` may be disk-backed (File/OPFS). */
export interface TFile {
	name: string;
	type: string;
	/** `stored`: its name, if it's a file in the browser's private storage (Disk). */
	blob: Blob & { stored?: string };
	/** What to know about a result, such as that a picture was made smaller. */
	note?: UiMessage;
}

/** `chrome-ai`: the translation and summary models that only Google Chrome includes. */
export type Capability = 'webgpu' | 'opfs' | 'webcodecs' | 'threads' | 'offscreen-canvas' | 'chrome-ai';

interface ParamBase {
	id: string;
	label: string;
	help?: string;
	/** Hidden behind "More options" (progressive disclosure). */
	advanced?: boolean;
	/** Never written into shared recipe links. */
	secret?: boolean;
	/** Set by the tool's own UI (a drawn area, dragged corners), so not shown as a field. */
	hidden?: boolean;
	/**
	 * Protects somebody, such as removing the location from a video, and which way is safe: `on` or `off` for a switch, `up`
	 * from what the tool starts with for a number, or the choices that are. Links and AI assistants can only move it that
	 * way, and shared recipes say when it's weaker than usual.
	 */
	guard?: 'on' | 'off' | 'up' | string[];
	/** Must be filled in before running (shared recipes ask for missing required secrets). */
	required?: boolean;
	/** Only show (and apply) when another param has one of these values. */
	showIf?: { param: string; equals: Json | Json[] };
	/**
	 * What the tool's own page starts with, if not `default`. Recipes from before the setting existed get the default, so
	 * that one has to do what the tool did then.
	 */
	start?: Json;
}

export interface ParamOption {
	value: string;
	label: string;
}

export type ParamSpec =
	| (ParamBase & {
			type: 'number';
			default: number;
			min?: number;
			max?: number;
			step?: number;
			unit?: string;
	  })
	| (ParamBase & {
			type: 'range';
			default: number;
			min: number;
			max: number;
			step?: number;
			unit?: string;
	  })
	| (ParamBase & { type: 'select'; default: string; options: ParamOption[] })
	| (ParamBase & { type: 'boolean'; default: boolean })
	| (ParamBase & { type: 'text'; default: string; placeholder?: string; multiline?: boolean })
	| (ParamBase & { type: 'password'; default: string; placeholder?: string })
	| (ParamBase & { type: 'color'; default: string });

export interface SeoContent {
	/** Optional page title, without the site name. Never used for search in the app or for URLs. */
	title?: string;
	/** Short prompt above the controls when a visitor needs more than the catalogue summary. */
	lead?: string;
	/** The description and the opening of the tool's visible guide. */
	answer: string;
	/** “{tool}” stands for the tool's title, which is what a file tool's main button says. */
	steps: string[];
	limits?: string[];
	faq?: { q: string; a: string }[];
}

export interface ToolMeta {
	/** Stable id, e.g. `pdf.merge`. */
	id: string;
	/** Bump when params/behaviour change; recipes store it. */
	version: number;
	title: string;
	/** Short one-liner for tiles and search. */
	summary: string;
	category: Category;
	keywords: string[];
	/** Lucide icon name (kebab-case). */
	icon: string;
	/**
	 * `transform` tools take files and produce files; they can be batched and used in recipes.
	 * `studio` tools are interactive workbenches with a custom UI.
	 */
	kind: 'transform' | 'studio';
	/** MIME patterns accepted (`image/*`, `application/pdf`, `*\/*`). Empty for studios with no file input. */
	accepts: string[];
	/** MIME patterns that may be produced. */
	produces: string[];
	/** `map`: once per file. `reduce`: all files → result (merge, zip). `none`: single run. */
	batch: 'map' | 'reduce' | 'none';
	minFiles?: number;
	maxFiles?: number;
	params: ParamSpec[];
	/**
	 * Settings to pick with one tap, shown above the options: the size limits that many forms have, for example. A choice
	 * names every param it takes, such as the mode and the size, so nothing has to be opened first.
	 */
	quick?: { label: string; choices: { label: string; params: Params }[] };
	/** Where `run` executes. `main` is for tools needing DOM APIs (e.g. <img> decoding). */
	env: 'worker' | 'main';
	/**
	 * A worker tool with one action that needs the page, e.g. to render PDF pages: while this param has this
	 * value it runs there instead, with the runner registered for the tool in `runners.main.ts`.
	 */
	mainWhen?: { param: string; equals: string };
	needs?: Capability[];
	/** It can take minutes (video, sound, WASM, AI). Within a run it works on one file at a time. */
	heavy?: boolean;
	/** For heavy tools: with less than this many MB in a run it takes only seconds, so it counts as small. Default 0. */
	heavyFrom?: number;
	/** AI/WASM packs this tool requires (ids from the asset manifest, or an engine's from the app's packs.ts). */
	packs?: string[];
	/** Packs that it can need instead or as well, depending on the settings or the file. */
	morePacks?: string[];
	/** How many times the size of its files it needs in memory. Default 3, or 0 with `memory`. */
	memoryFactor?: number;
	/**
	 * MB that it needs however small or large the files are: for a model, or as it works on them in pieces. Measured.
	 * Something light with 0 never waits for its turn.
	 */
	memory?: number;
	/** Custom UI component key (studios and tools with bespoke editors). */
	ui?: string;
	/** Studio takes handoffs once, in memory, without adding files to the shelf or a recent visit. */
	temporary?: true;
	/** Keep direct transform inputs and results off the shelf. Recipe runs keep their existing workflow. */
	privateWorkspace?: true;
	/** Has its own folder intake. Never offer a flattened directory as a complete file set. */
	folderInput?: true;
	/** No model or engine pack to download first: it works offline once its page has been used. */
	offlineReady?: boolean;
	/**
	 * Catalogue entry (own page, search and sitemap entry) that opens another tool, e.g.
	 * "JWT decoder" opens the codec studio on its JWT tab. Holds that tool's id; not counted as a tool.
	 */
	alias?: string;
	/** Studio tab or view to open with (passed to the studio as `mode`). */
	mode?: string;
	/** Offer a text box as input: typed or pasted text becomes a file with this name. */
	textInput?: { name: string; placeholder?: string };
	/**
	 * Offer “Try a sample”: example files made in the browser by the app's `tool-ui/samples.ts`, under this
	 * tool's id. Settings here are used with the sample when the usual ones don't suit it.
	 */
	sample?: true | Params;
	/** Offer a "Take a photo" button that opens this camera on phones. */
	camera?: 'environment' | 'user';
	/**
	 * Tools to suggest first after a run. They get the results they take, which needn't be all, and the original too if it's
	 * something else: the subtitle editor gets the subtitles and their video, not the text beside them.
	 */
	next?: string[];
	/**
	 * A step that runs right after this one while the boolean param `when` is on, e.g. "Combine into one
	 * PDF" → `pdf.merge`. Pipelines report it as part of this step (same step index); `minFiles` overrides
	 * the follow-up tool's own minimum (it's skipped, with a log line, below it).
	 */
	then?: { when: string; tool: string; params?: Params; minFiles?: number };
	/** A `map` tool that makes one result from all its files, like `reduce`, while the param `when` equals this value. */
	combine?: { when: string; equals: string };
}

/** Required when authoring a tool. The searchable runtime catalogue doesn't carry page guides. */
export interface ToolDefinition extends ToolMeta {
	seo: SeoContent;
}

export interface DeviceInfo {
	platform: 'ios' | 'android' | 'desktop';
	/** Working-set budget in bytes for concurrently running jobs. */
	memoryBudget: number;
	/** How many big tasks can work at the same time. */
	bigTasks: number;
	/** Worker pool size for light tools. */
	poolSize: number;
	webgpu: boolean;
	threads: boolean;
	opfs: boolean;
}

export type Look =
	| { kind: 'words'; lines: { at: number; text: string }[] }
	| { kind: 'picture'; picture: ImageBitmap };

export interface RunContext {
	signal: AbortSignal;
	/** fraction in [0,1]. 'prepare': something has to come first, such as a download; it isn't part of the work's own progress. */
	progress: (fraction: number, message?: UiMessage, stage?: 'prepare') => void;
	/** Human-readable line for the on-device work feed. `important`: it always shows, however much comes after it. */
	log: (message: UiMessage, important?: boolean) => void;
	/** Something real to look at while waiting: the newest words, or the picture being written. Never needed for the result. */
	show?: (look: Look) => void;
	/**
	 * Keeps what is done so far, in place of what was kept before. If the run ends early or the page is refreshed, the next
	 * one finds it in `kept`, with the same file and the same settings. Plain data as in JSON, and small: a few hundred KB.
	 */
	keep?: (state: unknown) => void;
	kept?: unknown;
	device: DeviceInfo;
	/**
	 * Absolute URL for a site asset given as a root-style path such as `/vendor/ort/` or `/models/x.onnx`.
	 * The host resolves it under the deployment's base path (GitHub Pages serves Tiffin from /tiffin-app).
	 */
	assetUrl: (path: string) => string;
	/**
	 * Base URL (ending in '/') that optional model packs download from — the build setting PACKS_URL,
	 * possibly another site. Unset: they're on this site under /models/ like every other pack.
	 * Resolve pack files with packFileUrl() from @tiffin/tools/lib/packs rather than reading this.
	 */
	packsUrl?: string;
	/** The browser's private storage, for results too large for memory (@tiffin/tools/lib/result-file). Not everywhere. */
	disk?: Disk;
}

/** Files for a job's results. The app deletes them as soon as nothing uses them any more. */
export interface Disk {
	create(ext: string): Promise<FileSystemFileHandle>;
	remove(name: string): Promise<void>;
	/** Deletes what would only save work after a refresh. False when there was nothing. */
	makeRoom?(): Promise<boolean>;
}

export type RunFn = (files: TFile[], params: Params, ctx: RunContext) => Promise<TFile[]>;

export interface ToolModule {
	run: RunFn;
}

export type RunnerLoader = () => Promise<ToolModule>;

export class ToolError extends MessageError {
	/** Keep Error.message and hint in English for diagnostics and programmatic checks. */
	readonly hint?: string;
	/** `cause`: what the browser or an engine said. It shows only to those who want to know. */
	constructor(detail: UiMessage, readonly advice?: UiMessage, options?: ErrorOptions) {
		super(detail, options);
		this.name = 'ToolError';
		this.hint = advice && renderMessage(advice);
	}

	get description(): UiMessage {
		return this.advice
			? phrase('{detail} {advice}', { detail: phrase(this.detail), advice: phrase(this.advice) })
			: this.detail;
	}
}

export function messageDetail(error: unknown): UiMessage {
	return error instanceof MessageError ? error.detail : error instanceof Error ? error.message : String(error);
}

export function messageDescription(error: unknown): UiMessage {
	return error instanceof ToolError ? error.description : messageDetail(error);
}

/** What to tell people about a failure, and apart from that the technical text, if nobody wrote it for them. */
export function explainError(error: unknown): { message: UiMessage; technical?: string } {
	if (error instanceof MessageError) {
		const message = messageDescription(error);
		return error.cause === undefined ? { message } : { message, technical: technically(error.cause) };
	}
	const { name = '', message = '', hint } = (error ?? {}) as { name?: string; message?: string; hint?: string };
	if (hint) return { message: new ToolError(message, hint).description };
	return { message: plainly(name, message), technical: technically(error) };
}

function technically(error: unknown): string {
	const { name, message } = (error ?? {}) as Partial<Error>;
	return !message ? String(error) : !name || name === 'Error' ? message : `${name}: ${message}`;
}

function plainly(name: string, message: string): UiMessage {
	if (/out of memory|allocation/i.test(message) || (name === 'RangeError' && /array|buffer|string/i.test(message)))
		return new ToolError('This device ran out of memory.', 'Close other tabs, choose a smaller file or use a computer.').description;
	if (name === 'QuotaExceededError') return new ToolError('There isn’t enough free space on this device.', 'Free up some space and try again.').description;
	if (name === 'NotReadableError' || name === 'NotFoundError')
		return new ToolError('The file can’t be read any more.', 'It may have been moved, changed or deleted. Add it again.').description;
	return uiLabel('Something went wrong.');
}

export class CancelledError extends Error {
	constructor() {
		super('Cancelled');
		this.name = 'AbortError';
	}
}
