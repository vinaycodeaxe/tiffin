/**
 * Vendored engines are served from /vendor/<package>-<content hash>/ so browsers keep them without ever
 * revalidating (apps/web/vendor.config.js explains why). Code names their files by package, e.g.
 * '/vendor/tesseract/worker.min.js'; every assetUrl() passes the path through vendorPath(), which adds the
 * folder's hash from the layout the build defines as __VENDOR__ (unhashed where there is no build, e.g. tests).
 */
declare const __VENDOR__: { dirs: Record<string, string>; manifest: string } | undefined;

const layout: { dirs: Record<string, string>; manifest: string } =
	typeof __VENDOR__ === 'undefined' ? { dirs: {}, manifest: 'manifest.json' } : __VENDOR__;

/** '/vendor/tesseract/worker.min.js' → '/vendor/tesseract-1a2b3c4d/worker.min.js'; other paths are unchanged. */
export function vendorPath(path: string, dirs: Record<string, string> = layout.dirs): string {
	const m = /^(\/?vendor\/)([^/]+)(\/.*)?$/.exec(path);
	const name = m?.[2];
	if (!m || !name || !Object.hasOwn(dirs, name)) return path;
	return `${m[1]}${dirs[name]}${m[3] ?? ''}`;
}

/** The vendored folders of this build (values: '<package>-<hash>'). */
export const VENDOR_DIRS: readonly string[] = Object.values(layout.dirs);

/** Site path of the list of every vendored file with its size and SHA-256. */
export const VENDOR_MANIFEST = `/vendor/${layout.manifest}`;
