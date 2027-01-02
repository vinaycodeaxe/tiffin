/** The names of the classes in an app's code (classes.dex), and the texts in it. Nothing in it runs. */
import { Unreadable, viewOf } from '../archive';

const utf8 = new TextDecoder();
const START = 0x6465780a; // "dex\n"

/** Since Android 16, one file can have several of these, one after another. Places count from the start of the file. */
function* headers(view: DataView): Generator<number> {
	for (let at = 0; at + 112 <= view.byteLength && view.getUint32(at) === START; ) {
		yield at;
		const size = view.getUint32(at + 32, true);
		if (view.getUint32(at + 36, true) < 120 || size < 112) return;
		at += size;
	}
}

/** Where a text starts, and how long it is. Its length in letters comes first, and a zero after it. -1 when it's too long. */
function place(bytes: Uint8Array, view: DataView, strings: number, index: number, longest: number): [from: number, size: number] {
	let at = view.getUint32(strings + index * 4, true);
	while (view.getUint8(at++) & 0x80);
	return [at, bytes.subarray(at, at + longest).indexOf(0)];
}

/**
 * Each entry and each text has its own place in the file, so together they're no longer than it is. Code that shares them would
 * have them read again and again. Some of that is allowed, for several pieces of code in one file.
 */
function budget(bytes: Uint8Array): (size: number) => void {
	let left = bytes.length * 4;
	return (size) => {
		if ((left -= 4 + size) < 0) throw new Unreadable('Its lists are too long');
	};
}

/** Calls `found` with each class that this code has, as android.app.Activity. */
export function readClasses(bytes: Uint8Array, found: (name: string) => void): void {
	const view = viewOf(bytes);
	const spend = budget(bytes);
	for (const start of headers(view)) {
		const strings = view.getUint32(start + 60, true);
		const types = view.getUint32(start + 68, true);
		const count = view.getUint32(start + 96, true);
		const classes = view.getUint32(start + 100, true);
		for (let i = 0; i < count && classes + i * 32 + 4 <= bytes.length; i++) {
			const [from, size] = place(bytes, view, strings, view.getUint32(types + view.getUint32(classes + i * 32, true) * 4, true), 1000);
			spend(size < 0 ? 1000 : size);
			// Lcom/example/Main;
			if (size > 2) found(utf8.decode(bytes.subarray(from + 1, from + size - 1)).replaceAll('/', '.'));
		}
	}
}

/** Calls `found` with each short text in the code that has only letters, digits and signs. */
export function readTexts(bytes: Uint8Array, found: (text: string) => void): void {
	const view = viewOf(bytes);
	const spend = budget(bytes);
	for (const start of headers(view)) {
		const count = view.getUint32(start + 56, true);
		const strings = view.getUint32(start + 60, true);
		for (let i = 0; i < count && strings + i * 4 + 4 <= bytes.length; i++) {
			const [from, size] = place(bytes, view, strings, i, 400);
			spend(size < 0 ? 400 : size);
			if (size < 7) continue;
			let text = '';
			for (let at = from; at < from + size; at++) {
				const c = bytes[at]!;
				if (c <= 32 || c >= 127) break;
				text += String.fromCharCode(c);
			}
			if (text.length === size) found(text);
		}
	}
}
