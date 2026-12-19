import type { TFile } from '@tiffin/core';
import { checkKB } from '@tiffin/tools/lib/byte-limits';
import { renamePlan } from '@tiffin/tools/lib/file-set';

/** Plan portable names once, after conversion. The individual downloads and ZIP must agree. */
export function photoPack(files: TFile[], limit: number) {
	const options = { prefix: '', suffix: '', find: '', replacement: '', numbering: 'none' } as const;
	const plan = renamePlan(files, options);
	const names = plan.some((p) => p.tooLong)
		? renamePlan(
				files.map((f, i) => (plan[i]!.tooLong ? { ...f, name: `photo-${i + 1}.jpg` } : f)),
				options
			)
		: plan;
	const sizes = files.map((f) => checkKB(f.blob.size, 0, limit));
	return {
		entries: files.map((f, i) => ({ ...f, name: names[i]!.name })),
		limit,
		sizes,
		warnings: sizes.filter((s) => s !== 'pass').length
	};
}

export type PhotoPack = ReturnType<typeof photoPack>;
