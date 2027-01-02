/// <reference lib="webworker" />
import {
	explainError,
	MessageError,
	phrase,
	ToolError,
	uiLabel,
	type DeviceInfo,
	type Params,
	type TFile,
	type UiMessage
} from '@tiffin/core';

import { vendorPath } from '@tiffin/tools/lib/vendor';
import type { SoundRequest, SoundResult } from '@tiffin/tools/media/sound';
import { workerRunners } from '@tiffin/tools/runners.worker';
import { isLoadFailure, loadFailure } from '#lib/offline.js';
import { jobDisk } from '#lib/storage/work-folder.js';
import { jobs } from './jobs/index.js';
import { paced } from './pace.js';
import { stop, work, type StopMessage, type WorkMessage } from './work.js';

type RunMessage = {
	type: 'run';
	id: number;
	tool: string;
	files: TFile[];
	params: Params;
	kept?: unknown;
	device: DeviceInfo;
	/** Absolute URL of the site root, base path included: ctx.assetUrl() paths resolve against it. */
	assets: string;
	/** Where optional model packs download from (PACKS_URL), if not this site. */
	packs?: string;
	/** The page's folder for large results, if it looks after one, and which of the files are in it (work-files.ts). */
	tab?: string;
	stored: (string | undefined)[];
};
type CancelMessage = { type: 'cancel'; id: number };
export type SoundMessage = { type: 'sound'; request: SoundRequest; mobile: boolean };
export type SoundReply = SoundResult | { kind: 'error'; message: UiMessage };

const controllers = new Map<number, AbortController>();
const post = (m: unknown, transfer: Transferable[] = []) =>
	(self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (
	e: MessageEvent<RunMessage | CancelMessage | SoundMessage | WorkMessage | StopMessage>
) => {
	const msg = e.data;
	if (msg.type === 'work') return work(msg, jobs[msg.group]!);
	if (msg.type === 'stop') return stop(msg);
	if (msg.type === 'sound') {
		try {
			const { processSound } = await import('@tiffin/tools/media/sound');
			post(await processSound(msg.request, msg.mobile));
		} catch (err) {
			const error = err instanceof Error && isLoadFailure(err.message) ? loadFailure() : err;
			const message =
				error instanceof ToolError
					? error.description
					: uiLabel('Could not process this recording. Try a shorter file or another format.');
			post({ kind: 'error', message } satisfies SoundReply);
		}
		return;
	}
	if (msg.type === 'cancel') {
		controllers.get(msg.id)?.abort();
		return;
	}
	const { id } = msg;
	const controller = new AbortController();
	controllers.set(id, controller);
	try {
		const load = workerRunners[msg.tool];
		if (!load) throw new ToolError(phrase('Unknown tool {tool}', { tool: msg.tool }));
		const mod = await load();
		msg.files.forEach((file, i) => (file.blob.stored = msg.stored[i]));
		const files = await mod.run(msg.files, msg.params, {
			signal: controller.signal,
			progress: paced((fraction, message, stage) =>
				post({ type: 'progress', id, fraction, message, stage })
			),
			log: (message, important) => post({ type: 'log', id, message, important }),
			show: (look) =>
				post({ type: 'show', id, look }, look.kind === 'picture' ? [look.picture] : []),
			keep: (state) => post({ type: 'keep', id, state }),
			kept: msg.kept,
			device: msg.device,
			assetUrl: (p) => new URL(vendorPath(p).replace(/^\/+/, ''), msg.assets).href,
			packsUrl: msg.packs,
			disk: msg.tab ? jobDisk(msg.tab, id, (name) => post({ type: 'disk', id, name })) : undefined
		});
		post({ type: 'done', id, files, stored: files.map((file) => file.blob.stored) });
	} catch (err) {
		const e2 = err as Error & { hint?: string };
		post({
			type: 'error',
			id,
			error: {
				name: e2?.name ?? 'Error',
				message: e2?.message ?? String(err),
				detail: err instanceof MessageError ? err.detail : undefined,
				hint: err instanceof ToolError ? err.advice : e2?.hint,
				technical: explainError(err).technical
			}
		});
	} finally {
		controllers.delete(id);
	}
};
