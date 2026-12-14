import { ToolError, uniqueNames, type RunFn, type TFile } from '@tiffin/core';
import { barcodeFileName, barcodeInputs, formatLabel, moduleScale, normalizeFormat, prepareValue, writeCode } from '../lib/barcode';
import { readText } from '../lib/text';
import { bool, makeFile, str, throwIfAborted } from '../lib/util';

const MAX_CODES = 1000;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const format = normalizeFormat(str(params.format, 'Code128'));
	const delimiter = f.type === 'text/csv' ? ',' : f.type === 'text/tab-separated-values' ? '\t' : undefined;
	const values = barcodeInputs(await readText(f), { perLine: str(params.source, 'lines') !== 'all', delimiter, header: bool(params.header) });
	if (!values.length) throw new ToolError(`“${f.name}” has nothing to encode.`, 'Type one value per line.');
	if (values.length > MAX_CODES) throw new ToolError(`“${f.name}” has ${values.length.toLocaleString()} lines.`, `Make up to ${MAX_CODES} codes at a time — split the list into smaller files.`);
	const output = str(params.output, 'png');
	const opts = { scale: moduleScale(format, str(params.size, 'medium')), text: bool(params.text), quietZone: bool(params.quietZone) };
	const out: TFile[] = [];
	const skipped: string[] = [];
	for (let i = 0; i < values.length; i++) {
		throwIfAborted(ctx.signal);
		ctx.progress(i / values.length, `${formatLabel(format)} ${i + 1} of ${values.length}`);
		const p = prepareValue(values[i]!, format);
		if (p.error) {
			skipped.push(`“${p.input.trim().slice(0, 32)}” — ${p.error}`);
			continue;
		}
		if (p.note) ctx.log(`${p.value}: ${p.note}`);
		const code = await writeCode(p.value, format, opts, ctx.assetUrl);
		if (output !== 'svg') out.push(makeFile(barcodeFileName(p.value, i, 'png'), 'image/png', code.png));
		if (output !== 'png') out.push(makeFile(barcodeFileName(p.value, i, 'svg'), 'image/svg+xml', code.svg));
	}
	if (skipped.length) ctx.log(`Skipped ${skipped.length}: ${skipped.slice(0, 5).join('; ')}${skipped.length > 5 ? '…' : ''}`);
	if (!out.length) throw new ToolError(`No valid ${formatLabel(format)} values in “${f.name}”.`, skipped[0]);
	ctx.log(`Made ${(values.length - skipped.length).toLocaleString()} ${formatLabel(format)} code(s)`);
	return uniqueNames(out);
};
