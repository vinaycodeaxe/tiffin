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
/** After fewer steps forward than this, the next one can take any time. */
const FEW = 5;
/**
 * People remember the first number, and the beginning is often faster or slower than the rest. So it waits until a tenth
 * of the whole is over, though not much longer than this. Once there is a number, half of that will do.
 */
const EARLY = { first: 0.1, then: 0.05, ms: 45_000 };
/** The latest work counts, so that the estimate follows when it gets slower or faster: this share, but not too little. */
const LATEST = { share: 0.4, ms: 15_000 };
/** A silence of this long, and three times as long as any that has happened twice, says that something else goes on. */
const PAUSE = 15_000;

/** Adds how far the step is now. One sample a second is enough. */
export function sampled(samples: Sample[], at: number, share: number): Sample[] {
	const [before, last] = samples.slice(-2);
	if (samples.length && share <= samples.at(-1)!.share) return samples;
	const close = last && last.at - before!.at < 1000;
	return [...(close ? samples.slice(0, -1) : samples), { at, share }];
}

/** How many milliseconds a step still takes, going by its speed, or null while nobody can tell. `shown`: there is a number. */
export function timeLeft(samples: readonly Sample[], now: number, shown = false): number | null {
	// Work that moves in jumps is silent between them. What has happened twice is usual.
	let [longest, usual, begin, slower] = [0, 0, 0, 0];
	for (let i = 1; i < samples.length; i++) {
		const silence = samples[i]!.at - samples[i - 1]!.at;
		if (!slower && silence > Math.max(PAUSE, 3 * usual)) slower = i - 1;
		if (silence > longest) [longest, usual, begin] = [silence, longest, i];
		else if (silence > usual) usual = silence;
	}
	const pause = Math.max(PAUSE, 3 * usual);
	// What comes after the one pause can be other work, so the speed is measured from there. If such pauses have come again,
	// the work has got slower with the first of them.
	if (longest <= pause) begin = slower;
	const first = samples[begin];
	const last = samples.at(-1);
	if (!first || !last || samples.length - 1 - begin < FEW || now - last.at > pause) return null;
	if (!LEAST.some(({ share, ms }) => last.share >= share && now - first.at >= ms)) return null;
	const since = last.at - Math.max(LATEST.ms, LATEST.share * (last.at - first.at));
	let index = samples.length - FEW;
	while (index > begin && samples[index]!.at > since) index--;
	const from = samples[index]!;
	const speed = (last.share - from.share) / (last.at - from.at);
	const left = Math.max(0, (1 - last.share) / speed - Math.min(now - last.at, usual));
	const worked = now - first.at;
	const enough = (shown ? EARLY.then : EARLY.first) * (worked + left);
	return worked < Math.min(EARLY.ms, enough) ? null : left;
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
	if (left === null) return null;
	const minutes = whole(left);
	if (!shown) return { minutes, at: now };
	const longer = Math.max(1, shown.minutes) + Math.max(0.5, shown.minutes / 5);
	if (now - shown.at < 5000 || minutes === shown.minutes) return shown;
	return minutes > shown.minutes && left < longer * MINUTE ? shown : { minutes, at: now };
}
