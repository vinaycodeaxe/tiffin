import { describe, expect, it, vi } from 'vitest';
import { Decoder, goesRound, melBands, type Heard, type ModelFacts } from '../src/lib/whisper';

it('hears what the original does', () => {
	// Two tones, one growing and one fading. The values come from Hugging Face's own implementation.
	const tone = (i: number, hz: number) => Math.sin((2 * Math.PI * hz * i) / 16_000);
	const sound = Float32Array.from({ length: 48_000 }, (_, i) => 0.4 * (i / 48_000) * tone(i, 440) + 0.3 * (1 - i / 48_000) * tone(i, 2500));
	const bands = melBands(sound);
	for (const [band, frame, value] of [[0, 0, 0.474], [10, 5, 0.412], [10, 150, 1.15], [10, 290, 1.293], [52, 5, 0.056], [52, 150, -0.091], [40, 1000, -0.612]] as const)
		expect(bands[band * 3000 + frame]).toBeCloseTo(value, 3);
});

it('notices words that go round in circles', () => {
	expect(goesRound([5, 1, 1, 1, 1, 1, 1, 1, 1, 1])).toBe(true);
	expect(goesRound([9, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4])).toBe(true);
	expect(goesRound([1, 2, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(false);
	expect(goesRound([7, 7, 7])).toBe(false);
});

// A model with 20 words. Then come the end, the start, two languages, two tasks and the times.
const [END, START, EN, HI, TRANSLATE, TRANSCRIBE, SILENCE, FIRST_TIME] = [20, 21, 22, 23, 24, 25, 26, 28] as const;
const NEVER = 19;
const at = (seconds: number) => FIRST_TIME + seconds * 50;
const heard: Heard = { data: new Float32Array(), dims: [1, 0, 0] };
const facts: ModelFacts = {
	config: { vocab_size: FIRST_TIME + 1501, decoder_attention_heads: 1, d_model: 1 },
	generation: {
		decoder_start_token_id: START,
		eos_token_id: END,
		no_timestamps_token_id: FIRST_TIME - 1,
		suppress_tokens: [NEVER],
		lang_to_id: { '<|en|>': EN, '<|hi|>': HI },
		task_to_id: { transcribe: TRANSCRIBE, translate: TRANSLATE }
	},
	// "न" has three bytes, here in two tokens.
	tokenizer: { model: { vocab: { Ġhi: 0, 'à¤': 1, '¨': 2 } } }
};

/** A decoder that would write what `likes` gives for all tokens so far: each with its score. */
async function decoder(likes: (tokens: number[]) => Record<number, number>) {
	const said: number[] = [];
	class Tensor {
		constructor(public type: string, public data: ArrayLike<unknown>, public dims: number[]) {}
	}
	const session = {
		inputNames: ['input_ids'],
		async run({ input_ids }: { input_ids: Tensor }) {
			const ids = Array.from(input_ids.data as ArrayLike<bigint>, Number);
			const size = facts.config.vocab_size;
			const logits = new Float32Array(ids.length * size).fill(-20);
			for (const [i, id] of ids.entries()) {
				said.push(id);
				for (const [token, score] of Object.entries(likes(said))) logits[i * size + Number(token)] = score;
			}
			return { logits: { data: logits } };
		}
	};
	const ort = { Tensor, InferenceSession: { create: async () => session } } as unknown as Parameters<typeof Decoder.load>[0];
	return Decoder.load(ort, new Uint8Array(), facts);
}
/** Likes to say one token after another, whatever it's allowed to. */
const saying = (...tokens: number[]) => (said: number[]) => (said.length < 3 ? {} : { [tokens[said.length - 3] ?? END]: 10 });
const options = { language: 'hi', task: 'transcribe' } as const;

describe('the words of a window', () => {
	it('come with the times around them, until the model ends', async () => {
		const words = [at(0), 3, 4, at(2), at(2.5), 5, at(4)];
		expect(await (await decoder(saying(...words))).write(heard, options)).toEqual({ tokens: words, round: false, unsure: false });
	});

	it('never go back in time, or use what the model shouldn’t say', async () => {
		const { tokens } = await (await decoder((said) => (said.length === 5 ? { [NEVER]: 10, 4: 9 } : saying(at(1), 3, 4, at(0.5), at(0.2))(said)))).write(heard, options);
		expect(tokens.slice(0, 4)).toEqual([at(1), 3, 4, at(1.02)]);
		expect(tokens.every((token, i) => token < FIRST_TIME || tokens.slice(0, i).every((before) => before <= token))).toBe(true);
		expect(tokens).not.toContain(NEVER);
	});

	it('are none when nobody speaks, even if the model makes some up', async () => {
		/** What it writes, if it thinks with this likelihood that nobody speaks, and is `sure` of its words or not. */
		const written = async (silence: number, sure: boolean) => {
			const onTokens = vi.fn();
			const others: Record<number, number> = sure ? {} : { 5: 9.9, 6: 9.9, 7: 9.9, 8: 9.9, 9: 9.9 };
			const model = await decoder((said) => (said.length === 1 ? { [SILENCE]: 5 + Math.log(silence / (1 - silence)), 3: 5 } : said.length < 4 ? saying(at(0))(said) : { ...others, ...saying(at(0), 3, at(1))(said) }));
			const { tokens, unsure } = await model.write(heard, { ...options, onTokens });
			return [tokens.length, unsure, onTokens.mock.calls.length];
		};
		expect(await written(0.9, true)).toEqual([0, undefined, 0]);
		expect(await written(0.6, false)).toEqual([0, undefined, 0]);
		expect(await written(0.6, true)).toEqual([3, false, 0]);
		expect(await written(0.1, false)).toEqual([3, true, 3]);
	});

	it('get out of a circle at the second try', async () => {
		const circling = () => decoder((said) => (said.length < 3 ? {} : said.length === 3 ? { [at(0)]: 10 } : { 3: 10, 4: 9, [END]: 8 }));
		expect((await (await circling()).write(heard, options)).round).toBe(true);
		const { tokens, round } = await (await circling()).write(heard, { ...options, fresh: true });
		expect([tokens.slice(1), round]).toEqual([[3, 3, 3, 4, 3, 3], false]);
	});

	it('are put together from bytes', async () => {
		const model = await decoder(saying());
		expect(model.text([0, at(1), 1, 2, END])).toBe(' hiन');
		expect(model.text([0, 1])).toBe(' hi');
	});
});

it('says how likely each language is, and less when nobody seems to speak', async () => {
	const chances = async (silence: number) => {
		const found = await (await decoder(() => ({ [EN]: 1, [HI]: 1 + Math.log(3), 3: 20, [SILENCE]: silence }))).language(heard);
		return [...found].map(([code, chance]) => [code, Math.round(chance * 100)]);
	};
	expect(await chances(0)).toEqual([['en', 25], ['hi', 75]]);
	expect(await chances(20 + Math.log(3))).toEqual([['en', 6], ['hi', 19]]);
});
