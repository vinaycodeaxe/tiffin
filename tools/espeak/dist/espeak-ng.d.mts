// Types for espeak-ng.mjs (built by tools/espeak/build-espeak.sh): the parts of eSpeak NG's emscripten
// glue that Tiffin uses.
export interface ESpeakNGVoice {
	name: string;
	identifier: string;
	languages: { priority: number; name: string }[];
}

export interface ESpeakNGWorker {
	/** 0 when the voice exists. */
	set_voice(name: string): number;
	/** IPA, one line per clause; code is 0 on success. */
	synthesize_ipa(text: string): { code: number; ipa: string };
	list_voices(): ESpeakNGVoice[];
}

export interface ESpeakNGModule {
	eSpeakNGWorker: new () => ESpeakNGWorker;
}

export default function createEspeakNG(options?: Record<string, unknown>): Promise<ESpeakNGModule>;
