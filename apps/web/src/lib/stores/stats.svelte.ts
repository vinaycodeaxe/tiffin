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
	recentTools: [],
	milestones: [],
	firstRecipeCelebrated: false
});

class Stats {
	data = $state<StatsData>(empty());

	constructor() {
		if (!browser) return;
		try {
			this.data = {
				...empty(),
				...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<StatsData>)
			};
		} catch {
			this.data = empty();
		}
	}

	private persist() {
		if (!browser) return;
		try {
			localStorage.setItem(KEY, JSON.stringify(this.data));
		} catch {
			/* blocked */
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
			recentTools: [...opts.tools, ...d.recentTools.filter((t) => !opts.tools.includes(t))].slice(
				0,
				8
			)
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
			recentTools: [id, ...this.data.recentTools.filter((t) => t !== id)].slice(0, 8)
		};
		this.persist();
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
