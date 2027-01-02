import { newShop, type Ask, type Level, type Question } from './levels';
import { readAddress, writeAddress, type Part, type Request, type ShopPage } from './page';

export interface View {
	page: ShopPage;
	address: string;
	/** There's an earlier page to go back to. */
	back: boolean;
}

/** The made-up browser in which somebody visits the shop. It never asks a real server for anything. */
export class ShopBrowser {
	readonly shop = newShop();
	private past: Request[] = [];
	private now: Request = { path: '/', query: {} };

	constructor(
		readonly level: Level,
		readonly fixed: boolean,
		private readonly ask: Ask
	) {}

	async start(): Promise<View> {
		await this.level.prepare?.(this.shop, this.fixed);
		this.now = readAddress(this.level.start);
		return this.reload();
	}

	open(address: string): Promise<View> {
		return this.go(readAddress(address));
	}

	/** Sends a form with what's in its boxes. */
	send(form: Extract<Part, { is: 'form' }>, typed: Record<string, string>): Promise<View> {
		const values = Object.fromEntries(form.boxes.map(({ name, value }) => [name, typed[name] ?? value ?? '']));
		return this.go(form.send === 'get' ? { path: form.to, query: values } : { path: form.to, query: {}, form: values });
	}

	back(): Promise<View> {
		this.now = this.past.pop() ?? this.now;
		return this.reload();
	}

	/** Like a real browser, it sends a form again. */
	async reload(): Promise<View> {
		const { path, query } = this.now;
		return {
			page: await this.level.visit(this.now, this.shop, this.fixed, this.ask),
			address: writeAddress(path, query),
			back: this.past.length > 0
		};
	}

	private go(request: Request): Promise<View> {
		this.past = [...this.past.slice(-50), this.now];
		this.now = request;
		return this.reload();
	}
}

export interface Tint {
	text: string;
	/** What the visitor typed. */
	typed: boolean;
	/** How a database reads it: as part of the question, as a text, or as a note that it skips. */
	kind: 'code' | 'text' | 'note';
}

/** The question as the database reads it, so that everybody can see where a typed quote ends a text. */
export function tint({ sql }: Question): Tint[] {
	const typed = sql.flatMap((piece, i) => Array.from(piece.split(''), () => i % 2 === 1));
	const out: Tint[] = [];
	// A text, in which two quotes stand for one, then the two kinds of notes, then anything else.
	for (const { 0: part, index } of sql.join('').matchAll(/'(?:[^']|'')*(?:'|$)|--[^\n]*|\/\*[^]*?(?:\*\/|$)|[^'/-]+|[/-]/g)) {
		const kind = part[0] === "'" ? 'text' : /^(?:--|\/\*)/.test(part) ? 'note' : 'code';
		for (let i = 0; i < part.length; i++) {
			const last = out.at(-1);
			if (last?.kind === kind && last.typed === typed[index + i]) last.text += part[i];
			else out.push({ text: part[i]!, typed: typed[index + i]!, kind });
		}
	}
	return out;
}
