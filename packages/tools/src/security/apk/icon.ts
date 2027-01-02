/**
 * An app's icon as a picture. Newer apps have no picture file but a drawing in Android's own XML, which becomes an SVG here.
 * Only numbers, colours and paths get into it, and a page shows it as an image, where nothing in it can run.
 */
import { bytesToBase64 } from '../../lib/codec';
import { imageSizeFromHeader } from '../../lib/imagesize';
import type { Apk } from './app';
import { Unreadable } from '../archive';
import { attribute, DYNAMIC, named, numberOf, readXml, REFERENCE, STRING, type Attribute, type Element } from './binary-xml';

const MAX_BYTES = 4 * 1024 * 1024;
/** All files that are read for one icon, and the letters of the drawing. A small app can name the same ones thousands of times. */
const MAX_READ = 32 * 1024 * 1024;
const MAX_DRAWING = 2_000_000;
/** More than any screen shows. A few bytes can unpack to a picture that fills the memory. */
const MAX_SIDE = 4096;
const MAX_STEPS = 8;

/** By what the file starts with, as its name can be anything. */
function pictureType(bytes: Uint8Array): string | null {
	const size = imageSizeFromHeader(bytes);
	if (!size || size.width > MAX_SIDE || size.height > MAX_SIDE) return null;
	const start = String.fromCharCode(...bytes.subarray(0, 12));
	if (start.startsWith('\x89PNG')) return 'image/png';
	if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
	if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
	return start.startsWith('GIF8') ? 'image/gif' : null;
}

class TooLarge extends Unreadable {}
interface File { bytes: Uint8Array; density: number }
/** The resource's files, best first: for the sharpest screens, and a picture before a drawing. */
async function filesOf(id: number, apks: readonly Apk[], left: { bytes: number }): Promise<File[]> {
	const found = apks.flatMap(({ archive, resources }) => (resources?.values(id) ?? []).flatMap(({ text, density }) => {
		const part = text ? archive.byName.get(text) : undefined;
		return part ? [{ archive, part, density: density === 0xfffe || density === 0xffff ? 1 : density }] : [];
	})).sort((a, b) => b.density - a.density).slice(0, 12);
	const files: File[] = [];
	for (const { archive, part, density } of found) {
		if ((left.bytes -= part.size) < 0) throw new TooLarge('Too many pictures');
		const bytes = await archive.read(part, MAX_BYTES).catch(() => null);
		if (bytes) files.push({ bytes, density });
	}
	return files;
}

const colour = (data: number) => {
	const alpha = (data >>> 24) / 255;
	return { fill: `#${(data & 0xffffff).toString(16).padStart(6, '0')}`, alpha: +alpha.toFixed(3) };
};
/** Android's own white, black and nothing. */
const SYSTEM: Record<number, number> = { 0x0106000b: 0xffffffff, 0x0106000c: 0xff000000, 0x0106000d: 0 };
const attr = (name: string, value: string | number | undefined) => (value === undefined || value === '' ? '' : ` ${name}="${value}"`);
const fixed = (n: number | undefined) => (n === undefined || !Number.isFinite(n) ? undefined : +n.toFixed(4));

class Drawing {
	private gradients = '';
	private count = 0;
	/** Files and elements. An icon can name itself, or one drawing thousands of times. */
	private left = 3000;
	private room = MAX_DRAWING;
	constructor(private readonly apks: readonly Apk[], private readonly unused: { bytes: number }) {}

	private take(text: string): string {
		if ((this.room -= text.length) < 0) throw new TooLarge('Too large a drawing');
		return text;
	}

	get definitions() {
		return this.gradients ? `<defs>${this.gradients}</defs>` : '';
	}

	private colourOf(value: Attribute | undefined): { fill: string; alpha: number } | null {
		if (!value) return null;
		if (value.type >= 0x1c && value.type <= 0x1f) return colour(value.data);
		if (value.type !== REFERENCE && value.type !== DYNAMIC) return null;
		if (value.data in SYSTEM) return colour(SYSTEM[value.data]!);
		for (const { resources } of this.apks) {
			const found = resources?.values(value.data).find(({ type }) => type >= 0x1c && type <= 0x1f);
			if (found) return colour(found.data);
		}
		return null;
	}

	/** A colour, or a gradient from a file of its own. */
	private async paint(value: Attribute | undefined): Promise<{ fill: string; alpha: number } | null> {
		const plain = this.colourOf(value);
		if (plain || !value || (value.type !== REFERENCE && value.type !== DYNAMIC)) return plain;
		const [file] = await filesOf(value.data, this.apks, this.unused);
		if (!file) return null;
		const { root } = readXml(file.bytes);
		if (root.name === 'selector') return this.colourOf(named(root, 'item').map((item) => attribute(item, 'color')).at(-1));
		if (root.name !== 'gradient') return null;
		const number = (name: string) => fixed(numberOf(attribute(root, name)));
		const stops = named(root, 'item').flatMap((item) => {
			const own = this.colourOf(attribute(item, 'color'));
			return own ? [[fixed(numberOf(attribute(item, 'offset'))) ?? 0, own] as const] : [];
		});
		if (!stops.length)
			for (const [i, name] of ['startColor', 'centerColor', 'endColor'].entries()) {
				const own = this.colourOf(attribute(root, name));
				if (own) stops.push([i / 2, own]);
			}
		if (!stops.length) return null;
		const id = `g${++this.count}`;
		const inner = stops.slice(0, 50).map(([offset, { fill, alpha }]) => `<stop offset="${offset}" stop-color="${fill}" stop-opacity="${alpha}"/>`).join('');
		this.gradients += number('gradientRadius')
			? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse"${attr('cx', number('centerX'))}${attr('cy', number('centerY'))}${attr('r', number('gradientRadius'))}>${inner}</radialGradient>`
			: `<linearGradient id="${id}" gradientUnits="userSpaceOnUse"${attr('x1', number('startX') ?? 0)}${attr('y1', number('startY') ?? 0)}${attr('x2', number('endX') ?? 0)}${attr('y2', number('endY') ?? 0)}>${inner}</linearGradient>`;
		return { fill: `url(#${id})`, alpha: 1 };
	}

	private async shapes(element: Element): Promise<string> {
		let out = '';
		for (const child of element.children) {
			if (--this.left < 0) break;
			const number = (name: string) => fixed(numberOf(attribute(child, name)));
			if (child.name === 'group') {
				const [px, py] = [number('pivotX') ?? 0, number('pivotY') ?? 0];
				const move = `translate(${(number('translateX') ?? 0) + px} ${(number('translateY') ?? 0) + py}) rotate(${number('rotation') ?? 0}) scale(${number('scaleX') ?? 1} ${number('scaleY') ?? 1}) translate(${-px} ${-py})`;
				out += `<g transform="${move}">${await this.shapes(child)}</g>`;
			} else if (child.name === 'path') {
				const path = attribute(child, 'pathData');
				const d = path?.type === STRING ? path.text : path && this.apks.map(({ resources }) => resources?.text(path.data)).find(Boolean);
				if (!d || !/^[\sMmZzLlHhVvCcSsQqTtAaEe\d.,+-]*$/.test(this.take(d))) continue;
				const fill = await this.paint(attribute(child, 'fillColor'));
				const stroke = await this.paint(attribute(child, 'strokeColor'));
				out += `<path d="${d.replace(/\s+/g, ' ')}"${attr('fill', fill?.fill ?? 'none')}${attr('fill-opacity', fixed((fill?.alpha ?? 1) * (number('fillAlpha') ?? 1)))}${attr('fill-rule', numberOf(attribute(child, 'fillType')) === 1 ? 'evenodd' : '')}` +
					(stroke ? `${attr('stroke', stroke.fill)}${attr('stroke-opacity', fixed(stroke.alpha * (number('strokeAlpha') ?? 1)))}${attr('stroke-width', number('strokeWidth') ?? 0)}${attr('stroke-linecap', ['butt', 'round', 'square'][numberOf(attribute(child, 'strokeLineCap')) ?? 0])}${attr('stroke-linejoin', ['miter', 'round', 'bevel'][numberOf(attribute(child, 'strokeLineJoin')) ?? 0])}` : '') + '/>';
			}
		}
		return out;
	}

	/** Something to draw, as SVG that fills a square of this size. */
	async layer(value: Attribute | undefined, size: number, steps = 0): Promise<string> {
		if (!value || steps > MAX_STEPS || --this.left < 0) return '';
		const plain = this.colourOf(value);
		if (plain) return `<rect width="${size}" height="${size}" fill="${plain.fill}" fill-opacity="${plain.alpha}"/>`;
		if (value.type !== REFERENCE && value.type !== DYNAMIC) return '';
		const files = await filesOf(value.data, this.apks, this.unused);
		const picture = files.find(({ bytes }) => pictureType(bytes));
		if (picture) return this.take(`<image width="${size}" height="${size}" href="data:${pictureType(picture.bytes)};base64,${bytesToBase64(picture.bytes)}"/>`);
		for (const { bytes } of files) {
			try {
				return await this.element(readXml(bytes).root, size, steps);
			} catch (error) {
				if (error instanceof TooLarge) throw error;
				// Perhaps another version can be drawn.
			}
		}
		return '';
	}

	private async element(root: Element, size: number, steps: number): Promise<string> {
		switch (root.name) {
			case 'vector': {
				const [width, height] = [numberOf(attribute(root, 'viewportWidth')) || 24, numberOf(attribute(root, 'viewportHeight')) || 24];
				return `<svg width="${size}" height="${size}" viewBox="0 0 ${fixed(width)} ${fixed(height)}"${attr('opacity', fixed(numberOf(attribute(root, 'alpha'))))}>${await this.shapes(root)}</svg>`;
			}
			case 'adaptive-icon': case 'layer-list': {
				let out = '';
				const layers = root.name === 'layer-list' ? named(root, 'item') : [...named(root, 'background'), ...named(root, 'foreground')];
				for (const layer of layers.slice(0, 20)) out += attribute(layer, 'drawable') ? await this.layer(attribute(layer, 'drawable'), size, steps + 1) : layer.children[0] ? await this.element(layer.children[0], size, steps + 1) : '';
				return out;
			}
			case 'inset': {
				const own = attribute(root, 'insetLeft') ?? attribute(root, 'inset');
				const share = Math.min(0.45, Math.max(0, own?.type === 6 ? (numberOf(own) ?? 0) : (numberOf(own) ?? 0) / 108));
				const inner = attribute(root, 'drawable') ? await this.layer(attribute(root, 'drawable'), size, steps + 1) : root.children[0] ? await this.element(root.children[0], size, steps + 1) : '';
				return `<g transform="translate(${fixed(size * share)} ${fixed(size * share)}) scale(${fixed(1 - 2 * share)})">${inner}</g>`;
			}
			case 'bitmap': return this.layer(attribute(root, 'src'), size, steps + 1);
			case 'color': return this.layer(attribute(root, 'color'), size, steps + 1);
			case 'shape': {
				const solid = named(root, 'solid')[0];
				const gradient = named(root, 'gradient')[0];
				const own = this.colourOf((solid && attribute(solid, 'color')) ?? (gradient && (attribute(gradient, 'startColor') ?? attribute(gradient, 'endColor'))));
				return own ? `<rect width="${size}" height="${size}" fill="${own.fill}" fill-opacity="${own.alpha}"/>` : '';
			}
			default: throw new Unreadable('Not a drawing');
		}
	}
}

/** Null when there's no icon, or it's drawn in a way that isn't known here. */
export async function drawIcon(value: Attribute | undefined, apks: readonly Apk[]): Promise<Blob | null> {
	if (!value || (value.type !== REFERENCE && value.type !== DYNAMIC)) return null;
	const left = { bytes: MAX_READ };
	const files = await filesOf(value.data, apks, left);
	const picture = files.find(({ bytes }) => pictureType(bytes));
	if (picture) return new Blob([picture.bytes as BlobPart], { type: pictureType(picture.bytes)! });
	const drawing = new Drawing(apks, left);
	const inner = await drawing.layer(value, 108);
	if (!inner) return null;
	// Phones cut a shape out of the middle of these, and show two thirds of each side.
	const adaptive = files.some(({ bytes }) => {
		try {
			return readXml(bytes).root.name === 'adaptive-icon';
		} catch {
			return false;
		}
	});
	return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="${adaptive ? '18 18 72 72' : '0 0 108 108'}">${drawing.definitions}${inner}</svg>`], { type: 'image/svg+xml' });
}
