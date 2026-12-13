/** Absolute same-origin URL for a self-hosted asset (vendor engines, models). */
export function assetUrl(p: string): string {
	return new URL(p, location.origin).href;
}
