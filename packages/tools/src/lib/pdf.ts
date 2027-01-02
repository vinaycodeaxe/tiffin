import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRef, PDFStream, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';

const n = PDFName.of;

/**
 * A reference can have the wrong generation number. Most readers go by the object's number alone, but pdf-lib would
 * take the object for missing and leave the page blank. Points such references at the object, unless it is in use:
 * then its number was given to something else after the first one was deleted. Returns how many were wrong.
 */
export function matchReferences(context: PDFContext): number {
	const objects = context.enumerateIndirectObjects();
	const used = new Set<PDFRef>();
	const wrong: { ref: PDFRef; replace: (right: PDFRef) => void }[] = [];
	const queue = objects.map(([, object]) => object);
	const follow = (value: PDFObject | undefined, replace: (right: PDFRef) => void) => {
		if (!(value instanceof PDFRef)) value && queue.push(value);
		else if (context.lookup(value)) used.add(value);
		else wrong.push({ ref: value, replace });
	};
	const { trailerInfo } = context;
	follow(trailerInfo.Root, (right) => (trailerInfo.Root = right));
	follow(trailerInfo.Info, (right) => (trailerInfo.Info = right));
	for (let item = queue.pop(); item; item = queue.pop()) {
		const holder = item instanceof PDFStream ? item.dict : item;
		if (holder instanceof PDFArray) for (let i = 0; i < holder.size(); i++) follow(holder.get(i), (right) => holder.set(i, right));
		else if (holder instanceof PDFDict) for (const [key, value] of holder.entries()) follow(value, (right) => holder.set(key, right));
	}
	if (!wrong.length) return 0;
	const spare = new Map(objects.flatMap(([ref]) => (used.has(ref) ? [] : [[ref.objectNumber, ref] as const])));
	const matched = wrong.filter(({ ref }) => spare.has(ref.objectNumber));
	for (const { ref, replace } of matched) replace(spare.get(ref.objectNumber)!);
	return matched.length;
}

async function openPdf(bytes: Uint8Array, options: Parameters<typeof PDFDocument.load>[1]): Promise<PDFDocument> {
	const doc = await PDFDocument.load(bytes, { ...options, updateMetadata: false });
	matchReferences(doc.context);
	return doc;
}

async function probePdf(bytes: Uint8Array, name: string): Promise<PDFDocument> {
	try {
		const doc = await openPdf(bytes, { ignoreEncryption: true });
		// A truncated PDF can parse without a catalog. Let encrypted documents take the password path.
		if (doc.isEncrypted || doc.catalog instanceof PDFDict) return doc;
	} catch {
		// The same localized read error applies to an outright parse failure.
	}
	throw unreadable(name);
}

export const unreadable = (name: string) =>
	new ToolError(phrase("Couldn't read “{name}” as a PDF.", { name }), 'The file may be damaged or not really a PDF. Try re-saving it from the app that made it.');

/** Review studios do not attempt decryption, even with an empty user password. */
export async function loadUnlockedPdf(bytes: Uint8Array, name: string): Promise<PDFDocument> {
	const doc = await probePdf(bytes, name);
	if (doc.isEncrypted || doc.context.trailerInfo.Encrypt)
		throw new ToolError('This PDF is locked or password-protected.', 'Choose an unlocked copy you have permission to use.');
	return doc;
}

/**
 * Load a PDF with friendly errors. Encrypted PDFs are decrypted when a password is given;
 * owner-only (empty user password) PDFs open without one.
 */
export async function loadPdf(bytes: Uint8Array, name: string, password?: string): Promise<PDFDocument> {
	const probe = await probePdf(bytes, name);
	if (!probe.isEncrypted) return probe;
	try {
		return await openPdf(bytes, { password: password ?? '' });
	} catch {
		throw new ToolError(
			phrase('“{name}” is password-protected.', { name }),
			password ? "That password didn't work — check it and try again." : 'Add its password in Options to open it.'
		);
	}
}

/** Where signatures and their fields can be direct dictionaries. */
const CONTAINERS = ['AcroForm', 'Fields', 'Kids', 'Annots', 'V'].map(n);

/** Every signature in a PDF, and every field that has one. */
export function signaturesIn({ context }: Pick<PDFDocument, 'context'>): PDFDict[] {
	const found: PDFDict[] = [];
	// Fields and their values can be direct dictionaries inside an array. Follow only
	// direct children here: indirect objects are already enumerated and can link back.
	const look = (obj: PDFObject | undefined): void => {
		if (obj instanceof PDFArray) for (let i = 0; i < obj.size(); i++) look(obj.get(i));
		if (!(obj instanceof PDFDict)) return;
		if (obj.has(n('ByteRange')) || obj.get(n('Type')) === n('Sig') || (obj.get(n('FT')) === n('Sig') && obj.has(n('V')))) found.push(obj);
		for (const key of CONTAINERS) look(obj.get(key));
	};
	for (const [, obj] of context.enumerateIndirectObjects()) look(obj);
	return found;
}

/** Those that say something about people. Adobe signs a form so that its free reader may save it. */
export function peoplesSignatures(doc: Pick<PDFDocument, 'catalog' | 'context'>): PDFDict[] {
	const perms = doc.catalog.lookup(n('Perms'));
	const rights = perms instanceof PDFDict ? ['UR3', 'UR'].map((key) => perms.lookup(n(key))) : [];
	return signaturesIn(doc).filter((part) => !rights.includes(part));
}

/** A blank signature widget (/FT /Sig without a value) isn't a signed document. */
export function mayBeSigned(doc: Pick<PDFDocument, 'catalog' | 'context'>): boolean {
	const perms = doc.catalog.lookup(n('Perms'));
	return (perms instanceof PDFDict && perms.has(n('DocMDP'))) || peoplesSignatures(doc).length > 0;
}

/** A part of the file that pdf-lib can't read, which it keeps as it is. */
function rawText(object: PDFInvalidObject, most = Infinity): string {
	const bytes = new Uint8Array(object.sizeInBytes());
	object.copyBytesInto(bytes, 0);
	return new TextDecoder('latin1').decode(bytes.subarray(0, most));
}

/** Every object that these lead to, following references. */
export function reachable(context: PDFContext, from: (PDFObject | undefined)[]): Set<PDFRef> {
	const refs = new Set<PDFRef>();
	const seen = new Set<PDFObject>();
	const queue = from.filter((item) => item !== undefined);
	let numbers: Map<number, PDFRef[]> | undefined;
	while (queue.length) {
		let item: PDFObject | undefined = queue.pop();
		if (item instanceof PDFRef) {
			if (refs.has(item)) continue;
			refs.add(item);
			const { objectNumber } = item;
			item = context.lookup(item);
			if (!item) {
				// Readers that only go by the number would still show what has it.
				if (!numbers) {
					numbers = new Map();
					for (const [ref] of context.enumerateIndirectObjects()) numbers.set(ref.objectNumber, [...(numbers.get(ref.objectNumber) ?? []), ref]);
				}
				queue.push(...(numbers.get(objectNumber) ?? []));
			}
		}
		// An object can be nothing but a reference to another.
		if (item instanceof PDFRef) queue.push(item);
		if (item instanceof PDFStream) item = item.dict;
		if (!item || seen.has(item)) continue;
		if (item instanceof PDFInvalidObject) for (const [, number, generation] of rawText(item).matchAll(/(\d{1,10})[\s\0]+(\d{1,5})[\s\0]+R\b/g)) queue.push(PDFRef.of(Number(number), Number(generation)));
		if (!(item instanceof PDFArray || item instanceof PDFDict)) continue;
		seen.add(item);
		for (const value of item instanceof PDFArray ? item.asArray() : item.values()) queue.push(value);
	}
	return refs;
}

/** Whether the file has a container of objects that pdf-lib can't open. It may hold anything. */
export function hasSealedObjects({ context }: PDFDocument): boolean {
	return context.enumerateIndirectObjects().some(([, object]) => object instanceof PDFInvalidObject && /\/ObjStm\b/.test(rawText(object, 4096)));
}

/**
 * Drops what the document no longer uses, such as a replaced picture: pdf-lib writes every object it holds. Returns
 * false, and drops nothing, when some of its objects can't be read.
 */
export async function dropUnused(doc: PDFDocument): Promise<boolean> {
	const { context } = doc;
	// Fonts and pictures added to the document only become objects now.
	await doc.flush();
	if (hasSealedObjects(doc)) return false;
	const { Root, Info, Encrypt, ID } = context.trailerInfo;
	const used = reachable(context, [Root, Info, Encrypt, ID]);
	for (const [ref] of context.enumerateIndirectObjects()) if (!used.has(ref)) context.delete(ref);
	return true;
}

export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
	try {
		return await doc.save({ useObjectStreams: true, addDefaultPage: false });
	} catch (error) {
		// The first standard for archive PDFs, PDF/A-1, doesn't allow packed objects, so pdf-lib refuses to write them.
		if (!/PDF\/A-1\b/.test(String((error as Error | undefined)?.message))) throw error;
		return doc.save({ useObjectStreams: false, addDefaultPage: false });
	}
}

export const PDF_MIME = 'application/pdf';
