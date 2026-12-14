import type { Params, TFile, ToolMeta } from '@tiffin/core';

/** Props every tool assist panel receives from the transform workspace. */
export interface AssistProps {
	files: TFile[];
	params: Params;
	onparams: (p: Params) => void;
	tool?: ToolMeta;
	/** Text typed into the paste box, when that is the input. */
	text?: string;
	/** Add files as inputs (e.g. photos or recordings made inside the assist). */
	onfiles?: (files: File[]) => void;
}
