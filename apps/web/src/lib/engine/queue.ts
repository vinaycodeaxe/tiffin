/**
 * Decides which jobs work at the same time (executor.ts). A task is one run of a tool or a recipe. Its small jobs start at
 * once. For a big one it needs one of a few places, and keeps that until its last big step is done, so that a recipe doesn't
 * have to wait again in the middle. When all places are taken, tasks wait in the order they were started.
 */
import {
	CancelledError,
	engineOf,
	type DeviceInfo,
	type JobHooks,
	type ToolMeta
} from '@tiffin/core';

/** What only one task can use at a time, and why. A tool that needs any of it counts as big. */
const ALONE: Record<string, (tool: ToolMeta) => boolean> = {
	// There is one Office engine. It takes one document at a time, and stopping that ends the engine.
	office: (tool) => !!tool.packs?.includes('office'),
	// In Firefox (162), two videos at once take seven times as long as one after the other, and some never end.
	video: ({ needs, produces }) =>
		engineOf() === 'gecko' &&
		!!needs?.includes('webcodecs') &&
		produces.some((type) => type.startsWith('video/'))
};
const aloneFor = (tools: ToolMeta[]) =>
	Object.keys(ALONE).filter((what) => tools.some((tool) => ALONE[what]!(tool)));

const MB = 2 ** 20;
/** The memory that a job takes at most, in bytes. */
const memoryFor = ({ memory, memoryFactor }: ToolMeta, bytes: number) =>
	Math.max(8, memory ?? 0) * MB + bytes * (memoryFactor ?? (memory ? 0 : 3));

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

export interface Room {
	/** How many big tasks work at a time. */
	places: number;
	/** Memory for all of them together, in bytes. */
	big: number;
	/** Memory for all small jobs together. Big ones leave it free. */
	small: number;
	/** Workers for small jobs. Big ones have their own. */
	workers: number;
}

export function roomOn({ memoryBudget, bigTasks, poolSize }: DeviceInfo): Room {
	const all = memoryBudget * bigTasks;
	return { places: bigTasks, big: all * 0.75, small: all * 0.25, workers: poolSize };
}

export interface Work {
	tool: ToolMeta;
	/** The size of all its files together. */
	bytes: number;
	/** It runs in a worker, not on the page. */
	worker: boolean;
}

interface Job extends Work {
	task: Task;
	big: boolean;
	/** Within its task, these go one at a time. */
	single: boolean;
	memory: number;
	start(): void;
}

/** What a task has taken for its big steps. */
interface Place {
	memory: number;
	alone: string[];
}

let count = 0;

/** One run, as the queue knows it. */
export class Task {
	readonly number = ++count;
	readonly bytes: number;
	private readonly largest: number;
	/** How many of its jobs are at work: those that go one at a time, and the big ones among them. */
	readonly working = { single: 0, big: 0 };

	/** `sizes`: of the files that it begins with. `tools`: of the steps that aren't finished. */
	constructor(
		private readonly queue: Queue,
		sizes: number[],
		public tools: ToolMeta[]
	) {
		this.bytes = sum(sizes);
		this.largest = Math.max(0, ...sizes);
	}

	/** How much goes into one job of a step, as far as that is known before. */
	bytesFor(tool: ToolMeta): number {
		return tool.batch === 'map' ? this.largest : this.bytes;
	}

	/** Some steps are finished, and these are left. */
	left(tools: ToolMeta[]): void {
		this.tools = tools;
		this.queue.review(this);
	}

	/** It's over, or it waits for somebody. If another big step comes after that, it needs a place again. */
	rest(): void {
		this.queue.vacate(this);
	}
}

export class Queue {
	private waiting: Job[] = [];
	private readonly places = new Map<Task, Place>();
	/** What small jobs use. */
	private memory = 0;
	private workers = 0;

	constructor(private readonly room: Room) {}

	task(sizes: number[], tools: ToolMeta[] = []): Task {
		return new Task(this, sizes, tools);
	}

	/** Waits for the job's turn. The returned function says that the job is over. */
	async enter(task: Task, work: Work, { signal, onStart, onWait }: JobHooks): Promise<() => void> {
		if (signal.aborted) throw new CancelledError();
		const { tool, bytes } = work;
		if (!tool.heavy && tool.memory === 0) {
			onStart?.();
			return () => {};
		}
		const big = this.isBig(tool, bytes, Math.max(bytes, task.bytes));
		return new Promise((resolve, reject) => {
			const job: Job = {
				...work,
				task,
				big,
				single: big || !!tool.heavy,
				memory: memoryFor(tool, bytes),
				start: () => {
					signal.removeEventListener('abort', cancel);
					// Right here and not a moment later, or a run would seem to wait between two of its jobs.
					onStart?.();
					let over = false;
					resolve(() => {
						if (!over) this.leave(job);
						over = true;
					});
				}
			};
			const cancel = () => {
				this.drop(job);
				reject(new CancelledError());
				this.next();
			};
			const after = this.waiting.findIndex((other) => other.task.number > task.number);
			this.waiting.splice(after < 0 ? this.waiting.length : after, 0, job);
			this.next();
			if (!this.waiting.includes(job)) return;
			onWait?.();
			signal.addEventListener('abort', cancel, { once: true });
		});
	}

	/** A task has done some of its steps. It keeps only what the others need. */
	review(task: Task): void {
		if (!this.places.has(task) || task.working.big) return;
		const steps = this.bigSteps(task);
		if (steps.length) this.places.set(task, this.placeFor(task, steps));
		else this.places.delete(task);
		this.next();
	}

	vacate(task: Task): void {
		this.places.delete(task);
		this.next();
	}

	/** `all`: what goes through the tool in the whole run, as many small files take as long as a large one. */
	private isBig(tool: ToolMeta, bytes: number, all: number): boolean {
		const long = !!tool.heavy && all >= (tool.heavyFrom ?? 0) * MB;
		return long || memoryFor(tool, bytes) > this.room.small || !!aloneFor([tool]).length;
	}

	/** Not those that depend on what comes to them: pictures taken from a video are much smaller than that. */
	private bigSteps(task: Task): ToolMeta[] {
		return task.tools.filter(
			(tool) => tool.heavy && this.isBig(tool, task.bytesFor(tool), task.bytes)
		);
	}

	private placeFor(task: Task, steps: ToolMeta[], least = 0): Place {
		const memory = steps.map((tool) => memoryFor(tool, task.bytesFor(tool)));
		return { memory: Math.max(least, ...memory), alone: aloneFor(steps) };
	}

	/** Starts every job whose turn it is. */
	private next(): void {
		const full = { big: false, small: false };
		for (const job of [...this.waiting]) {
			const { task, big, single } = job;
			if (single && task.working.single) continue;
			const size = big ? 'big' : 'small';
			// Nobody overtakes one that waits for room. A task that has its place needs no more.
			if (full[size] && !(big && this.places.has(task))) continue;
			const answer = this.admit(job);
			if (answer === 'full') full[size] = true;
			if (answer !== 'begin') continue;
			this.drop(job);
			if (single) task.working.single++;
			job.start();
		}
	}

	/** `full`: there's no room. `taken`: another task uses what only one can, which needn't stop the others. */
	private admit({ task, tool, big, memory, worker }: Job): 'begin' | 'full' | 'taken' {
		const { room } = this;
		if (!big) {
			if (this.memory + memory > room.small || (worker && this.workers >= room.workers))
				return 'full';
			this.memory += memory;
			if (worker) this.workers++;
			return 'begin';
		}
		// What the later steps need, it has to have from the start: two tasks could wait for each other in the middle.
		const place = this.placeFor(task, [tool, ...this.bigSteps(task)], memory);
		const others = [...this.places].flatMap(([other, taken]) => (other === task ? [] : [taken]));
		if (others.some((other) => other.alone.some((what) => place.alone.includes(what))))
			return 'taken';
		if (others.length && !this.places.has(task)) {
			const used = sum(others.map((other) => other.memory));
			if (others.length >= room.places || used + place.memory > room.big) return 'full';
		}
		this.places.set(task, place);
		task.working.big++;
		return 'begin';
	}

	private leave({ task, big, single, memory, worker }: Job): void {
		if (single) task.working.single--;
		if (big) {
			task.working.big--;
			this.review(task);
		} else {
			this.memory -= memory;
			if (worker) this.workers--;
		}
		this.next();
	}

	private drop(job: Job): void {
		this.waiting = this.waiting.filter((other) => other !== job);
	}
}
