/** Credit-weighted grade averages (SGPA and CGPA), kept as exact fractions until they are shown. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { decimal, rounded, scaled, type Rational } from './rational';

export interface Grade {
	id: string;
	name: string;
	points: string;
}
export interface Subject {
	name: string;
	credits: string;
	/** A Grade id, OWN_POINTS, or '' until one is chosen. */
	grade: string;
	points: string;
}
export interface Semester {
	mode: 'subjects' | 'sgpa';
	subjects: Subject[];
	/** Used instead of subjects for a semester that is already graded. */
	sgpa: string;
	credits: string;
}

export const MAX_SEMESTERS = 12;
export const MAX_SUBJECTS = 15;
export const MAX_GRADES = 15;
export const OWN_POINTS = 'own';

/** Letters and points from the UGC's model for choice-based credit courses. Universities can set others. */
export const modelGrades = (): Grade[] =>
	[['O', '10'], ['A+', '9'], ['A', '8'], ['B+', '7'], ['B', '6'], ['C', '5'], ['P', '4'], ['F', '0'], ['Ab', '0']]
		.map(([name, points]) => ({ id: name!, name: name!, points: points! }));

// Credits are held in hundredths and grade points in thousandths, so their products are whole numbers.
function within(text: string, places: number, max: number, label: UiMessage): bigint {
	const n = scaled(text, places, label);
	if (n < 0n || n > BigInt(max) * 10n ** BigInt(places))
		throw new ToolError(phrase('{label}: use a number from 0 to {max}.', { label: phrase(label), max }));
	return n;
}
const pointsOf = (text: string, label: UiMessage) => within(text, 3, 100, label);
const creditsOf = (text: string, label: UiMessage) => within(text, 2, 999, label);

export interface Term {
	/** Hundredths of a credit. */
	credits: bigint;
	/** Credits × points, in hundred-thousandths. */
	earned: bigint;
	sgpa: Rational | null;
}
export interface Transcript {
	terms: Term[];
	credits: bigint;
	earned: bigint;
	cgpa: Rational | null;
	/** The highest point on the scale, in thousandths. */
	top: bigint;
	/** Rows with something entered but no credits or grade yet. */
	unfinished: number;
}

/** Zero-credit courses add nothing. Without any credits an average doesn't exist, rather than being zero. */
const average = (earned: bigint, credits: bigint): Rational | null => (credits ? { n: earned, d: credits * 1000n } : null);

/** A CGPA someone already has. The credits behind it and the top of the scale are only needed to plan a target. */
export function knownCgpa(cgpa: string, credits = '', best = '10'): Transcript {
	const points = pointsOf(cgpa, 'CGPA');
	const weight = credits.trim() ? creditsOf(credits, uiLabel('Credits so far')) : 0n;
	return {
		terms: [], credits: weight, earned: weight * points, cgpa: { n: points, d: 1000n },
		top: pointsOf(best, uiLabel('Highest grade point')), unfinished: 0
	};
}

export function transcript(scale: Grade[], semesters: Semester[]): Transcript {
	const grades = new Map(
		scale.map((g) => [g.id, pointsOf(g.points, phrase('Points for grade {grade}', { grade: g.name.trim() || '?' }))])
	);
	let top = [...grades.values()].reduce((a, b) => (b > a ? b : a), 0n);
	let unfinished = 0;
	const terms = semesters.map((semester, i): Term => {
		if (semester.mode === 'sgpa') {
			const at = { index: i + 1 };
			if (!semester.sgpa.trim() || !semester.credits.trim()) {
				if (semester.sgpa.trim() || semester.credits.trim()) unfinished++;
				return { credits: 0n, earned: 0n, sgpa: null };
			}
			const credits = creditsOf(semester.credits, phrase('Credits for semester {index}', at));
			const earned = credits * pointsOf(semester.sgpa, phrase('SGPA for semester {index}', at));
			return { credits, earned, sgpa: average(earned, credits) };
		}
		let credits = 0n;
		let earned = 0n;
		semester.subjects.forEach((subject, j) => {
			const at = { index: i + 1, subject: j + 1 };
			const own = subject.grade === OWN_POINTS;
			const graded = own ? subject.points.trim() : grades.has(subject.grade);
			if (!subject.credits.trim() || !graded) {
				if (subject.credits.trim() || subject.grade || subject.name.trim()) unfinished++;
				return;
			}
			const weight = creditsOf(subject.credits, phrase('Credits for semester {index}, subject {subject}', at));
			const points = own
				? pointsOf(subject.points, phrase('Points for semester {index}, subject {subject}', at))
				: grades.get(subject.grade)!;
			if (points > top) top = points;
			credits += weight;
			earned += weight * points;
		});
		return { credits, earned, sgpa: average(earned, credits) };
	});
	const credits = terms.reduce((sum, t) => sum + t.credits, 0n);
	const earned = terms.reduce((sum, t) => sum + t.earned, 0n);
	return { terms, credits, earned, cgpa: average(earned, credits), top, unfinished };
}

/** Two decimal places, as the UGC guidelines report SGPA and CGPA. */
export const gradeText = (value: Rational) => decimal(value, 2, true);
/** The CGPA a grade card prints, which is the one percentage rules start from. */
export const printedCgpa = ({ n, d }: Rational): Rational => ({ n: rounded({ n: n * 100n, d }), d: 100n });
export const creditText = (hundredths: bigint) => decimal({ n: hundredths, d: 100n }, 2);

/** percentage = CGPA × multiply + add. A negative `add` covers rules like (CGPA − 0.75) × 10. */
export function gradePercentage(cgpa: Rational, multiply: string, add: string): Rational {
	const times = scaled(multiply, 4, uiLabel('Multiply CGPA by'));
	const plus = scaled(add.trim() || '0', 4, uiLabel('Then add'));
	return { n: cgpa.n * times + plus * cgpa.d, d: cgpa.d * 10000n };
}

export type Needed =
	| { state: 'met' }
	| { state: 'open'; sgpa: string }
	/** Even the top grade in every remaining credit falls short; `best` is the CGPA that would give. */
	| { state: 'out'; best: string };

export function neededSgpa(record: Transcript, target: string, remaining: string): Needed {
	const goal = pointsOf(target, uiLabel('Target CGPA'));
	const credits = creditsOf(remaining, uiLabel('Credits still to come'));
	if (!credits) throw new ToolError('Enter the credits still to come, more than zero.');
	const total = record.credits + credits;
	const missing = goal * total - record.earned;
	if (missing <= 0n) return { state: 'met' };
	if (missing > record.top * credits) {
		// Round down: never promise a CGPA that even full marks wouldn't reach.
		const best = (record.earned + record.top * credits) / (total * 10n);
		return { state: 'out', best: decimal({ n: best, d: 100n }, 2, true) };
	}
	// Round up, so an SGPA of exactly this much is enough.
	const step = credits * 10n;
	const sgpa = (missing + step - 1n) / step;
	return { state: 'open', sgpa: sgpa * 10n > record.top ? decimal({ n: record.top, d: 1000n }, 3) : decimal({ n: sgpa, d: 100n }, 2, true) };
}
