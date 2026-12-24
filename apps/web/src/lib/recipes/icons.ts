/**
 * A recipe is saved and shared with an emoji. Show the matching glyph instead, so every recipe is legible
 * in both themes and lines up with the tool icons, while older saved recipes and share codes keep working.
 */
const glyphs: Record<string, string> = {
	'🍱': 'layers',
	'📧': 'mail',
	'🔎': 'search',
	'🖼️': 'image',
	'🗜️': 'minimize-2',
	'🔒': 'lock',
	'🧾': 'receipt-text',
	'🎙️': 'mic',
	'📊': 'chart-column',
	'🪪': 'id-card',
	'✨': 'sparkles',
	'🚀': 'rocket',
	'🛍️': 'shopping-bag',
	'🔍': 'image-upscale',
	'🫥': 'scan-face',
	'🎓': 'graduation-cap',
	'📱': 'smartphone',
	'🕶️': 'eye-off',
	'🔐': 'lock-keyhole',
	'🧹': 'braces',
	'💬': 'captions',
	'🧼': 'brush-cleaning',
	'📲': 'video',
	'🎨': 'palette',
	'🟣': 'circle-user-round',
	'🗝️': 'folder-lock',
	'🗂️': 'files'
};

export function recipeIcon(emoji?: string): string {
	return (emoji && glyphs[emoji]) || 'layers';
}

/** What the builder offers: the value to save, and a name for people who can't see the glyph. */
export const recipeIconChoices = [
	{ emoji: '🍱', label: 'Stack' },
	{ emoji: '📧', label: 'Email' },
	{ emoji: '🔎', label: 'Search' },
	{ emoji: '🖼️', label: 'Picture' },
	{ emoji: '🗜️', label: 'Smaller file' },
	{ emoji: '🔒', label: 'Lock' },
	{ emoji: '🧾', label: 'Receipt' },
	{ emoji: '🎙️', label: 'Microphone' },
	{ emoji: '📊', label: 'Chart' },
	{ emoji: '🪪', label: 'ID card' },
	{ emoji: '✨', label: 'Sparkles' },
	{ emoji: '🚀', label: 'Rocket' }
];
