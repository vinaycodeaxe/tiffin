import { base64ToUtf8, bytesToBase64, utf8ToBase64 } from '../../lib/codec';

/** Signed tokens (JWT, HS256) for the level in which nobody checks the signature. */
export async function signToken(claims: object, key: string): Promise<string> {
	const unsigned = [{ alg: 'HS256', typ: 'JWT' }, claims].map((part) => utf8ToBase64(JSON.stringify(part), true)).join('.');
	const bytes = (text: string) => new TextEncoder().encode(text);
	const hmac = await crypto.subtle.importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return `${unsigned}.${bytesToBase64(new Uint8Array(await crypto.subtle.sign('HMAC', hmac, bytes(unsigned))), true)}`;
}

/** The first two parts as text, or null if it isn't such a token. */
export function readToken(token: string): { head: string; claims: string; signature: string } | null {
	const [head, claims, signature, more] = token.trim().split('.');
	// The middle one may be empty for a moment, while somebody writes another.
	if (!head || signature === undefined || more !== undefined) return null;
	try {
		return { head: base64ToUtf8(head), claims: base64ToUtf8(claims!), signature };
	} catch {
		return null;
	}
}

/** The token with other claims. Its signature stays as it was, so it doesn't fit any more. */
export function withClaims(token: string, claims: string): string {
	const parts = token.trim().split('.');
	parts[1] = utf8ToBase64(claims, true);
	return parts.join('.');
}

/** The claims as an object, without checking anything. */
export function claimsOf(token: string): Record<string, unknown> | null {
	try {
		const claims: unknown = JSON.parse(readToken(token)!.claims);
		return claims && typeof claims === 'object' && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}
