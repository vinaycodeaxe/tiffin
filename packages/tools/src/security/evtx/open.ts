/** Opens event logs, several at once as one timeline. */
import { ToolError, type UiMessage } from '@tiffin/core';
import { LogFacts } from './facts';
import { EventLog } from './log';
import { overview, type LogLists, type LogOverview } from './overview';

export interface Logs {
	log: EventLog;
	facts: LogFacts;
	overview: LogOverview;
	lists: LogLists;
	/** Files that aren't event logs. */
	left: UiMessage[];
}
interface Hooks {
	progress?(fraction: number): void;
	signal?: AbortSignal;
	/** No more events than this, because each needs a place in memory. */
	most: number;
}
export async function openLogs(files: { name: string; blob: Blob }[], { progress, signal, most }: Hooks): Promise<Logs> {
	const log = new EventLog();
	const facts = new LogFacts(log);
	const left: UiMessage[] = [];
	const size = files.reduce((sum, { blob }) => sum + blob.size, 0) || 1;
	let before = 0;
	for (const { name, blob } of files) {
		try {
			await log.add(blob, name, facts.watch, { signal, most, progress: (part) => progress?.((before + part * blob.size) / size) });
		} catch (error) {
			if (!(error instanceof ToolError) || files.length === 1) throw error;
			left.push(error.detail);
		}
		before += blob.size;
	}
	if (!log.length) throw new ToolError(left[0] ?? 'There are no events in this file.', 'Windows also makes logs for parts that never wrote anything. Try another one, such as Security.evtx.');
	return { log, facts, ...overview(log, facts), left };
}
