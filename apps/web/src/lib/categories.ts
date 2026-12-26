import type { Category } from '@tiffin/core';

/** The glyph beside each category's name. Its colour is --cat, from [data-cat] in app.css. */
export const categoryIcons: Record<Category, string> = {
	pdf: 'file-text',
	office: 'briefcase-business',
	image: 'image',
	media: 'clapperboard',
	ai: 'sparkles',
	text: 'type',
	data: 'database',
	dev: 'code-xml',
	security: 'lock-keyhole',
	archive: 'folder-archive',
	utility: 'wrench',
	calculator: 'calculator'
};

/**
 * The tools most visitors come for, first on /tools and on each category's page. To feature another tool,
 * add its ID; the rest of a category follows from A to Z.
 */
export const popularTools: Record<Category, string[]> = {
	pdf: [
		'pdf.compress',
		'pdf.merge',
		'pdf.split',
		'pdf.to-word',
		'pdf.from-images',
		'pdf.edit-sign'
	],
	office: [
		'office.word-to-pdf',
		'office.excel-to-pdf',
		'office.powerpoint-to-pdf',
		'office.compress',
		'office.csv-to-excel',
		'office.doc-to-docx'
	],
	image: [
		'image.compress',
		'image.resize',
		'image.convert',
		'image.passport',
		'image.signature',
		'image.crop'
	],
	media: [
		'media.compress',
		'media.convert',
		'media.trim',
		'media.extract-audio',
		'media.record',
		'media.to-gif'
	],
	ai: [
		'image.remove-bg',
		'media.transcribe',
		'image.upscale',
		'image.blur-faces',
		'media.tts',
		'ai.translate'
	],
	text: [
		'text.count',
		'text.grammar',
		'text.krutidev',
		'text.typing',
		'text.notepad',
		'text.handwriting'
	],
	data: [
		'data.csv-json',
		'data.merge-sheets',
		'data.csv-clean',
		'data.csv-studio',
		'data.json-format',
		'data.sql'
	],
	dev: ['dev.format', 'dev.diff', 'dev.regex', 'dev.base64', 'dev.jwt', 'dev.color'],
	security: [
		'security.password',
		'security.encrypt',
		'security.scrub',
		'security.totp',
		'security.checksum',
		'security.text-redactor'
	],
	archive: [
		'archive.zip',
		'archive.unzip',
		'archive.extract',
		'archive.zip-encrypt',
		'archive.email',
		'archive.rename'
	],
	utility: [
		'utility.qr',
		'utility.invoice',
		'utility.application',
		'utility.flashcards',
		'utility.rent-receipt',
		'utility.wheel'
	],
	calculator: ['calc.percentage', 'calc.age', 'calc.emi', 'calc.gst', 'calc.gratuity', 'calc.units']
};
