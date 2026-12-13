/** Cache names shared by the app and its service worker. Bump PACK_CACHE when model/engine files change. */
export const PACK_CACHE = 'tiffin-packs-v1';
export const SHELL_PREFIX = 'tiffin-shell-';
/** Files shared to Tiffin from the OS share sheet, held until /open picks them up. */
export const SHARE_CACHE = 'tiffin-share';

/** Large engines and AI models: cached on first use or on demand, never precached. */
export const isPackPath = (pathname: string) =>
	pathname.startsWith('/vendor/') || pathname.startsWith('/models/');
