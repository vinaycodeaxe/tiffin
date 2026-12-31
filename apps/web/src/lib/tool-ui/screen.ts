type Screen = typeof import('#lib/run/screen.js');
let screen: Screen | undefined;

/** What shows a run: tools load it with the first file. */
export const loadScreen = async (): Promise<Screen> =>
	(screen ??= await import('#lib/run/screen.js'));
/** Once it's there, a page can show a task from its first moment. */
export const screenNow = () => screen;
