import type { TFile } from '@tiffin/core';
import { writePng } from './png-raw';
import { yaraExamples } from './yara';

/** Files to try the examples with. Each rule finds something in them, and one file has nothing to find. */
export async function yaraSample(): Promise<{ source: string; files: TFile[] }> {
	const samples = Uint8Array.from({ length: 24 * 24 * 3 }, (_, i) => 90 + 5 * (i % 24) + 20 * (i % 3));
	const png = await writePng({ width: 24, height: 24, channels: 'rgb', depth: 8, samples });
	const file = (name: string, type: string, part: string | Uint8Array<ArrayBuffer>): TFile => ({ name, type, blob: new Blob([part], { type }) });
	return {
		source: yaraExamples.map(({ source }) => source).join('\n'),
		files: [
			file('picture.png', 'image/png', png),
			file('notes.txt', 'text/plain', png),
			file('menu.txt', 'text/plain', 'Lunch on Monday\nRice, dal and curd  ₹ 120\n\nLunch on Tuesday\nLemon rice  ₹ 90\n'),
			file('noise.bin', 'application/octet-stream', crypto.getRandomValues(new Uint8Array(4096))),
			file('letter.txt', 'text/plain', 'Dear Asha, thank you for the tiffin box.\n')
		]
	};
}
