/** Photo slideshows: timing, layout and drawing, shared by the preview on the page and the export in the worker. */
import { phrase, ToolError, type DeviceInfo } from '@tiffin/core';
import { drawCaption, type CaptionStyle } from './captions';
import { createCanvas, ctx2d } from './image';

export const SHOW_FPS = 30;

export const showShapes = [
	{ value: 'landscape', label: 'Landscape (16:9)', width: 16, height: 9 },
	{ value: 'portrait', label: 'Portrait (9:16)', width: 9, height: 16 },
	{ value: 'square', label: 'Square (1:1)', width: 1, height: 1 }
] as const;
export const showTransitions = [
	{ value: 'fade', label: 'Crossfade' },
	{ value: 'slide', label: 'Slide in' },
	{ value: 'black', label: 'Fade through black' },
	{ value: 'cut', label: 'None' }
] as const;
export const showBackgrounds = [
	{ value: 'blur', label: 'Blurred photo' },
	{ value: 'black', label: 'Black' },
	{ value: 'white', label: 'White' }
] as const;

export interface ShowSettings {
	shape: (typeof showShapes)[number]['value'];
	/** Pixels along the short side. */
	side: number;
	transition: (typeof showTransitions)[number]['value'];
	/** Seconds each transition takes, from the moment the next photo starts. */
	blend: number;
	fit: 'contain' | 'cover';
	background: (typeof showBackgrounds)[number]['value'];
}
export interface Slide {
	seconds: number;
	caption: string;
}
export interface ShowPlan {
	width: number;
	height: number;
	duration: number;
	frames: number;
	/** When each photo starts, and how long it takes to replace the one before. */
	slides: { start: number; blend: number }[];
}

export const SHOW_DEFAULTS: ShowSettings = { shape: 'landscape', side: 720, transition: 'fade', blend: 0.6, fit: 'contain', background: 'blur' };
export const SLIDE_SECONDS = { min: 0.5, max: 60 };
export const MAX_CAPTION = 200;

export function showLimits(device: DeviceInfo) {
	const desktop = device.platform === 'desktop';
	return { photos: desktop ? 100 : 40, minutes: desktop ? 10 : 5 };
}

export function showSize(s: Pick<ShowSettings, 'shape' | 'side'>) {
	const shape = showShapes.find((x) => x.value === s.shape);
	if (!shape || (s.side !== 720 && s.side !== 1080)) throw new ToolError('Choose a video size.');
	const scale = s.side / Math.min(shape.width, shape.height);
	return { width: 2 * Math.round((shape.width * scale) / 2), height: 2 * Math.round((shape.height * scale) / 2) };
}

export function showPlan(slides: Slide[], settings: ShowSettings, device: DeviceInfo): ShowPlan {
	const limits = showLimits(device);
	if (!slides.length) throw new ToolError('Add at least one photo.');
	if (slides.length > limits.photos) throw new ToolError(phrase('Use up to {photos} photos on this device.', { photos: limits.photos }));
	if (!showTransitions.some((t) => t.value === settings.transition) || !(settings.blend >= 0.2 && settings.blend <= 3))
		throw new ToolError('Choose a transition from 0.2 to 3 seconds.');
	const odd = slides.findIndex((s) => !(s.seconds >= SLIDE_SECONDS.min && s.seconds <= SLIDE_SECONDS.max));
	if (odd >= 0) throw new ToolError(phrase('Photo {index}: show it for 0.5 to 60 seconds.', { index: odd + 1 }));
	if (slides.some((s) => s.caption.length > MAX_CAPTION)) throw new ToolError(phrase('Keep each caption under {count} characters.', { count: MAX_CAPTION }));
	let start = 0;
	const timed = slides.map(({ seconds }, i) => {
		// Half of the shorter neighbour at most, so every photo is fully visible for a while.
		const blend = i && settings.transition !== 'cut' ? Math.min(settings.blend, seconds / 2, slides[i - 1]!.seconds / 2) : 0;
		const slide = { start, blend };
		start += seconds;
		return slide;
	});
	if (start > limits.minutes * 60) throw new ToolError(phrase('Keep the slideshow under {minutes} minutes on this device.', { minutes: limits.minutes }));
	return { ...showSize(settings), duration: start, frames: Math.max(1, Math.round(start * SHOW_FPS)), slides: timed };
}

/** Seconds the music takes to come up and die away. */
export function showFades(duration: number) {
	return { fadeIn: Math.min(0.5, duration / 4), fadeOut: Math.min(2, duration / 4) };
}

/** Seconds for each photo so `count` of them last as long as the music. Null when no allowed time fits. */
export function secondsToMatch(music: number, count: number): number | null {
	const each = Math.floor((music / count) * 100) / 100;
	return each >= SLIDE_SECONDS.min && each <= SLIDE_SECONDS.max ? each : null;
}

export interface Scene {
	slide: number;
	/** 0 when `slide` begins to appear over the photo before it, 1 once it stands alone. */
	mix: number;
}

export function sceneAt(plan: Pick<ShowPlan, 'slides'>, time: number): Scene {
	let slide = plan.slides.length - 1;
	while (slide > 0 && plan.slides[slide]!.start > time + 1e-6) slide--;
	const { start, blend } = plan.slides[slide]!;
	return { slide, mix: blend ? Math.min(1, Math.max(0, (time - start) / blend)) : 1 };
}

type Context = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** Where a picture goes: whole inside the frame, or filling it with the edges cut off. */
export function placePhoto(photo: { width: number; height: number }, width: number, height: number, fit: 'contain' | 'cover') {
	const pick = fit === 'cover' ? Math.max : Math.min;
	const scale = pick(width / photo.width, height / photo.height);
	const w = photo.width * scale;
	const h = photo.height * scale;
	return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/** Averages each pixel with those up to `reach` away. Three rounds each way come close to a true blur. */
export function soften({ data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>, reach: number) {
	const smooth = (lines: number, length: number, between: number, step: number) => {
		const line = new Float32Array(length);
		for (let n = 0; n < lines * 3; n++) {
			const from = 4 * Math.floor(n / 3) * between + (n % 3);
			for (let i = 0; i < length; i++) line[i] = data[from + 4 * i * step]!;
			for (let i = 0; i < length; i++) {
				let sum = 0;
				for (let k = i - reach; k <= i + reach; k++) sum += line[Math.min(length - 1, Math.max(0, k))]!;
				data[from + 4 * i * step] = sum / (2 * reach + 1);
			}
		}
	};
	for (let round = 0; round < 3; round++) {
		smooth(height, width, width, 1);
		smooth(width, height, 1, width);
	}
}

/** One photo with its background and caption, filling a frame of any size. */
export function drawSlide(
	g: Context,
	photo: CanvasImageSource & { width: number; height: number },
	width: number,
	height: number,
	settings: Pick<ShowSettings, 'fit' | 'background'>,
	caption: string,
	font: string
) {
	const { background, fit } = settings;
	g.globalAlpha = 1;
	g.imageSmoothingEnabled = true;
	g.imageSmoothingQuality = 'high';
	g.fillStyle = background === 'white' ? '#fff' : '#000';
	g.fillRect(0, 0, width, height);
	const at = placePhoto(photo, width, height, fit);
	if (background === 'blur' && (at.x > 0.5 || at.y > 0.5)) {
		// Canvas filters aren't everywhere, so blur a tiny copy and enlarge it.
		const small = createCanvas(64, Math.max(1, Math.round((64 * height) / width)));
		const context = ctx2d(small);
		const cover = placePhoto(photo, small.width, small.height, 'cover');
		context.drawImage(photo, cover.x, cover.y, cover.w, cover.h);
		const pixels = context.getImageData(0, 0, small.width, small.height);
		soften(pixels, 3);
		context.putImageData(pixels, 0, 0);
		g.drawImage(small, 0, 0, width, height);
		g.fillStyle = 'rgb(0 0 0 / 30%)';
		g.fillRect(0, 0, width, height);
	}
	g.drawImage(photo, at.x, at.y, at.w, at.h);
	if (caption.trim()) {
		const style: CaptionStyle = { size: (0.06 * Math.min(width, height)) / height, color: '#ffffff', box: true, top: false };
		drawCaption(g, caption.trim(), width, height, style, font);
	}
}

/** Draws the moment described by `scene`, given each photo's finished frame. */
export function drawScene(g: Context, scene: Scene, transition: ShowSettings['transition'], frame: (slide: number) => CanvasImageSource, width: number, height: number) {
	g.globalAlpha = 1;
	if (scene.mix >= 1 || !scene.slide || transition === 'cut') {
		g.drawImage(frame(scene.slide), 0, 0, width, height);
		return;
	}
	const mix = scene.mix * scene.mix * (3 - 2 * scene.mix);
	const before = frame(scene.slide - 1);
	const after = frame(scene.slide);
	if (transition === 'slide') {
		const x = Math.round(width * (1 - mix));
		g.drawImage(before, x - width, 0, width, height);
		g.drawImage(after, x, 0, width, height);
	} else if (transition === 'black') {
		g.fillStyle = '#000';
		g.fillRect(0, 0, width, height);
		g.globalAlpha = Math.abs(2 * mix - 1);
		g.drawImage(mix < 0.5 ? before : after, 0, 0, width, height);
	} else {
		g.drawImage(before, 0, 0, width, height);
		g.globalAlpha = mix;
		g.drawImage(after, 0, 0, width, height);
	}
	g.globalAlpha = 1;
}
