import { formatCount, phrase, ToolError, uniqueNames, type RunFn, type TFile } from '@tiffin/core';
import { barcodeFileName, barcodeInputs, formatLabel, moduleScale, normalizeFormat, prepareValue, writeCode } from '../lib/barcode';
import { readText } from '../lib/text';
import { bool, makeFile, str, throwIfAborted } from '../lib/util';

const MAX_CODES = 1000;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const format = normalizeFormat(str(params.format, 'Code128'));
	const delimiter = f.type === 'text/csv' ? ',' : f.type === 'text/tab-separated-values' ? '\t' : undefined;
	const values = barcodeInputs(await readText(f), { perLine: str(params.source, 'lines') !== 'all', delimiter, header: bool(params.header) });
	if (!values.length) throw new ToolError(phrase('“{name}” has nothing to encode.', { name: f.name }), 'Type one value per line.');
	if (values.length > MAX_CODES) throw new ToolError(
		phrase('“{name}” has {count} lines.', {
			name: f.name,
			count: formatCount(values.length)
		}),
		phrase('Make up to {MAX_CODES} codes at a time — split the list into smaller files.', {
			MAX_CODES
		})
	);
	const output = str(params.output, 'png');
	const opts = { scale: moduleScale(format, str(params.size, 'medium')), text: bool(params.text), quietZone: bool(params.quietZone) };
	const out: TFile[] = [];
	const skipped: ReturnType<typeof phrase>[] = [];
	for (let i = 0; i < values.length; i++) {
		throwIfAborted(ctx.signal);
		ctx.progress(
			i / values.length,
			phrase('{format} {index} of {count}', { format: phrase(formatLabel(format)), index: i + 1, count: values.length })
		);
		const p = prepareValue(values[i]!, format);
		if (p.error) {
			skipped.push(phrase('“{input}” — {error}', { input: p.input.trim().slice(0, 32), error: p.detail ?? phrase(p.error) }));
			continue;
		}
		if (p.note) ctx.log(phrase('{value}: {note}', { value: p.value, note: p.detail ?? phrase(p.note) }));
		const code = await writeCode(p.value, format, opts, ctx.assetUrl);
		if (output !== 'svg') out.push(makeFile(barcodeFileName(p.value, i, 'png'), 'image/png', code.png));
		if (output !== 'png') out.push(makeFile(barcodeFileName(p.value, i, 'svg'), 'image/svg+xml', code.svg));
	}
	if (skipped.length) {
		const value = skipped.slice(0, 5).reduce((a, b) => phrase('{a}; {b}', { a, b }));
		ctx.log(phrase('Skipped {count}: {value}{value2}', { count: skipped.length, value, value2: skipped.length > 5 ? '…' : '' }));
	}
	if (!out.length) throw new ToolError(
		phrase('No valid {format} values in “{name}”.', { format: phrase(formatLabel(format)), name: f.name }),
		skipped[0]
	);
	ctx.log(
		phrase('Made {value} {format} code(s)', {
			value: formatCount(values.length - skipped.length),
			format: phrase(formatLabel(format))
		})
	);
	return uniqueNames(out);
};
