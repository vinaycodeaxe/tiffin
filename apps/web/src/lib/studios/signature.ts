export interface Signature {
	blob: Blob;
	/** Object URL for on-screen previews. */
	url: string;
	/** width / height */
	ratio: number;
}

const png = new WeakMap<Signature, Promise<Uint8Array>>();

/** PNG bytes of a signature, read once — identical bytes let the PDF embed it a single time. */
export function signaturePng(s: Signature): Promise<Uint8Array> {
	let bytes = png.get(s);
	if (!bytes) {
		bytes = s.blob.arrayBuffer().then((b) => new Uint8Array(b));
		png.set(s, bytes);
	}
	return bytes;
}
