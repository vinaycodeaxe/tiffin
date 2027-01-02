/** The macros and files in an old .ppt: one long stream of records, in which they're packed as files of their own. */
import { unzlibSync } from 'fflate';
import { viewOf } from '../archive';

/** What's packed in it: a project with macros, or an object from another program. */
const OBJECT = 0x1011;
const MAX_OBJECT = 64 * 1024 * 1024;

export function objectsIn(stream: Uint8Array): Uint8Array[] {
	const view = viewOf(stream);
	const out: Uint8Array[] = [];
	for (let at = 0; at + 8 <= stream.length && out.length < 500; ) {
		const packed = view.getUint16(at, true) >> 4 === 1;
		const type = view.getUint16(at + 2, true);
		const size = view.getUint32(at + 4, true);
		const body = stream.subarray(at + 8, at + 8 + size);
		if (type === OBJECT && body.length > 4) {
			try {
				const length = viewOf(body).getUint32(0, true);
				if (packed && length <= MAX_OBJECT) out.push(unzlibSync(body.subarray(4), { out: new Uint8Array(length) }));
				else if (!packed) out.push(body);
			} catch {
				// The others can still be read.
			}
		}
		at += 8 + size;
	}
	return out;
}
