// The eSpeak NG worker, shipped as /vendor/phonemizer/worker.js next to espeak-ng.mjs (copy-vendor.mjs).
//
// eSpeak NG (GPL-3.0-or-later; built from release 1.52.0 by tools/espeak/build-espeak.sh) runs here as a
// program of its own: this worker loads only ./espeak-ng.mjs, never Tiffin's code, and exchanges nothing but
// plain data with the app — over a MessagePort the page hands it ({ type: 'connect' } + port), requests
// { id, text, language } are answered with { id, phonemes: string[] } or { id, error }.
// Licence and sources: vendor/phonemizer/NOTICE.txt.
import createEspeakNG from './espeak-ng.mjs';

let engine = null;

/** IPA for a text, one line per clause, in eSpeak NG's voice for a language such as 'en-us' or 'hi'. */
async function phonemize(text, language) {
	engine ??= createEspeakNG().then((m) => new m.eSpeakNGWorker());
	const espeak = await engine;
	if (espeak.set_voice(language) !== 0)
		throw new Error(`eSpeak NG has no voice for “${language}”.`);
	return espeak
		.synthesize_ipa(text)
		.ipa.split('\n')
		.filter((line) => line.length > 0);
}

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
