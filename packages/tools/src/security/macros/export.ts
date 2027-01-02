/** The code as files that the editor in Office can import. Excel 4 macros and the texts on forms are plain text. */
import type { TFile } from '@tiffin/core';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { portableName } from '../../lib/names';
import { makeFile, u8Part } from '../../lib/util';
import type { Module } from './vba';

const ENDINGS: Record<Module['kind'], string> = { module: 'bas', class: 'cls', form: 'frm', texts: 'txt', sheet: 'txt' };

/** One file, or a ZIP if there are several modules. */
export function codeFile(modules: readonly Module[], title: string): TFile {
	const used = new Set<string>();
	const files = modules.filter(({ code }) => code).map(({ name, kind, code, inside }) => {
		const stem = portableName(inside ? `${inside} ${name}` : name);
		let own = `${stem}.${ENDINGS[kind]}`;
		for (let n = 2; used.has(own.toLowerCase()); n++) own = `${stem} ${n}.${ENDINGS[kind]}`;
		used.add(own.toLowerCase());
		// The editor takes a module's name from its first line.
		return { name: own, text: `${kind === 'module' ? `Attribute VB_Name = "${name}"\n` : ''}${code}\n`.replaceAll('\n', '\r\n') };
	});
	if (files.length === 1) return makeFile(files[0]!.name, 'text/plain', files[0]!.text);
	const zip: Zippable = {};
	for (const { name, text } of files) zip[name] = strToU8(text);
	return makeFile(`${portableName(title)}-macros.zip`, 'application/zip', u8Part(zipSync(zip, { level: 6, mtime: new Date(1980, 0, 1, 12) })));
}
