import { describe, expect, it } from 'vitest';
import { bytesOf, streamOf } from '../src/lib/util';

const MB = 2 ** 20;

/** Safari can't read more than 100 MB at once of a Blob in memory. */
class Safari extends Blob {
	private readable() {
		if (this.size > 100 * MB) throw new DOMException('The I/O read operation failed.', 'NotReadableError');
	}
	override async arrayBuffer() {
		this.readable();
		return super.arrayBuffer();
	}
	override stream() {
		this.readable();
		return super.stream();
	}
	override slice(start?: number, end?: number) {
		return new Safari([super.slice(start, end)]);
	}
}

describe('a large result of another step', () => {
	const piece = new Uint8Array(MB).map((_, i) => i % 251);
	const large = new Safari(Array.from({ length: 150 }, () => piece));
	const isRight = (bytes: Uint8Array, at: number) => [0, 1, bytes.length - 1].every((i) => bytes[i] === piece[(at + i) % MB]);

	it('can be read as a whole and as a stream', async () => {
		await expect(large.arrayBuffer()).rejects.toMatchObject({ name: 'NotReadableError' });
		const bytes = await bytesOf(large);
		expect([bytes.length, isRight(bytes.subarray(64 * MB - 2), 64 * MB - 2)]).toEqual([large.size, true]);

		let length = 0;
		for await (const part of streamOf(large) as unknown as AsyncIterable<Uint8Array>) {
			if (!isRight(part, length)) throw new Error(`The part at ${length} is wrong.`);
			length += part.length;
		}
		expect(length).toBe(large.size);
	});

	it('is let go when somebody stops in the middle', async () => {
		const reader = streamOf(large).getReader();
		expect((await reader.read()).done).toBe(false);
		await reader.cancel();
		expect((await reader.read()).done).toBe(true);
	});
});
