/**
 * Trusted Types: DOM-injection sinks only accept values from these policies.
 * The "default" policy is what third-party libraries hit when they create workers from strings;
 * it only allows same-origin and blob: script URLs.
 */
interface TrustedTypePolicyFactoryLike {
	createPolicy(
		name: string,
		rules: { createScriptURL?: (s: string) => string; createHTML?: (s: string) => string }
	): unknown;
}

function sameOriginScript(url: string): string {
	const u = new URL(url, location.href);
	if (u.origin === location.origin || u.protocol === 'blob:') return u.href;
	throw new TypeError(`Blocked cross-origin script URL: ${u.origin}`);
}

let installed = false;

export function installTrustedTypes(
	scope: { trustedTypes?: TrustedTypePolicyFactoryLike } = globalThis as never
): void {
	if (installed || !scope.trustedTypes) return;
	installed = true;
	try {
		scope.trustedTypes.createPolicy('default', { createScriptURL: sameOriginScript });
	} catch {
		// Already created (e.g. hot reload).
	}
}
