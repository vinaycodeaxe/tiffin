/** A tool on the page and a worker of its own: the page asks for one thing after another, and hears news in between. */
import { CancelledError, messageDetail, ToolError, type UiMessage } from '@tiffin/core';

type Question = { id: number; ask: string; what: unknown };
type Reply = { id: number; result: unknown } | { id: number; error: { name: string; detail: UiMessage; advice?: UiMessage; plain: boolean } } | { news: unknown };

export class WorkerCalls {
	#next = 0;
	#waiting = new Map<number, { resolve: (result: never) => void; reject: (error: unknown) => void }>();
	/** Why there won't be any more answers. */
	#over: { error: unknown } | undefined;
	readonly #worker: Worker;

	constructor(worker: Worker, signal: AbortSignal, onNews: (news: never) => void = () => {}) {
		this.#worker = worker;
		worker.onmessage = ({ data }: MessageEvent<Reply>) => {
			if ('news' in data) return onNews(data.news as never);
			const call = this.#waiting.get(data.id);
			this.#waiting.delete(data.id);
			if ('result' in data) return call?.resolve(data.result as never);
			const { name, detail, advice, plain } = data.error;
			// What a library says is for the details, not for the person.
			call?.reject(plain ? new ToolError(detail, advice) : Object.assign(new Error(String(detail)), { name }));
		};
		worker.onerror = (event) => {
			event.preventDefault();
			// Without a message, its script couldn't be loaded. isLoadFailure() knows these words.
			this.#end(new Error((event.message as string | undefined) ?? 'Load failed'));
		};
		signal.addEventListener('abort', () => this.#end(new CancelledError()), { once: true });
		if (signal.aborted) this.#end(new CancelledError());
	}

	ask<Result = void>(ask: string, what?: unknown, transfer: Transferable[] = []): Promise<Result> {
		return new Promise((resolve, reject) => {
			if (this.#over) return reject(this.#over.error);
			const id = this.#next++;
			this.#waiting.set(id, { resolve, reject });
			this.#worker.postMessage({ id, ask, what } satisfies Question, transfer);
		});
	}

	#end(error: unknown) {
		this.#over ??= { error };
		this.stop();
		for (const { reject } of this.#waiting.values()) reject(error);
		this.#waiting.clear();
	}

	stop() {
		this.#worker.terminate();
	}
}

/** The worker's side: what it can be asked for. */
export function answerCalls(answers: Record<string, (what: never) => unknown>): void {
	self.onmessage = async ({ data: { id, ask, what } }: MessageEvent<Question>) => {
		try {
			self.postMessage({ id, result: await answers[ask]!(what as never) } satisfies Reply);
		} catch (error) {
			const { name = 'Error' } = (error ?? {}) as Partial<Error>;
			self.postMessage({ id, error: { name, detail: messageDetail(error), advice: error instanceof ToolError ? error.advice : undefined, plain: error instanceof ToolError } } satisfies Reply);
		}
	};
}

export const tell = (news: unknown) => self.postMessage({ news } satisfies Reply);
