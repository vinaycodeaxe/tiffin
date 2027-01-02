/** The macros, files and actions in an old .ppt: one long stream of records, in which files are packed on their own. */
import { unzlibSync } from 'fflate';
import { viewOf } from '../archive';

/** What's packed in it: a project with macros, or an object from another program. */
const OBJECT = 0x1011;
const MAX_OBJECT = 64 * 1024 * 1024;
/** What a click or the mouse does: a group, with a record for the kind and one for a name. */
const [ACTIONS, ACTION, TEXT] = [0x0ff2, 0x0ff3, 0x0fba];

export interface Slides {
	objects: Uint8Array[];
	/** Programs that a click starts, or only the mouse. */
	programs: string[];
	/** Macros that run when the mouse moves over something. */
	macros: string[];
	/** Objects that can't be read. */
	lost: number;
}

export function slidesIn(stream: Uint8Array): Slides {
	const view = viewOf(stream);
	const out: Slides = { objects: [], programs: [], macros: [], lost: 0 };
	/** The last kind of action, until its name follows. */
	let action: { isProgram: boolean; end: number } | undefined;
	let isOver = false;
	let end = 0;
	const keep = (text: string) => {
		if (action) (action.isProgram ? out.programs : out.macros).push(text);
		action = undefined;
	};
	let unpacked = 0;
	for (let at = 0; at + 8 <= stream.length; ) {
		const head = view.getUint16(at, true);
		const type = view.getUint16(at + 2, true);
		const size = view.getUint32(at + 4, true);
		const body = stream.subarray(at + 8, at + 8 + size);
		if (action && at >= action.end) keep('');
		if (type === OBJECT && body.length > 4) {
			try {
				const length = viewOf(body).getUint32(0, true);
				if (head >> 4 !== 1) out.objects.push(body);
				else if ((unpacked += length) <= MAX_OBJECT) out.objects.push(unzlibSync(body.subarray(4), { out: new Uint8Array(length) }));
				else out.lost++;
			} catch {
				// The others can still be read.
				out.lost++;
			}
		} else if (type === ACTIONS) [isOver, end] = [head >> 4 === 1, at + 8 + size];
		else if (type === ACTION && body.length > 8 && (body[8] === 2 || (body[8] === 1 && isOver))) action = { isProgram: body[8] === 2, end };
		else if (type === TEXT && action) keep(new TextDecoder('utf-16le').decode(body).slice(0, 2000));
		// A group has other records in it.
		at += 8 + ((head & 15) === 15 ? 0 : size);
	}
	keep('');
	return out;
}
