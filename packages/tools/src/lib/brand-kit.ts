import type { Executor, PipelineStep, TFile } from '@tiffin/core';
import { iconPath } from './favicon';
import { str } from './util';

/** A logo on its way to the next step, and what was already made of it. */
type Logo = TFile & { palette?: TFile[] };

/** The palette PNG is an export, not a second logo. Match the actual steps, including in saved recipes. */
export function withBrandKits(steps: PipelineStep[], executor: Executor): Executor {
	return {
		async run(tool, files, params, hooks) {
			const { item } = hooks;
			const source: Logo | undefined = files[0];
			if (item && tool.id === 'image.palette' && params.keep && steps[item.step + 1]?.tool === 'image.favicon') {
				const palette = await executor.run(tool, files, { ...params, keep: false }, hooks);
				return [{ ...source!, palette }];
			}
			if (!item || !source?.palette) return executor.run(tool, files, params, hooks);
			const { palette, ...logo } = source;
			// An earlier map step can expand even one input into several images.
			// A terminal set of loose files also has a Download all (.zip) action.
			const next = steps[item.step + 1]?.tool;
			const grouped = (item.count > 1 || item.part !== undefined) && params.output === 'files'
				&& (!next || next === 'archive.zip' || next === 'archive.zip-encrypt');
			const part = item.part === undefined ? '' : `-${item.part + 1}`;
			const folder = grouped ? `logo-${item.index + 1}${part}/` : '';
			const options = folder ? { ...params, path: iconPath(str(params.path)) + folder } : params;
			const icons = await executor.run(tool, [logo], options, hooks);
			return [...palette, ...icons].map((file) => ({
				...file, name: folder + file.name.replace(/[\\/]/g, '_')
			}));
		}
	};
}
