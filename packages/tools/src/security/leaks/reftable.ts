/** Git's newer store for branches, tags and the stash ("reftable"), which Git 3 uses for new repositories. */
import { inflateSync } from 'fflate';

const MAGIC = 0x52454654;
const [REF, LOG, INDEX] = [0x72, 0x67, 0x69];
const LATIN = new TextDecoder('latin1');
const MOST = 500 * 1024 * 1024;

/**
 * Adds the objects that the references in one file lead to, and those in the log of the stash, which has its older entries.
 * Files come in order: a later one replaces what an earlier one says, or takes it away.
 */
export function readTable(file: Uint8Array, size: number, found: Map<string, Uint8Array[]>): void {
	const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
	const head = file[4] === 1 ? 24 : 28;
	const end = file.length - head - 44;
	if (end < head || view.getUint32(0) !== MAGIC || view.getUint32(end) !== MAGIC) throw new Error('reftable');

	type Take = (length: number) => Uint8Array;
	function records(bytes: Uint8Array, from: number, each: (name: string, type: number, number: () => number, take: Take) => void): void {
		let at = from;
		// Its last bytes say how many places it has where a name is written in full. They're listed before that.
		const last = bytes.length - 2 - 3 * ((bytes.at(-2)! << 8) | bytes.at(-1)!);
		const number = () => {
			let value = bytes[at]! & 127;
			while (bytes[at++]! & 128) value = (value + 1) * 128 + (bytes[at]! & 127);
			return value;
		};
		const take: Take = (length) => bytes.subarray(at, (at += length));
		for (let name = ''; at < last; ) {
			const same = number();
			const rest = number();
			name = name.slice(0, same) + LATIN.decode(take(rest >> 3));
			each(name, rest & 7, number, take);
		}
	}
	const keep = (name: string, ids: Uint8Array[]) => void (ids.length ? found.set(name, ids) : found.delete(name));
	const lengthAt = (at: number) => view.getUint32(at) & 0xffffff;

	const aligned = lengthAt(4);
	for (let start = 0; start < end; ) {
		const at = start || head;
		if (file[at] !== REF) break;
		const length = lengthAt(at);
		records(file.subarray(start, start + length), at - start + 4, (name, type, number, take) => {
			number();
			if (type === 3) take(number());
			else keep(name, Array.from({ length: type }, () => take(size)));
		});
		start += aligned || Math.max(length, 1);
	}

	const seen = new Set<number>();
	let unpacked = 0;
	function logs(at: number): void {
		if (seen.has(at) || at >= end) return;
		seen.add(at);
		const length = lengthAt(at);
		if (file[at] === INDEX) records(file.subarray(at, at + length), 4, (_, __, number) => logs(number()));
		if (file[at] !== LOG) return;
		if ((unpacked += length) > MOST) throw new Error('reftable');
		records(inflateSync(file.subarray(at + 6, end), { out: new Uint8Array(length - 4) }), 0, (name, type, number, take) => {
			if (!type) return keep(name, []);
			take(size);
			const id = take(size);
			// Who it was, their address, when, the time zone, and what they did.
			take(number());
			take(number());
			number();
			take(2);
			take(number());
			if (name.startsWith('refs/stash\0')) keep(name, [id]);
		});
	}
	const [first, index] = [24, 32].map((at) => Number(view.getBigUint64(end + head + at))) as [number, number];
	logs(index || first || head);
}
