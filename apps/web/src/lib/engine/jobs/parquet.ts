/** One Parquet file, opened by its footer and read in parts. */
import { ToolError, type TFile } from '@tiffin/core';
import { blobBuffer, ParquetFile, type ParquetInfo } from '@tiffin/tools/lib/parquet';
import type { WorkContext } from '../work.js';

let opened: { file: ParquetFile; info: ParquetInfo } | undefined;

const current = () => {
	if (!opened) throw new ToolError('This file is no longer open. Choose it again.');
	return opened;
};

export async function open({ file }: { file: TFile }): Promise<ParquetInfo> {
	opened = undefined;
	const parquet = await ParquetFile.open(file.name, blobBuffer(file.blob));
	opened = { file: parquet, info: parquet.info() };
	return opened.info;
}

export const rows = ({
	columns,
	start,
	count
}: {
	columns: string[];
	start: number;
	count: number;
}) => current().file.rows(columns, start, count);

export function save(
	{ columns, format, safe }: { columns: string[]; format: 'csv' | 'json'; safe: boolean },
	ctx: WorkContext
) {
	const { file, info } = current();
	return file.export(columns, format, (done) => ctx.progress(done / info.rows), safe);
}
