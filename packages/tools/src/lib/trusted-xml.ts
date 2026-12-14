/**
 * Trusted Types for libraries that parse XML with DOMParser (docx-preview reads every DOCX part that way).
 * Pages enforce Trusted Types (require-trusted-types-for 'script'), and parseFromString is one of its
 * sinks even for XML. Documents parsed as XML are inert — their scripts never run — so while `fn` runs,
 * XML strings (and only XML) pass through the "tiffin" policy the content security policy allows.
 */

interface Policy {
	createHTML(input: string): unknown;
}

let policy: Policy | null | undefined;

function xmlPolicy(): Policy | null {
	if (policy !== undefined) return policy;
	const tt = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: { createHTML: (s: string) => string }): Policy } }).trustedTypes;
	try {
		policy = tt ? tt.createPolicy('tiffin', { createHTML: (s) => s }) : null;
	} catch {
		policy = null;
	}
	return policy;
}

export async function withXmlParsing<T>(fn: () => Promise<T>): Promise<T> {
	const p = xmlPolicy();
	if (!p || typeof DOMParser === 'undefined') return fn();
	const proto = DOMParser.prototype;
	const original = proto.parseFromString;
	proto.parseFromString = function (this: DOMParser, input: string, type: DOMParserSupportedType) {
		const value = typeof input === 'string' && /xml/i.test(type) ? (p.createHTML(input) as string) : input;
		return original.call(this, value, type);
	};
	try {
		return await fn();
	} finally {
		proto.parseFromString = original;
	}
}
