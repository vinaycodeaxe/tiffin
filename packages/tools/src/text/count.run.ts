import { renameFile, type RunFn } from '@tiffin/core';
import { countOptions, readText, statsReport, textStats } from '../lib/text';
import { bool, makeFile } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const options = countOptions(params);
	const st = textStats(await readText(f), options);
	ctx.log(`${f.name}: ${st.words.toLocaleString()} words · ${st.characters.toLocaleString()} characters`);
	const report = makeFile(renameFile(f.name, { ext: 'txt', suffix: 'stats' }), 'text/plain', statsReport(f.name, st, options.readingWpm, options.speakingWpm));
	return bool(params.keep) ? [f, report] : [report];
};
