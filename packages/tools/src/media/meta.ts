import { defineTool } from '../lib/util';

export const transcribe = defineTool({
	id: 'media.transcribe',
	version: 1,
	title: 'Transcribe audio & video',
	summary: 'Speech to text and subtitles (SRT/VTT) — private, in 99 languages.',
	category: 'ai',
	keywords: ['speech to text', 'transcription', 'subtitles', 'captions', 'srt', 'vtt', 'whisper', 'meeting notes', 'voice memo', 'otter'],
	icon: 'audio-lines',
	kind: 'transform',
	accepts: ['audio/*', 'video/*'],
	produces: ['text/plain', 'application/x-subrip', 'text/vtt'],
	batch: 'map',
	env: 'main',
	heavy: true,
	packs: ['asr-tiny'],
	memoryFactor: 6,
	params: [
		{
			id: 'model',
			label: 'Accuracy',
			type: 'select',
			default: 'tiny',
			options: [
				{ value: 'tiny', label: 'Fast (41 MB model)' },
				{ value: 'base', label: 'Accurate (76 MB model)' }
			]
		},
		{
			id: 'language',
			label: 'Language',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Detect automatically' },
				{ value: 'english', label: 'English' },
				{ value: 'hindi', label: 'Hindi' },
				{ value: 'spanish', label: 'Spanish' },
				{ value: 'french', label: 'French' },
				{ value: 'german', label: 'German' },
				{ value: 'portuguese', label: 'Portuguese' },
				{ value: 'japanese', label: 'Japanese' },
				{ value: 'chinese', label: 'Chinese' }
			]
		},
		{
			id: 'outputs',
			label: 'Save as',
			type: 'select',
			default: 'txt+srt',
			options: [
				{ value: 'txt', label: 'Text (.txt)' },
				{ value: 'txt+srt', label: 'Text + subtitles (.srt)' },
				{ value: 'vtt', label: 'Web subtitles (.vtt)' }
			]
		},
		{ id: 'translate', label: 'Translate to English', type: 'boolean', default: false, advanced: true }
	],
	seo: {
		answer: 'Turn recordings into text and subtitles with Whisper running on your device — meetings, lectures and voice notes stay private.',
		steps: ['Drop an audio or video file.', 'Pick a language (or auto-detect).', 'Press Run — the speech model downloads once, then works offline.'],
		limits: ['Long recordings take a while on phones; a computer is several times faster.']
	}
});
