import { page } from '$app/state';
import {
	combines,
	resolveParams,
	startParams,
	ToolRegistry,
	type Params,
	type TFile,
	type ToolMeta
} from '@tiffin/core';
import { sizeTarget, type SizeTarget } from '@tiffin/tools/lib/byte-limits';
import { tr } from '#lib/i18n/messages.svelte.js';
import { taskPath } from '#lib/i18n/tool-pages.js';
import type { RunState } from '#lib/engine/run.svelte.js';
import { link } from '#lib/paths.js';
import { Task } from '#lib/run/task.svelte.js';
import { shelf } from '#lib/stores/shelf.svelte.js';

/** One use of a tool: all that TransformWorkspace.svelte shows, apart from what it reads from the files again. */
export class ToolTask extends Task {
	readonly icon: string;
	readonly category: string;
	/** The page it was started on. One tool can have several, for certain sizes. */
	slug = page.params.slug!;
	/** The settings of the last link that somebody has followed here. */
	link: string | undefined;
	/** The sample was made here or in the tool before: neither it nor its result goes on the shelf or into the stats. */
	example = $state(false);
	/** The settings a sample replaced, to put back when it is cleared. */
	private usual: Params | undefined;
	/** The names of files that the tool can't use. */
	rejected = $state.raw<string[]>([]);
	/** “More options” is open. */
	more = $state(false);
	target = $state.raw<SizeTarget>();
	/** How many runs have ended. */
	runs = $state(0);
	/** What the last run began with. */
	ran = $state.raw<{ files: TFile[]; params: string }>();
	/** Links to a private tool's results are released as soon as those are discarded. */
	private lifetime = new AbortController();
	/** Running needs only this tool, not the whole catalogue. */
	readonly registry: ToolRegistry;

	/** From the start, so the page is built with the same options that it then shows. */
	private chosen = $state.raw<Params>({});
	get params(): Params {
		return this.chosen;
	}
	set params(params: Params) {
		this.chosen = params;
		this.changed();
	}

	private text = $state('');
	/** Typed or pasted text is the input until files are added. */
	get pasted(): string {
		return this.text;
	}
	set pasted(text: string) {
		if (text === this.text) return;
		this.text = text;
		// Editing the text makes earlier results stale.
		if (!this.running) this.discard();
	}
	readonly pastedFile = $derived.by((): TFile | null => {
		const { textInput } = this.tool;
		if (!textInput || this.files.length || !this.text.trim()) return null;
		const type = 'text/plain';
		return { name: textInput.name, type, blob: new Blob([this.text], { type }) };
	});
	readonly inputs: TFile[] = $derived(this.pastedFile ? [this.pastedFile] : this.files);
	/** What the last run got. The list can have changed since. */
	get given(): TFile[] {
		return this.ran?.files ?? this.inputs;
	}

	/** The result, or what is kept of it, still fits what is set now. */
	readonly unchanged = $derived(
		this.ran?.files === this.inputs && this.ran.params === JSON.stringify(this.chosen)
	);
	readonly canGoOn = $derived(!this.running && !!this.run?.kept && this.unchanged);
	readonly reduce = $derived.by(() => combines(this.tool, this.chosen));

	/** `like`: one whose settings it starts with, as they stay after “Clear”. */
	constructor(
		readonly tool: ToolMeta,
		preset?: Params,
		like?: ToolTask
	) {
		super();
		this.icon = tool.icon;
		this.category = tool.category;
		this.registry = new ToolRegistry([tool]);
		this.chosen = { ...startParams(tool.params), ...preset };
		if (!like) return;
		this.link = like.link;
		if (tool.privateWorkspace) return;
		this.more = like.more;
		this.chosen = { ...like.chosen };
		for (const spec of tool.params) if (spec.secret) this.chosen[spec.id] = spec.default;
	}

	get title(): string {
		return tr(this.tool.title);
	}
	get unshelved(): boolean {
		return this.example || !!this.tool.privateWorkspace;
	}
	href(locale?: string): string {
		return link(taskPath(this.slug, locale));
	}

	get until(): AbortSignal | undefined {
		return this.tool.privateWorkspace ? this.lifetime.signal : undefined;
	}
	private discard() {
		this.lifetime.abort();
		this.lifetime = new AbortController();
		this.reset();
	}
	/** A private tool's results don't outlast a change to what was reviewed. */
	private changed() {
		if (!this.tool.privateWorkspace || !this.run) return;
		// What is kept of a run that didn't finish isn't stale: it can still be saved, and goes only when it's cleared.
		if (this.running || !this.run.kept) this.discard();
	}
	arrange(files: TFile[]): void {
		this.files = files;
		this.changed();
	}

	/** Takes these files too, which makes what came of the others stale. */
	add(files: TFile[]): void {
		this.files = [...this.files, ...files].slice(0, this.tool.maxFiles ?? Infinity);
		this.discard();
	}

	/** With settings of its own, if the usual ones don't suit it. */
	addSample(files: TFile[]): void {
		this.sample = this.example = true;
		if (typeof this.tool.sample === 'object') {
			this.usual = this.chosen;
			this.params = { ...this.chosen, ...this.tool.sample };
		}
		this.add(files);
	}

	clear(): void {
		this.files = [];
		this.sample = this.example = false;
		if (this.usual) this.chosen = this.usual;
		this.usual = undefined;
		this.rejected = [];
		this.discard();
		if (this.tool.privateWorkspace) this.chosen = startParams(this.tool.params);
	}

	/** A run begins, or has begun before a refresh. */
	began(files: TFile[], params: string): void {
		const { id, params: specs } = this.tool;
		this.ran = { files, params };
		this.target = sizeTarget(id, resolveParams(specs, JSON.parse(params) as Params));
	}

	start = (): Promise<void> => {
		const { inputs } = this;
		this.slug = page.params.slug!;
		this.began(inputs, JSON.stringify(this.chosen));
		return this.follow((run) => run.start(this.steps(), inputs, this.options()));
	};

	/** The rest of a run that failed or was stopped. */
	goOn = async (): Promise<void> => {
		if (!this.canGoOn) return;
		this.slug = page.params.slug!;
		await this.follow((run) => run.resume(this.steps(), this.inputs, this.options()), this.run);
	};

	carryOn = (onEnter: () => void): Promise<void> =>
		this.follow(
			(run) => run.carryOn(this.steps(), this.inputs, { ...this.options(), onEnter }),
			this.run
		);

	private steps = () => [{ tool: this.tool.id, params: this.chosen }];
	/**
	 * A follow-up step (tool.then, e.g. "Combine into one PDF") runs another tool: let the run load the catalogue for it,
	 * on demand.
	 */
	private options = () => ({
		...(this.tool.then ? {} : { registry: this.registry }),
		sample: this.example
	});

	/** What happens after a run happens here, whether or not the page still shows it. */
	private async follow(work: (run: RunState) => Promise<boolean>, again?: RunState) {
		const done = await this.begin(work, again);
		if (this.running || !this.run) return;
		this.runs++;
		if (done && this.run.results.length && !this.unshelved && !this.run.counted)
			shelf.add(this.run.results, this.tool.id);
	}
}
