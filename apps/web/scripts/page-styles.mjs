// Every page carries its styles, so a first visit paints without waiting for style files (inlineStyleThreshold in
// vite.config.ts). A visitor who comes back has those files on the device, so the pages saved there link
// to them instead: the same styles inside every page would take 18 MiB more on each device and gain nothing.
const OFF = ' disabled media="(max-width: 0)"';
const INSIDE =
	/\s*<style>(?:(?!<style)[^])*?<\/style>((?:\s*<link href="[^"]+" rel="stylesheet" disabled media="\(max-width: 0\)">)+)/;

/**
 * The page with its styles in files: without the copy inside, and with SvelteKit's links to them switched on.
 * @param {string} html
 */
export function linkStyles(html) {
	if (!INSIDE.test(html))
		throw new Error('No styles inside this page: has SvelteKit changed how it writes them?');
	return html.replace(INSIDE, (_, links) => links.replaceAll(OFF, ''));
}
