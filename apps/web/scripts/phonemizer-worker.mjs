// The eSpeak NG worker, shipped as /vendor/phonemizer/worker.js next to phonemizer.js (copy-vendor.mjs).
//
// eSpeak NG (GPL-3.0-or-later), packaged by phonemizer.js (Apache-2.0), runs here as a program of its own:
// this worker loads only ./phonemizer.js, never Tiffin's code, and exchanges nothing but plain data with
// the app — over a MessagePort the page hands it ({ type: 'connect' } + port), requests
// { id, text, language } are answered with { id, phonemes: string[] } or { id, error }.
// Sources: vendor/phonemizer/NOTICE.txt.
import { phonemize } from './phonemizer.js';

function serve(port) {
	port.onmessage = async ({ data }) => {
		const { id, text, language } = data ?? {};
		try {
			port.postMessage({
				id,
				phonemes: await phonemize(String(text ?? ''), String(language ?? 'en-us'))
			});
		} catch (e) {
			port.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
		}
	};
}

self.onmessage = ({ data, ports }) => {
	if (data?.type === 'connect' && ports[0]) serve(ports[0]);
};
