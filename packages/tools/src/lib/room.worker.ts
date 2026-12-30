/// <reference lib="webworker" />
// Finds out for a tool on the page whether a stored file will have room (checkRoom in result-file.ts).
import { claim, type Room } from './result-file';

self.onmessage = async ({ data }: MessageEvent<{ handle: FileSystemFileHandle; bytes: number }>) => {
	const found = await claim(data.handle, data.bytes);
	if (typeof found !== 'string') found.close();
	self.postMessage((typeof found === 'string' ? found : 'enough') satisfies Room);
};
