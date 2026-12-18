import { phrase, ToolError, type DeviceInfo } from '@tiffin/core';
import { GIFEncoder } from 'gifenc';
import { MAX_SIDE } from './creator';
import { throwIfAborted, tick, u8Part } from './util';

export const gifFileMB = 12;
export const gifFrameLimit = 120;
export const gifPixelBudget = (device: DeviceInfo) =>
	device.platform === 'desktop' && device.memoryBudget > 256 * 1024 * 1024 ? 12 : 4;

export interface GifFrame {
	rgba: Uint8ClampedArray<ArrayBuffer>;
	delay: number;
	disposal: number;
	transparent: number | null;
}

export interface Animation {
	width: number;
	height: number;
	frames: GifFrame[];
}

function damaged(): never {
	throw new ToolError('This GIF is damaged or incomplete. Try another copy.');
}

/** GIF LZW codes are packed low bit first and grow to 12 bits. Never expand past the image rectangle. */
function decodeIndices(data: Uint8Array, minimum: number, size: number) {
	if (minimum < 2 || minimum > 8) damaged();
	const clear = 1 << minimum;
	const end = clear + 1;
	const prefix = new Uint16Array(4096);
	const suffix = new Uint8Array(4096);
	const stack = new Uint8Array(4096);
	const output = new Uint8Array(size);
	let width = minimum + 1;
	let next = end + 1;
	let previous = -1;
	let first = 0;
	let written = 0;
	let bit = 0;
	while (bit + width <= data.length * 8) {
		const i = bit >>> 3;
		const bits = data[i]! | ((data[i + 1] ?? 0) << 8) | ((data[i + 2] ?? 0) << 16);
		const code = (bits >>> (bit & 7)) & ((1 << width) - 1);
		bit += width;
		if (code === clear) {
			width = minimum + 1;
			next = end + 1;
			previous = -1;
			continue;
		}
		if (code === end) {
			if (written !== size) damaged();
			return output;
		}
		if (code > next || (previous === -1 && code >= clear)) damaged();
		let index = code;
		let depth = 0;
		// The encoder can refer to the entry we are just about to add.
		if (index === next) {
			stack[depth++] = first;
			index = previous;
		}
		while (index >= clear) {
			stack[depth++] = suffix[index]!;
			index = prefix[index]!;
		}
		if (written + depth >= size) damaged();
		first = index;
		output[written++] = first;
		while (depth) output[written++] = stack[--depth]!;
		if (previous !== -1 && next < 4096) {
			prefix[next] = previous;
			suffix[next++] = first;
			if (next === 1 << width && width < 12) width++;
		}
		previous = code;
	}
	return damaged();
}

const interlaced = [[0, 8], [4, 8], [2, 4], [1, 2]] as const;
const sequential = [[0, 1]] as const;

/** Retain full logical screens, not deltas. No browser animation clock or WebCodecs required. */
export async function openGif(blob: Blob, device: DeviceInfo, signal: AbortSignal): Promise<Animation> {
	throwIfAborted(signal);
	if (blob.size > gifFileMB * 1e6) throw new ToolError(phrase('Choose a GIF up to {gifFileMB} MB.', { gifFileMB }));
	const bytes = new Uint8Array(await blob.arrayBuffer());
	throwIfAborted(signal);
	let at = 0;
	function byte() {
		return bytes[at++] ?? damaged();
	}
	const word = () => byte() | (byte() << 8);
	function blocks() {
		const start = at;
		for (let n = byte(); n; n = byte()) at += n;
		return bytes.subarray(start, at);
	}
	function palette(flags: number) {
		if (!(flags & 0x80)) return;
		const data = new Uint8Array(4 * (2 << (flags & 7)));
		for (let i = 0; i < data.length; i += 4) {
			data[i] = byte();
			data[i + 1] = byte();
			data[i + 2] = byte();
			data[i + 3] = 255;
		}
		return new Uint32Array(data.buffer);
	}

	if (!/^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6))))
		throw new ToolError('Choose a GIF image (GIF87a or GIF89a).');
	at = 6;
	const width = word();
	const height = word();
	const area = width * height;
	if (!area) damaged();
	if (width > MAX_SIDE || height > MAX_SIDE || area > 4_000_000)
		throw new ToolError(phrase('GIF too large. Use up to {MAX_SIDE} px per side and 4 megapixels per frame.', { MAX_SIDE }));
	const budget = gifPixelBudget(device);
	const flags = byte();
	const backgroundIndex = byte();
	byte(); // Pixel aspect ratio
	const global = palette(flags);
	const background = global?.[backgroundIndex] ?? 0;
	const screen = new Uint32Array(area);
	const frames: GifFrame[] = [];
	let delay = 0;
	let disposal = 0;
	let transparent: number | null = null;
	for (;;) {
		const block = byte();
		if (block === 0x3b) break;
		if (block === 0x21) {
			const label = byte();
			if (label === 0x01) throw new ToolError('This GIF uses plain-text overlays, which cannot be rendered here.');
			if (label !== 0xf9) {
				blocks();
				continue;
			}
			if (byte() !== 4) damaged();
			const control = byte();
			disposal = (control >> 2) & 7;
			if (disposal > 3) throw new ToolError('This GIF uses an unsupported frame disposal method.');
			delay = word() * 10;
			const index = byte();
			transparent = control & 1 ? index : null;
			if (byte() !== 0) damaged();
			continue;
		}
		if (block !== 0x2c) damaged();
		if (frames.length >= gifFrameLimit) throw new ToolError(phrase('Use a GIF with at most {gifFrameLimit} frames.', { gifFrameLimit }));
		if ((frames.length + 1) * area > budget * 1e6)
			throw new ToolError(phrase('Use up to {budget} megapixels across all full GIF frames on this device.', { budget }));
		if (frames.length && (area > 100_000 || frames.length % 8 === 0)) await tick();
		throwIfAborted(signal);
		const left = word();
		const top = word();
		const w = word();
		const h = word();
		if (!w || !h || left + w > width || top + h > height) damaged();
		const descriptor = byte();
		const colours = palette(descriptor) ?? global;
		if (!colours) damaged();
		const minimum = byte();
		const payload = blocks();
		const data = new Uint8Array(payload.length);
		let size = 0;
		for (let i = 0; payload[i];) {
			const length = payload[i++]!;
			data.set(payload.subarray(i, i + length), size);
			i += length;
			size += length;
		}
		const indices = decodeIndices(data.subarray(0, size), minimum, w * h);
		const clearTo = transparent === null ? background : 0;
		if (!frames.length) screen.fill(clearTo);
		const rendered = screen.slice();
		let pixel = 0;
		for (const [start, step] of descriptor & 0x40 ? interlaced : sequential) {
			for (let row = start; row < h; row += step) {
				const line = (top + row) * width + left;
				for (let x = 0; x < w; x++) {
					const index = indices[pixel++]!;
					if (index !== transparent) rendered[line + x] = colours[index] ?? damaged();
				}
			}
		}
		frames.push({ rgba: new Uint8ClampedArray(rendered.buffer), delay, disposal, transparent });
		// Disposal 3 uses the untouched pre-frame screen. Disposal 2 clears only this rectangle.
		if (disposal === 2) {
			for (let y = top; y < top + h; y++) screen.fill(clearTo, y * width + left, y * width + left + w);
		} else if (disposal !== 3) screen.set(rendered);
		delay = disposal = 0;
		transparent = null;
	}
	if (!frames.length) throw new ToolError('No image frames were found in this GIF.');
	return { width, height, frames };
}

// Original 5 × 7 lettering. The example takes the same decode and export path as a selected file.
const cards = [
	['S', 700, ['01111', '10000', '10000', '01110', '00001', '00001', '11110']],
	['I', 180, ['11111', '00100', '00100', '00100', '00100', '00100', '11111']],
	['U', 600, ['10001', '10001', '10001', '10001', '10001', '10001', '01110']],
	['X', 240, ['10001', '10001', '01010', '00100', '01010', '10001', '10001']],
	['N', 800, ['10001', '11001', '11001', '10101', '10011', '10011', '10001']]
] as const;

export const practiceLetters = cards.map(([letter]) => letter);

export function practiceGif() {
	const gif = GIFEncoder();
	const palette = [[20, 32, 58], [226, 249, 109]];
	for (const [, delay, rows] of cards) {
		const pixels = new Uint8Array(144 * 144);
		for (const [y, row] of rows.entries()) {
			for (let x = 0; x < row.length; x++) {
				if (row[x] !== '1') continue;
				for (let dy = 0; dy < 16; dy++) {
					const at = ((y + 1) * 16 + dy) * 144 + (x + 2) * 16;
					pixels.fill(1, at, at + 16);
				}
			}
		}
		gif.writeFrame(pixels, 144, 144, { palette, delay, repeat: -1, dispose: 1 });
	}
	gif.finish();
	return new Blob([u8Part(gif.bytes())], { type: 'image/gif' });
}
