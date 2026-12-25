import {
	blankDoc,
	formatDocNumber,
	nextSequence,
	normalizeDoc,
	NUMBER_PATTERNS,
	type DocKind,
	type InvoiceDoc
} from '@tiffin/tools/lib/invoice';
import { idb } from '#lib/storage/idb.js';
import { COUNTERS, PROFILE, tellInvoices } from '#lib/storage/invoices.js';

/** Invoice drafts live in IndexedDB; the business profile and counters in localStorage. */
export interface Draft {
	id: string;
	updated: number;
	doc: InvoiceDoc;
}

type Profile = Pick<
	InvoiceDoc,
	| 'seller'
	| 'bank'
	| 'upi'
	| 'logo'
	| 'signature'
	| 'signatory'
	| 'accent'
	| 'currency'
	| 'gst'
	| 'words'
	| 'terms'
>;

export async function listDrafts(): Promise<Draft[]> {
	try {
		const all = await idb.all<Draft>('invoices');
		return all.sort((a, b) => b.updated - a.updated);
	} catch {
		return [];
	}
}

export async function saveDraft(id: string, doc: InvoiceDoc): Promise<Draft> {
	const draft: Draft = { id, updated: Date.now(), doc };
	await idb.put<Draft>('invoices', draft);
	tellInvoices('changed');
	return draft;
}

export async function deleteDraft(id: string): Promise<void> {
	await idb.delete('invoices', id);
	tellInvoices('changed');
}

export function saveProfile(doc: InvoiceDoc): void {
	const p: Profile = {
		seller: doc.seller,
		bank: doc.bank,
		upi: doc.upi,
		logo: doc.logo,
		signature: doc.signature,
		signatory: doc.signatory,
		accent: doc.accent,
		currency: doc.currency,
		gst: doc.gst,
		words: doc.words,
		terms: doc.terms
	};
	try {
		localStorage.setItem(PROFILE, JSON.stringify(p));
	} catch {
		/* storage full (e.g. a big logo): the draft itself is still saved */
	}
}

function loadProfile(): Partial<Profile> {
	try {
		return JSON.parse(localStorage.getItem(PROFILE) ?? '{}') as Partial<Profile>;
	} catch {
		return {};
	}
}

function counters(): Partial<Record<DocKind, string>> {
	try {
		return JSON.parse(localStorage.getItem(COUNTERS) ?? '{}') as Partial<Record<DocKind, string>>;
	} catch {
		return {};
	}
}

/** Remember the last number used for a kind, so the next document continues the series. */
export function rememberNumber(kind: DocKind, number: string): void {
	try {
		localStorage.setItem(COUNTERS, JSON.stringify({ ...counters(), [kind]: number }));
	} catch {
		/* ignore */
	}
}

export function nextNumber(kind: DocKind, now = new Date()): string {
	const last = counters()[kind];
	if (!last) return formatDocNumber(NUMBER_PATTERNS[kind], 1, now);
	const seq = nextSequence(last);
	// Keep the user's own prefix: replace the last run of digits, keeping its width.
	const m = /(\d+)(?!.*\d)/.exec(last);
	return m
		? last.slice(0, m.index) +
				String(seq).padStart(m[1]!.length, '0') +
				last.slice(m.index + m[1]!.length)
		: `${last}-${seq}`;
}

/** A fresh document pre-filled with the saved business profile and the next number. */
export function newDoc(kind: DocKind = 'invoice'): InvoiceDoc {
	const base = blankDoc(kind);
	const p = loadProfile();
	const doc = normalizeDoc({ ...base, ...p, kind, items: base.items, number: nextNumber(kind) });
	return doc;
}
