/** One picture to hide something in, and one to look into. Both stay open in the worker with all their pixels. */
import { detectDevice, phrase, ToolError, type TFile, type UiMessage } from '@tiffin/core';
import { cachedPages } from '@tiffin/tools/lib/file-pages';
import { fileParts } from '@tiffin/tools/lib/file-parts';
import { createCanvas, ctx2d, decodeImage } from '@tiffin/tools/lib/image';
import {
	pictureData,
	PIXELS_MOST,
	readPng,
	readRaster,
	writePng,
	type Raster
} from '@tiffin/tools/lib/png-raw';
import { hide as hideIn, reveal, roomIn, type Hidden } from '@tiffin/tools/lib/stego';
import {
	asPicture,
	bitPlane,
	bitsOut,
	searchBits,
	type BitFind,
	type BitWay
} from '@tiffin/tools/lib/stego-bits';
import { lookInto, type Extra, type Looked } from '@tiffin/tools/lib/stego-look';
import { withSecrets } from '@tiffin/tools/lib/stego-sample';
import type { WorkContext } from '../work.js';

const PNG = 'image/png';
/** Larger files than this are hardly pictures, and would fill the memory. */
const FILE_MOST = 200 * 1024 * 1024;

const tooLarge = () =>
	new ToolError(
		'The image may be too large for this device.',
		'Try a smaller image, or use a desktop computer.'
	);

/** The numbers of a picture's pixels, without the alpha channel if nothing is see-through. */
function pixelsOf(source: ImageBitmap | OffscreenCanvas): Raster {
	const { width, height } = source;
	if (width * height > PIXELS_MOST) throw tooLarge();
	const context = ctx2d(createCanvas(width, height), true);
	context.drawImage(source, 0, 0);
	const samples = new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);
	for (let i = 3; i < samples.length; i += 4)
		if (samples[i] !== 255) return { width, height, channels: 'rgba', depth: 8, samples };
	const plain = new Uint8Array(width * height * 3);
	for (let from = 0, to = 0; from < samples.length; from += 4) {
		plain[to++] = samples[from]!;
		plain[to++] = samples[from + 1]!;
		plain[to++] = samples[from + 2]!;
	}
	return { width, height, channels: 'rgb', depth: 8, samples: plain };
}

let carrier: Raster | undefined;

/** Opens a picture to hide something in, and says how many bytes fit: openly, and with a passphrase. */
export async function open({ file }: { file: TFile }): Promise<{ room: number; locked: number }> {
	carrier = undefined;
	const bitmap = await decodeImage(file, detectDevice());
	try {
		carrier = pixelsOf(bitmap);
	} finally {
		bitmap.close();
	}
	return { room: roomIn(carrier, false), locked: roomIn(carrier, true) };
}

/** A PNG of the picture with something in it. It's read back once before anybody gets it. */
export async function hide({
	text = '',
	file,
	passphrase
}: {
	text?: string;
	file?: TFile;
	passphrase: string;
}): Promise<Blob> {
	if (!carrier) throw new ToolError('This file is no longer open. Choose it again.');
	const hidden: Hidden = file
		? { name: file.name, data: new Uint8Array(await file.blob.arrayBuffer()) }
		: { text };
	// The open picture stays as it is, so the next text starts from a clean one.
	const raster = { ...carrier, samples: carrier.samples.slice() };
	await hideIn(raster, hidden, passphrase);
	const bytes = await writePng(raster);
	const png = readPng(bytes)!;
	const back = await reveal(readRaster(pictureData(bytes, png), png.header), passphrase);
	if (!back || back === 'locked') throw new Error('What was hidden can’t be read.');
	return new Blob([bytes], { type: PNG });
}

/** What can go to the page: files as blobs, and no pixels. */
type OnPage<T> = T extends { file: Uint8Array } ? Omit<T, 'file'> & { file: Blob } : T;
/** Of a text that's too long to be shown, `text` is the start and `blob` has all of it. */
export type Shown = { text: string; blob?: Blob } | { name: string; blob: Blob };
export interface Seen extends Omit<Looked, 'extras' | 'raster'> {
	extras: OnPage<Extra>[];
	/** Something hidden with this tool. */
	ours: Shown | 'locked' | null;
	/** Why that can't be read any more. */
	damaged?: UiMessage;
	width: number;
	height: number;
	/** Letters for the channels, and how many bits each has. Empty if nothing could draw it. */
	channels: string;
	depth: number;
	/** Whether the numbers of its pixels are the ones that were saved. In a JPEG they aren't. */
	exact: boolean;
}
const shown = (hidden: Hidden): Shown =>
	'text' in hidden
		? { text: hidden.text, blob: hidden.data && new Blob([hidden.data], { type: 'text/plain' }) }
		: { name: hidden.name, blob: new Blob([hidden.data]) };

let seen: { raster: Raster; exact: boolean } | undefined;
const current = () => {
	if (!seen) throw new ToolError('This file is no longer open. Choose it again.');
	return seen.raster;
};

/** For formats that aren't read here. Colour profiles are left out, so the numbers stay what they are. */
async function draw({ name, blob }: TFile): Promise<Raster> {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(blob, {
			colorSpaceConversion: 'none',
			premultiplyAlpha: 'none',
			imageOrientation: 'none'
		} as unknown as ImageBitmapOptions);
	} catch {
		throw new ToolError(
			phrase("Couldn't open “{name}” as an image.", { name }),
			'The format may not be supported in this browser, or the file is damaged.'
		);
	}
	try {
		return pixelsOf(bitmap);
	} finally {
		bitmap.close();
	}
}

export async function look({ file }: { file: TFile }): Promise<Seen> {
	seen = undefined;
	if (file.blob.size > FILE_MOST) throw tooLarge();
	const { raster, extras, ...rest } = await lookInto(new Uint8Array(await file.blob.arrayBuffer()));
	let drawn = raster;
	try {
		drawn ??= await draw(file);
	} catch (error) {
		// What's wrong with a file can keep a browser from drawing it. Then that's what there is to say.
		if (!extras.length) throw error;
	}
	const exact = !!raster || /^(GIF|WebP|AVIF|JPEG XL)$/.test(rest.format);
	if (drawn) seen = { raster: drawn, exact };
	let damaged: UiMessage | undefined;
	const found =
		drawn && exact
			? await reveal(drawn).catch((error: unknown) => {
					if (error instanceof ToolError) damaged = error.description;
					return null;
				})
			: null;
	return {
		...rest,
		extras: extras.map((extra) =>
			'file' in extra ? { ...extra, file: new Blob([extra.file], { type: PNG }) } : extra
		),
		ours: found && found !== 'locked' ? shown(found) : found,
		damaged,
		width: drawn?.width ?? 0,
		height: drawn?.height ?? 0,
		channels: drawn?.channels ?? '',
		depth: drawn?.depth ?? 8,
		exact
	};
}

export async function unlock({ passphrase }: { passphrase: string }): Promise<Shown> {
	const found = await reveal(current(), passphrase);
	if (!found || found === 'locked') throw new ToolError('Enter the passphrase.');
	return shown(found);
}

/** Tries the usual ways to hide something in the lowest bits. */
export const bits = (_: object, ctx: WorkContext): Promise<BitFind[]> =>
	seen?.exact ? searchBits(seen.raster, (done) => ctx.progress(done)) : Promise.resolve([]);

/** Everything that comes out of the picture one way from `at` on, or only the file that starts there. */
export async function extract({
	way,
	at,
	file
}: {
	way: BitWay;
	at: number;
	file: boolean;
}): Promise<Blob> {
	const all = bitsOut(current(), way);
	const blob = new Blob([all]);
	if (!file) return blob.slice(at);
	const pages = cachedPages(all.length, (from, to) => all.slice(from, to));
	const part = (await fileParts(blob, pages)).parts.find((other) => other.at === at);
	return blob.slice(at, part ? part.at + part.length : undefined);
}

/** One bit of one channel in black and white, or the picture itself. */
export function plane({ channel, bit }: { channel: string; bit: number }): Promise<ImageBitmap> {
	const raster = current();
	const { width, height } = raster;
	const data = channel ? bitPlane(raster, channel, bit) : asPicture(raster);
	return createImageBitmap(new ImageData(data, width, height));
}

/** A picture to try the tool with. With `secrets`, there are four of them in it. */
export async function sample({ secrets }: { secrets: boolean }): Promise<Blob> {
	const canvas = createCanvas(480, secrets ? 340 : 270);
	const g = ctx2d(canvas, true);
	const sky = g.createLinearGradient(0, 0, 0, 220);
	sky.addColorStop(0, '#22345c');
	sky.addColorStop(0.6, '#c8667a');
	sky.addColorStop(1, '#f6b26b');
	g.fillStyle = sky;
	g.fillRect(0, 0, 480, 340);
	g.fillStyle = '#ffe6a8';
	g.beginPath();
	g.arc(350, 150, 34, 0, 7);
	g.fill();
	for (const [colour, height, wave] of [
		['#5b4a72', 190, 60],
		['#37375c', 215, 90],
		['#1f2744', 240, 130]
	] as const) {
		g.fillStyle = colour;
		g.beginPath();
		g.moveTo(0, 340);
		for (let x = 0; x <= 480; x += 4)
			g.lineTo(x, height - 22 * Math.sin(x / wave) - 9 * Math.sin(x / 23 + wave));
		g.lineTo(480, 340);
		g.fill();
	}
	// A tiffin box on the hill.
	g.fillStyle = '#c6f432';
	for (const y of [176, 194, 212]) {
		g.beginPath();
		g.roundRect(96, y, 62, 16, 4);
		g.fill();
	}
	g.strokeStyle = '#dfe6f5';
	g.lineWidth = 4;
	g.beginPath();
	g.roundRect(88, 152, 78, 78, 12);
	g.stroke();
	if (secrets) {
		g.fillStyle = '#f2f5ff';
		g.font = '600 24px sans-serif';
		g.textAlign = 'center';
		g.fillText('This part was hidden.', 240, 312);
	}
	const raster = pixelsOf(canvas);
	return new Blob([secrets ? await withSecrets(raster) : await writePng(raster)], { type: PNG });
}
