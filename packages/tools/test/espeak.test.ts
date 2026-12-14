import { describe, expect, it } from 'vitest';
import createEspeakNG from '../../../tools/espeak/dist/espeak-ng.mjs';
import { normalizeHindi, phonemize } from '../src/lib/tts';

// The committed eSpeak NG build (tools/espeak/build-espeak.sh) that text to speech ships: it loads, and
// phonemises American and British English and Hindi the way Kokoro expects.
describe('eSpeak NG build', async () => {
	const espeak = new (await createEspeakNG()).eSpeakNGWorker();
	const ipa = (text: string, voice: string) => {
		expect(espeak.set_voice(voice)).toBe(0);
		return espeak.synthesize_ipa(text).ipa.trim();
	};
	const lines = async (text: string, voice: string) => ipa(text, voice).split('\n');

	it('ties multi-letter phonemes; untied, English is what phonemizer.js said', () => {
		expect(ipa('Hello world', 'en-us')).toBe('həlˈo^ʊ wˈɜːld');
		const untied = (text: string, voice: string) => ipa(text, voice).replace(/\^/g, '');
		expect(untied('Hello world', 'en')).toBe('həlˈəʊ wˈɜːld');
		expect(untied('Your files never leave your device', 'en-us')).toBe('jʊɹ fˈaɪlz nˈɛvɚ lˈiːv jʊɹ dɪvˈaɪs');
		// eSpeak NG 1.52's American vowel before r (older versions: oː).
		expect(untied('seashore', 'en-us')).toBe('sˈiːʃɔːɹ');
	});

	it('includes Hindi, and switches to English for words in Latin script', () => {
		expect(ipa('नमस्ते', 'hi')).toBe('nəmˈʌsteː');
		expect(ipa('चाय', 'hi')).toBe('cˈaːj');
		expect(ipa('Google', 'hi')).toBe('(^e^n)ɡˈuːɡə^l(^h^i)');
	});

	// Nasal vowels keep eSpeak NG's combining tilde (U+0303), which is what Kokoro's vocabulary has.
	it("gives Kokoro's Hindi phonemes for normalised Hindi and mixed text", async () => {
		const say = async (text: string) => phonemize(normalizeHindi(text), 'hi', lines);
		expect(await say('मैं Google पर search करता हूँ।')).toBe('mɛ\u0303 ɡˈuːɡəl pˈʌɾ sˈɜːʧ kˈʌɾtˌaː hu\u0303.');
		expect(await say('डॉ. शर्मा ने ₹500 दिए।')).toBe('ɖˈɔkʈəɾ ʃˈʌrmaː nˈeː pˈa\u0303csˈɔː ɾˈʊpjˌeː dˈɪeː.');
		expect(await say('15/08/1947 को')).toBe('pˈʌndɾəh ʌɡˈʌst ʊnnˈɪs sˈɔː sɛ\u0303tˈaːlis koː');
	});

	it('lists its voices and refuses unknown ones', () => {
		const ids = espeak.list_voices().map((v) => v.identifier);
		expect(ids).toEqual(expect.arrayContaining(['gmw/en', 'gmw/en-US', 'inc/hi']));
		expect(espeak.set_voice('xx-nope')).not.toBe(0);
	});
});
