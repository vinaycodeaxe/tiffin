import { renameFile, type RunFn } from '@tiffin/core';
import { readText, statsReport, textStats } from '../lib/text';
import { bool, makeFile, num } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const readingWpm = num(params.readingWpm, 238);
	const speakingWpm = num(params.speakingWpm, 150);
	const st = textStats(await readText(f), { readingWpm, speakingWpm, keywords: num(params.keywords, 10) });
	ctx.log(`${f.name}: ${st.words.toLocaleString()} words · ${st.characters.toLocaleString()} characters`);
	const report = makeFile(renameFile(f.name, { ext: 'txt', suffix: 'stats' }), 'text/plain', statsReport(f.name, st, readingWpm, speakingWpm));
	return bool(params.keep) ? [f, report] : [report];
};
