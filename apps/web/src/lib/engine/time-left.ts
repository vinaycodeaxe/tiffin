/** How much of a step was done at a moment, in milliseconds of work. */
export interface Sample {
	at: number;
	share: number;
}

/** Before this much of a step, a number would be a guess. Of a very long one, less will do after a while. */
const LEAST = [
	{ share: 0.03, ms: 8000 },
	{ share: 0.005, ms: 30_000 }
];
/** The latest work counts, so that the estimate follows when it gets slower or faster: this share, but not too little. */
const LATEST = { share: 0.4, ms: 15_000 };

/** Adds how far the step is now. One sample a second is enough. */
export function sampled(samples: Sample[], at: number, share: number): Sample[] {
	const [before, last] = samples.slice(-2);
	if (samples.length && share <= samples.at(-1)!.share) return samples;
	const close = last && last.at - before!.at < 1000;
	return [...(close ? samples.slice(0, -1) : samples), { at, share }];
}

/** How many milliseconds a step still takes, going by its speed, or null while nobody can tell. */
export function timeLeft(samples: readonly Sample[], now: number): number | null {
	const first = samples[0];
	const last = samples.at(-1);
	if (!first || !last || last.share <= first.share) return null;
	if (!LEAST.some(({ share, ms }) => last.share >= share && now - first.at >= ms)) return null;
	const since = last.at - Math.max(LATEST.ms, LATEST.share * (last.at - first.at));
	let index = samples.length - 1;
	while (index > 0 && samples[index]!.at > since) index--;
	const from = samples[index]!;
	const took = last.at - from.at;
	// Some work moves in jumps. Only a silence much longer than between those means that it got slower.
	const usual = (2 * took) / (samples.length - 1 - index);
	const silent = now - last.at;
	const speed = (last.share - from.share) / (took + Math.max(0, silent - usual));
	return Math.max(0, (1 - last.share) / speed - Math.min(silent, usual));
}

/** What the screen says: whole minutes, or 0 for less than one, and since when. */
export interface Shown {
	minutes: number;
	at: number;
}

const MINUTE = 60_000;
/** Rounded up. Above an hour in steps of five, as nobody can tell more exactly. */
function whole(ms: number): number {
	if (ms <= MINUTE) return 0;
	const minutes = Math.ceil(ms / MINUTE);
	return minutes > 60 ? Math.ceil(minutes / 5) * 5 : minutes;
}

/** Keeps the number calm: a new one every five seconds at most, and a higher one only when it's clearly longer. */
export function steady(shown: Shown | null, left: number | null, now: number): Shown | null {
	if (left === null) return shown;
	const minutes = whole(left);
	if (!shown) return { minutes, at: now };
	const longer = Math.max(1, shown.minutes) + Math.max(0.5, shown.minutes / 5);
	if (now - shown.at < 5000 || minutes === shown.minutes) return shown;
	return minutes > shown.minutes && left < longer * MINUTE ? shown : { minutes, at: now };
}
