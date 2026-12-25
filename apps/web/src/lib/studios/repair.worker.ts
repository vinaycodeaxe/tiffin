/// <reference lib="webworker" />
import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { LockedPdfError, repairPdf, type RepairReport } from '@tiffin/tools/lib/pdf-repair';

export type RepairRequest = { blob: Blob; name: string; password?: string };
export type RepairResponse =
	| { progress: number; message: UiMessage }
	| { report: RepairReport; bytes: Uint8Array<ArrayBuffer> }
	| { error: UiMessage; locked: boolean };

self.onmessage = async ({ data }: MessageEvent<RepairRequest>) => {
	try {
		const { report, bytes } = await repairPdf(
			new Uint8Array(await data.blob.arrayBuffer()),
			data.name,
			{
				password: data.password,
				onProgress: (progress, message) =>
					postMessage({ progress, message } satisfies RepairResponse)
			}
		);
		const copy = bytes as Uint8Array<ArrayBuffer>;
		postMessage({ report, bytes: copy } satisfies RepairResponse, { transfer: [copy.buffer] });
	} catch (e) {
		const error =
			e instanceof ToolError
				? e.description
				: uiLabel(
						'This file is damaged in a way Tiffin can’t repair, or needs more memory than this device has. Try a computer, or look for another copy in your email, a backup or the app that made it.'
					);
		postMessage({ error, locked: e instanceof LockedPdfError } satisfies RepairResponse);
	}
};
