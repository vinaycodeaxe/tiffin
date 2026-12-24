import type { TFile } from '@tiffin/core';

/** One picked photo in the slideshow, with a small copy for the page. */
export interface Photo {
	id: number;
	file: TFile;
	thumb: TFile;
	width: number;
	height: number;
	seconds: number;
	caption: string;
}
