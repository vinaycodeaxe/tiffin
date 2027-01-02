/** Office files, for the macro viewer. One stays open here, to make a copy of it without macros. */
import type { TFile } from '@tiffin/core';
import { hashBlob } from '@tiffin/tools/security/checksum.run';
import { canClean, withoutMacros } from '@tiffin/tools/security/macros/clean';
import { codeFile } from '@tiffin/tools/security/macros/export';
import { meaningOf, type Meaning } from '@tiffin/tools/security/macros/meaning';
import { openOfficeFile, type Asks, type Office } from '@tiffin/tools/security/macros/open';
import { sampleFile } from '@tiffin/tools/security/macros/sample';
import type { WorkContext } from '../work.js';

export interface OpenedOffice extends Omit<Office, 'blob' | 'auto' | 'differs'>, Meaning {
	/** A copy without macros can be made. */
	cleanable: boolean;
}

let office: Office | null = null;

export async function open({
	file,
	password
}: {
	file: TFile;
	password?: string;
}): Promise<OpenedOffice | Asks> {
	office = null;
	const opened = await openOfficeFile(file, password);
	if ('asks' in opened) return opened;
	office = opened;
	const { blob: _blob, auto: _auto, differs: _differs, ...rest } = opened;
	return { ...rest, ...meaningOf(opened), cleanable: canClean(opened) };
}

export const clean = ({ name }: { name: string }) => withoutMacros(office!, name);
export const code = ({ title }: { title: string }) => codeFile(office!.modules, title);

export const hash = ({ file }: { file: TFile }, ctx: WorkContext) =>
	hashBlob(file.blob, 'sha256', (done) => ctx.progress(done));

export const sample = () => sampleFile();
/** Loads the hashing code and the one for old workbooks too, so the whole tool works offline. */
export const rest = async () => {
	await Promise.all([hashBlob(new Blob(), 'sha256'), sampleFile()]);
};
