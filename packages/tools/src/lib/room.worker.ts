/// <reference lib="webworker" />
// Finds out for the page whether a stored file will have room (lookForRoom in result-file.ts).
import { claim, type Look, type Room } from './result-file';

self.onmessage = async ({ data: { handle, bytes, extra, patience, polite } }: MessageEvent<Look>) => {
	const found = await claim(handle, bytes, extra, patience, polite);
	if (typeof found !== 'string') found.close();
	self.postMessage((typeof found === 'string' ? found : 'enough') satisfies Room);
};
