import type { Executor, PipelineStep, TFile } from '@tiffin/core';
import { iconPath } from './favicon';
import { str } from './util';

/** The palette PNG is an export, not a second logo. Match the actual steps, including in saved recipes. */
export function withBrandKits(steps: PipelineStep[], executor: Executor): Executor {
	const palettes = new WeakMap<TFile, TFile[]>();
	return {
		async run(tool, files, params, hooks) {
			const { item } = hooks;
			const source = files[0]!;
			if (item && tool.id === 'image.palette' && params.keep && steps[item.step + 1]?.tool === 'image.favicon') {
				const palette = await executor.run(tool, files, { ...params, keep: false }, hooks);
				const kept = { ...source };
				palettes.set(kept, palette);
				return [kept];
			}
			const palette = tool.id === 'image.favicon' && palettes.get(source);
			if (!item || !palette) return executor.run(tool, files, params, hooks);
			palettes.delete(source);
			// An earlier map step can expand even one input into several images.
			// A terminal set of loose files also has a Download all (.zip) action.
			const next = steps[item.step + 1]?.tool;
			const grouped = (item.count > 1 || item.part !== undefined) && params.output === 'files'
				&& (!next || next === 'archive.zip' || next === 'archive.zip-encrypt');
			const part = item.part === undefined ? '' : `-${item.part + 1}`;
			const folder = grouped ? `logo-${item.index + 1}${part}/` : '';
			const options = folder ? { ...params, path: iconPath(str(params.path)) + folder } : params;
			const icons = await executor.run(tool, files, options, hooks);
			return [...palette, ...icons].map((file) => ({
				...file, name: folder + file.name.replace(/[\\/]/g, '_')
			}));
		}
	};
}
