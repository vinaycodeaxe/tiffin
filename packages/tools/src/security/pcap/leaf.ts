import { isSelfIssued, nameLine, readCertificates, titleOf } from '../certificate';

/** What matters about a server's certificate. */
export interface Leaf {
	name: string;
	issuer: string;
	/** Milliseconds since 1970. */
	from: number;
	to: number;
	names: string[];
	/** It vouches for itself, as on routers and test servers. */
	self: boolean;
}
const known = new WeakMap<Uint8Array, Leaf | null>();

export function readLeaf(der: Uint8Array): Leaf | undefined {
	let leaf = known.get(der);
	if (leaf === undefined) {
		leaf = null;
		try {
			const item = readCertificates(der).items[0];
			if (item) leaf = { name: titleOf(item), issuer: item.issuer.find(({ short }) => short === 'CN' || short === 'O')?.value ?? nameLine(item.issuer), from: item.from ?? -Infinity, to: item.to ?? Infinity, names: item.names.map((name) => name.value).slice(0, 100), self: isSelfIssued(item) };
		} catch {
			// Damaged ones are shown by their size alone.
		}
		known.set(der, leaf);
	}
	return leaf ?? undefined;
}
