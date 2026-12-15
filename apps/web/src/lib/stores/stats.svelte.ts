import { browser } from '$app/env';

const KEY = 'tiffin:stats';

export interface Milestone {
	id: string;
	label: string;
	reached: (s: StatsData) => boolean;
}

export interface StatsData {
	runs: number;
	files: number;
	/** Bytes processed locally — i.e. bytes that never had to be uploaded. */
	keptLocal: number;
	/** Bytes saved by compression tools. */
	saved: number;
	recipeRuns: number;
	pinnedTools: string[];
	recentTools: string[];
	milestones: string[];
	firstRecipeCelebrated: boolean;
}

const MB = 1024 * 1024;
export const MILESTONES: Milestone[] = [
	{ id: 'first-run', label: 'First file done — on your device', reached: (s) => s.runs >= 1 },
	{ id: 'first-recipe', label: 'First recipe cooked', reached: (s) => s.recipeRuns >= 1 },
	{ id: '100mb', label: '100 MB kept off the cloud', reached: (s) => s.keptLocal >= 100 * MB },
	{ id: '1gb', label: '1 GB kept off the cloud', reached: (s) => s.keptLocal >= 1024 * MB },
	{ id: '100files', label: '100 files processed privately', reached: (s) => s.files >= 100 }
];

const empty = (): StatsData => ({
	runs: 0,
	files: 0,
	keptLocal: 0,
	saved: 0,
	recipeRuns: 0,
	pinnedTools: [],
	recentTools: [],
	milestones: [],
	firstRecipeCelebrated: false
});

function toolIds(value: unknown): string[] {
	return Array.isArray(value)
		? [...new Set(value.filter((id): id is string => typeof id === 'string'))]
		: [];
}

class Stats {
	data = $state<StatsData>(empty());

	constructor() {
		if (!browser) return;
		this.restore();
		// A visit in another open tab must not write back pins erased in the Privacy center.
		window.addEventListener('storage', (event) => {
			if (event.key === KEY || event.key === null) this.restore();
		});
	}

	private restore() {
		try {
			const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<StatsData>;
			this.data = {
				...empty(),
				...stored,
				pinnedTools: toolIds(stored.pinnedTools),
				recentTools: toolIds(stored.recentTools)
			};
		} catch {
			this.data = empty();
		}
	}

	private persist(): boolean {
		if (!browser) return false;
		try {
			localStorage.setItem(KEY, JSON.stringify(this.data));
			return true;
		} catch {
			return false;
		}
	}

	/** Record a finished run; returns milestones reached for the first time. */
	record(opts: {
		tools: string[];
		files: number;
		inputBytes: number;
		outputBytes: number;
		compress: boolean;
		recipe: boolean;
	}): Milestone[] {
		const d = this.data;
		const next: StatsData = {
			...d,
			runs: d.runs + 1,
			files: d.files + opts.files,
			keptLocal: d.keptLocal + opts.inputBytes,
			saved: d.saved + (opts.compress ? Math.max(0, opts.inputBytes - opts.outputBytes) : 0),
			recipeRuns: d.recipeRuns + (opts.recipe ? 1 : 0),
			recentTools: toolIds([...opts.tools, ...d.recentTools]).slice(0, 8)
		};
		const fresh = MILESTONES.filter((m) => !d.milestones.includes(m.id) && m.reached(next));
		next.milestones = [...d.milestones, ...fresh.map((m) => m.id)];
		this.data = next;
		this.persist();
		return fresh;
	}

	visitTool(id: string): void {
		this.data = {
			...this.data,
			recentTools: toolIds([id, ...this.data.recentTools]).slice(0, 8)
		};
		this.persist();
	}

	togglePin(id: string): boolean {
		const pins = this.data.pinnedTools;
		this.data.pinnedTools = pins.includes(id) ? pins.filter((t) => t !== id) : [id, ...pins];
		return this.persist();
	}

	markCelebrated(): void {
		this.data = { ...this.data, firstRecipeCelebrated: true };
		this.persist();
	}

	reset(): void {
		this.data = empty();
		this.persist();
	}
}

export const stats = new Stats();
