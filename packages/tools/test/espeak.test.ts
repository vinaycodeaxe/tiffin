import { describe, expect, it } from 'vitest';
import createEspeakNG from '../../../tools/espeak/dist/espeak-ng.mjs';

// The committed eSpeak NG build (tools/espeak/build-espeak.sh) that text to speech ships: it loads, and
// phonemises American and British English and Hindi the way Kokoro expects.
describe('eSpeak NG build', async () => {
	const espeak = new (await createEspeakNG()).eSpeakNGWorker();
	const ipa = (text: string, voice: string) => {
		expect(espeak.set_voice(voice)).toBe(0);
		return espeak.synthesize_ipa(text).ipa.trim();
	};

	it('speaks English as phonemizer.js did, without separators between phonemes', () => {
		expect(ipa('Hello world', 'en-us')).toBe('həlˈoʊ wˈɜːld');
		expect(ipa('Hello world', 'en')).toBe('həlˈəʊ wˈɜːld');
		expect(ipa('Your files never leave your device', 'en-us')).toBe('jʊɹ fˈaɪlz nˈɛvɚ lˈiːv jʊɹ dɪvˈaɪs');
		// eSpeak NG 1.52's American vowel before r (older versions: oː).
		expect(ipa('seashore', 'en-us')).toBe('sˈiːʃɔːɹ');
	});

	it('includes Hindi', () => {
		expect(ipa('नमस्ते', 'hi')).toBe('nəmˈʌsteː');
	});

	it('lists its voices and refuses unknown ones', () => {
		const ids = espeak.list_voices().map((v) => v.identifier);
		expect(ids).toEqual(expect.arrayContaining(['gmw/en', 'gmw/en-US', 'inc/hi']));
		expect(espeak.set_voice('xx-nope')).not.toBe(0);
	});
});
