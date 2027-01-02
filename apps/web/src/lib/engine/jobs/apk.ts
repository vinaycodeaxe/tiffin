/** Android apps. Each step is a job of its own, so the first answers are there before a large file has been read. */
import { ToolError, type TFile } from '@tiffin/core';
import { goneMessage } from '@tiffin/tools/lib/row-export';
import { hashBlob } from '@tiffin/tools/security/checksum.run';
import { describe, openApp, type Apk, type App } from '@tiffin/tools/security/apk/app';
import { lookThrough } from '@tiffin/tools/security/apk/contents';
import { sampleApp } from '@tiffin/tools/security/apk/sample';
import { isIntact, isTestKey, type Intact, type Scheme } from '@tiffin/tools/security/apk/signing';
import { fingerprints, nameLine } from '@tiffin/tools/security/certificate';
import type { WorkContext } from '../work.js';

export interface Signer {
	name: string;
	from: number | null;
	to: number | null;
	key: string;
	sha256: string;
}
export interface OpenedApp extends App {
	/** The files of a bundle. */
	files: string[];
	signers: Signer[];
	schemes: Scheme[];
	testKey: boolean;
}

let apks: Apk[] = [];
let runs: string[] = [];

export async function open({ file }: { file: TFile }, ctx: WorkContext): Promise<OpenedApp> {
	apks = [];
	const opened = await openApp(file, (done) => ctx.progress(done));
	const { runs: needed, ...app } = await describe(opened);
	apks = opened;
	runs = needed;
	const { certificates, schemes } = opened[0]!.signatures;
	return {
		...app,
		files: opened.length > 1 ? opened.map(({ name }) => name) : [],
		signers: await Promise.all(
			certificates.map(async (certificate) => ({
				name: nameLine(certificate.subject),
				from: certificate.from,
				to: certificate.to,
				key: [certificate.key.type, certificate.key.curve, certificate.key.bits]
					.filter(Boolean)
					.join(' · '),
				sha256: (await fingerprints(certificate)).sha256
			}))
		),
		schemes,
		testKey: certificates.some(isTestKey)
	};
}

/** After “Cancel”, the file is opened again, unless it's gone by then. Nothing is not the same as nothing bad. */
function needApp() {
	if (!apks.length) throw new ToolError(goneMessage);
}

/** Whether anything was changed after it was signed. All files of a bundle need the same signer. */
export async function signed(_: void, ctx: WorkContext): Promise<Intact> {
	needApp();
	const id = ({ signatures }: Apk) =>
		signatures.certificates.map(({ der }) => der.join()).join(' ') || 'none';
	let intact: Intact = true;
	for (const [i, apk] of apks.entries()) {
		if (id(apk) !== id(apks[0]!)) return false;
		const own = await isIntact(apk.archive, apk.signatures, (done) =>
			ctx.progress((i + done) / apks.length)
		);
		if (own === false) return false;
		intact = own && intact;
	}
	return intact;
}

export function look(_: void, ctx: WorkContext) {
	needApp();
	return lookThrough(apks, runs, (done) => ctx.progress(done));
}

export const hash = ({ file }: { file: TFile }, ctx: WorkContext) =>
	hashBlob(file.blob, 'sha256', (done) => ctx.progress(done));

export const sample = () => sampleApp();
/** Loads the hashing code too, so the whole tool works offline. */
export const rest = () => hashBlob(new Blob(), 'sha256');
