import { uiLabel } from '@tiffin/core';
import { error } from '@sveltejs/kit';
import { tools } from '@tiffin/tools';
import { officeSize } from '@tiffin/tools/lib/office-pack';
import { exactSizes, sizePages } from '#lib/exact-sizes.server.js';
import {
	hasTranslation,
	isToolLocale,
	taskPath,
	toolLocales,
	versions,
	type ToolLocale
} from '#lib/i18n/tool-pages.js';
import { link } from '#lib/paths.js';
import { previewFor } from '#lib/previews.server.js';
import {
	CATEGORIES,
	categoryPath,
	homeRecipes,
	recipeCard,
	registry,
	sureDownload,
	toolCard,
	toolHref,
	toolSlug
} from '#lib/registry.js';
import studioHeights from '#lib/studios/heights.json';
import { studioCode } from '#lib/studios/studio-code.server.js';
import type { EntryGenerator, PageServerLoad } from './$types';

const pages = new Map(tools.map((tool) => [toolSlug(tool), tool]));
const heights: Record<string, number[] | undefined> = studioHeights;
export const entries: EntryGenerator = () =>
	[...pages.keys(), ...exactSizes.keys()].flatMap((slug) => [
		{ slug },
		...(hasTranslation(slug) ? toolLocales.map((lang) => ({ lang, slug })) : [])
	]);

// Public links can start a different task with a new file. Results handoffs cannot.
const related: Record<string, string[]> = {
	'security.hex': [
		'security.file-type',
		'security.stego',
		'security.yara',
		'security.macros',
		'security.apk',
		'security.cipher'
	],
	'security.stego': [
		'security.hex',
		'security.cipher',
		'text.morse',
		'security.practice-lab',
		'image.exif',
		'image.compare'
	],
	'security.hash-kind': [
		'dev.hash',
		'security.password-hash',
		'security.password-check',
		'security.cipher',
		'text.list',
		'security.hex'
	],
	'dev.hash': [
		'security.hash-kind',
		'security.password-hash',
		'security.checksum',
		'security.password',
		'dev.base64',
		'dev.jwt'
	],
	'security.yara': [
		'security.hex',
		'security.macros',
		'security.apk',
		'security.secrets',
		'security.file-type',
		'text.list'
	],
	'security.file-type': [
		'security.hex',
		'security.checksum',
		'security.yara',
		'security.apk',
		'security.macros',
		'security.scrub'
	],
	'security.text-redactor': [
		'security.mask',
		'pdf.redact',
		'security.clean-link',
		'pdf.to-text',
		'image.screenshot',
		'security.privacy-ctf'
	],
	'security.privacy-ctf': [
		'security.practice-lab',
		'security.cipher',
		'image.screenshot',
		'security.spreadsheet',
		'security.text-redactor',
		'media.visualiser',
		'data.ctf-results'
	],
	'security.clean-link': [
		'security.link-check',
		'dev.url',
		'security.har',
		'security.text-redactor',
		'security.mask',
		'security.fingerprint'
	],
	'security.har': [
		'security.headers',
		'security.secrets',
		'security.clean-link',
		'security.text-redactor',
		'dev.curl',
		'security.mask'
	],
	'security.pcap': [
		'security.nmap',
		'security.evtx',
		'security.server-log',
		'security.subnet',
		'security.hex',
		'security.har'
	],
	'security.nmap': [
		'security.pcap',
		'security.server-log',
		'security.evtx',
		'security.subnet',
		'security.cvss',
		'security.certificate'
	],
	'security.server-log': [
		'security.evtx',
		'security.pcap',
		'security.nmap',
		'security.headers',
		'security.ssh-key',
		'text.list'
	],
	'security.evtx': [
		'security.server-log',
		'security.pcap',
		'security.nmap',
		'security.macros',
		'security.hex',
		'data.csv-studio'
	],
	'security.certificate': [
		'security.make-certificate',
		'security.headers',
		'security.checksum',
		'security.file-type',
		'dev.jwt',
		'dev.base64'
	],
	'dev.curl': ['security.headers', 'security.har', 'dev.query', 'dev.format', 'dev.jwt', 'dev.url'],
	'text.notepad': ['security.note', 'text.grammar', 'text.markdown', 'text.count'],
	'text.grammar': ['text.count', 'text.repetition', 'text.clean', 'text.notepad'],
	'utility.meeting': ['dev.timestamp', 'calc.duration', 'utility.timer'],
	'utility.keyboard-test': ['utility.screen-test', 'dev.shortcut', 'dev.browser'],
	'utility.screen-test': ['utility.keyboard-test', 'image.colour-vision', 'dev.browser'],
	'utility.email-signature': ['utility.qr', 'image.resize', 'dev.html', 'utility.invoice'],
	'calc.land': ['calc.units', 'calc.paint-tiles', 'calc.emi', 'calc.percentage'],
	'calc.paint-tiles': ['calc.land', 'calc.units', 'calc.shopping', 'calc.bill-splitter'],
	'security.spreadsheet': [
		'security.scrub',
		'security.mask',
		'security.file-type',
		'data.csv-studio',
		'security.privacy-ctf'
	],
	'security.mask': [
		'security.spreadsheet',
		'security.text-redactor',
		'data.csv-studio',
		'data.json-studio'
	],
	'security.backup': ['security.checksum', 'security.file-type', 'archive.zip'],
	'security.checksum': [
		'security.hash-kind',
		'security.backup',
		'security.file-type',
		'security.encrypt',
		'security.certificate',
		'archive.zip'
	],
	'security.encrypt': [
		'security.decrypt',
		'security.note',
		'archive.zip-encrypt',
		'pdf.protect',
		'security.checksum'
	],
	'security.decrypt': ['security.encrypt', 'security.note', 'archive.unzip', 'pdf.unlock'],
	'security.email-headers': [
		'archive.email',
		'security.link-check',
		'security.macros',
		'security.apk',
		'pdf.inspect',
		'text.list'
	],
	'security.apk': [
		'security.macros',
		'security.email-headers',
		'pdf.inspect',
		'security.link-check',
		'security.hex',
		'security.yara'
	],
	'security.macros': [
		'security.apk',
		'security.email-headers',
		'pdf.inspect',
		'security.yara',
		'security.hex',
		'office.word-to-pdf'
	],
	'security.note': ['security.encrypt', 'security.decrypt', 'text.notepad', 'archive.zip-encrypt'],
	'pdf.split': ['pdf.pages', 'pdf.merge', 'pdf.compress', 'pdf.crop', 'pdf.layout'],
	'pdf.to-powerpoint': [
		'office.powerpoint-to-pdf',
		'pdf.ocr',
		'pdf.to-word',
		'pdf.to-images',
		'office.compress'
	],
	'office.compress': [
		'pdf.compress',
		'image.compress',
		'security.scrub',
		'office.powerpoint-to-pdf',
		'office.word-to-pdf',
		'archive.zip'
	],
	'pdf.whatsapp': ['pdf.merge', 'pdf.protect', 'pdf.redact', 'security.text-redactor'],
	'pdf.protect': ['pdf.unlock', 'pdf.inspect', 'pdf.redact', 'security.encrypt'],
	'pdf.unlock': ['pdf.protect', 'pdf.inspect', 'security.decrypt', 'archive.unzip'],
	'archive.unzip': [
		'archive.zip',
		'archive.zip-encrypt',
		'archive.extract',
		'security.checksum',
		'archive.email'
	],
	'security.scrub': ['security.spreadsheet', 'security.file-type', 'image.exif', 'pdf.redact'],
	'pdf.redact': [
		'security.text-redactor',
		'security.scrub',
		'pdf.to-text',
		'pdf.ocr',
		'pdf.compare',
		'pdf.compress'
	],
	'data.json-studio': [
		'data.to-sql',
		'data.convert',
		'data.json-format',
		'security.mask',
		'data.sample-data',
		'data.to-pdf',
		'data.sql'
	],
	'data.csv-studio': [
		'data.csv-validator',
		'data.merge-sheets',
		'data.compare-sheets',
		'data.to-sql',
		'data.table-chart',
		'calc.statistics',
		'data.csv-clean',
		'utility.certificates',
		'data.convert',
		'data.sql'
	],
	'data.csv-validator': [
		'data.csv-clean',
		'data.csv-studio',
		'data.table-chart',
		'calc.statistics',
		'data.ctf-results'
	],
	'data.to-sql': ['data.csv-studio', 'data.json-studio', 'data.csv-validator', 'data.sql'],
	'data.sql': [
		'data.sqlite',
		'data.parquet',
		'data.to-sql',
		'data.csv-studio',
		'data.json-studio',
		'data.table-chart'
	],
	'data.convert': [
		'data.merge-sheets',
		'data.split-sheet',
		'data.to-sql',
		'data.csv-studio',
		'data.json-studio',
		'data.to-pdf'
	],
	'data.csv-clean': [
		'data.merge-sheets',
		'data.compare-sheets',
		'data.csv-validator',
		'data.csv-studio'
	],
	'data.merge-sheets': [
		'data.split-sheet',
		'data.compare-sheets',
		'data.csv-clean',
		'data.convert',
		'data.sql'
	],
	'data.compare-sheets': [
		'data.merge-sheets',
		'data.split-sheet',
		'dev.diff',
		'data.csv-validator',
		'data.csv-studio'
	],
	'data.split-sheet': [
		'data.merge-sheets',
		'data.compare-sheets',
		'data.convert',
		'data.csv-studio',
		'archive.zip'
	],
	'data.sqlite': ['data.sql', 'data.parquet', 'data.csv-studio', 'data.to-sql'],
	'data.parquet': ['data.sqlite', 'data.sql', 'data.csv-studio', 'data.convert'],
	'data.contacts': [
		'utility.qr',
		'utility.calendar',
		'archive.email',
		'data.csv-studio',
		'data.merge-sheets'
	],
	'archive.email': [
		'security.email-headers',
		'security.link-check',
		'pdf.inspect',
		'data.contacts',
		'utility.calendar',
		'pdf.merge'
	],
	'utility.calendar': ['dev.timestamp', 'data.contacts', 'dev.cron', 'archive.email'],
	'data.ctf-results': [
		'data.csv-validator',
		'data.table-chart',
		'image.social-card',
		'security.privacy-ctf'
	],
	'data.table-chart': [
		'calc.statistics',
		'data.csv-studio',
		'data.csv-validator',
		'data.sample-data'
	],
	'data.sample-data': ['data.table-chart', 'data.csv-validator', 'data.json-studio', 'data.sql'],
	'calc.statistics': [
		'data.table-chart',
		'data.csv-validator',
		'data.csv-studio',
		'calc.percentage',
		'utility.draw',
		'calc.scientific',
		'calc.campaign',
		'calc.revenue',
		'calc.cgpa'
	],
	'calc.percentage': [
		'calc.fractions',
		'calc.scientific',
		'calc.quadratic',
		'calc.statistics',
		'calc.units',
		'calc.cgpa'
	],
	'image.ocr': [
		'pdf.ocr',
		'pdf.scan',
		'office.word-to-pdf',
		'ai.translate',
		'media.tts',
		'text.clean'
	],
	'text.krutidev': [
		'office.doc-to-docx',
		'text.typing',
		'image.ocr',
		'office.word-to-pdf',
		'ai.translate',
		'text.unicode'
	],
	'text.typing': [
		'text.count',
		'text.krutidev',
		'utility.timer',
		'text.handwriting',
		'text.repetition'
	],
	'text.handwriting': [
		'text.markdown',
		'text.styled',
		'text.typing',
		'pdf.merge',
		'pdf.compress',
		'utility.paper'
	],
	'image.name-date': [
		'image.passport',
		'utility.application',
		'image.signature',
		'image.compress',
		'image.resize'
	],
	'calc.cgpa': ['calc.attendance', 'calc.percentage', 'calc.statistics', 'office.resume'],
	'calc.attendance': ['calc.cgpa', 'calc.percentage', 'utility.timer', 'calc.age'],
	'calc.number-words': ['calc.units', 'utility.invoice', 'utility.rent-receipt', 'calc.gst'],
	'calc.gratuity': [
		'calc.deposits',
		'calc.sip',
		'calc.pay',
		'calc.age',
		'calc.number-words',
		'calc.purchasing-power'
	],
	'calc.deposits': [
		'calc.returns',
		'calc.savings',
		'calc.sip',
		'calc.emi',
		'calc.gratuity',
		'calc.number-words'
	],
	'utility.rent-receipt': [
		'utility.invoice',
		'utility.expense-report',
		'calc.number-words',
		'pdf.edit-sign',
		'pdf.merge'
	],
	'calc.units': [
		'calc.land',
		'calc.duration',
		'calc.pace',
		'calc.electricity',
		'calc.fuel',
		'dev.base',
		'calc.number-words'
	],
	'dev.timestamp': [
		'utility.meeting',
		'calc.duration',
		'utility.calendar',
		'utility.timer',
		'calc.age',
		'dev.cron'
	],
	'dev.base': ['calc.integers', 'calc.units', 'calc.scientific'],
	'calc.duration': ['utility.timer', 'calc.pace', 'dev.timestamp', 'calc.units'],
	'utility.timer': [
		'calc.duration',
		'calc.pace',
		'media.metronome',
		'utility.wheel',
		'text.typing',
		'utility.flashcards'
	],
	'utility.draw': [
		'utility.wheel',
		'calc.statistics',
		'text.list',
		'calc.integers',
		'utility.word-search'
	],
	'utility.wheel': ['utility.draw', 'utility.timer', 'text.list', 'text.clean'],
	'utility.qr': [
		'utility.barcode',
		'security.link-check',
		'utility.invoice',
		'image.svg-to-png',
		'data.contacts',
		'utility.email-signature'
	],
	'utility.paper': ['utility.word-search', 'utility.flashcards', 'pdf.layout', 'pdf.nup'],
	'utility.word-search': [
		'utility.flashcards',
		'utility.paper',
		'utility.certificates',
		'utility.draw',
		'text.list'
	],
	'utility.certificates': [
		'data.csv-studio',
		'utility.flashcards',
		'utility.word-search',
		'image.social-card',
		'pdf.edit-sign'
	],
	'utility.flashcards': [
		'utility.word-search',
		'utility.paper',
		'utility.certificates',
		'utility.timer',
		'data.csv-studio'
	],
	'calc.scientific': ['calc.quadratic', 'calc.fractions', 'calc.integers', 'calc.statistics'],
	'calc.fractions': ['calc.integers', 'calc.percentage', 'calc.scientific', 'calc.quadratic'],
	'calc.integers': ['calc.fractions', 'calc.scientific', 'dev.base', 'utility.draw'],
	'calc.quadratic': ['calc.scientific', 'calc.fractions', 'calc.integers'],
	'calc.pace': ['calc.duration', 'utility.timer', 'calc.units'],
	'calc.electricity': ['calc.units', 'calc.fuel', 'calc.bill-splitter', 'calc.paint-tiles'],
	'calc.fuel': ['calc.units', 'calc.electricity', 'calc.bill-splitter', 'utility.expense-report'],
	'utility.invoice': [
		'utility.expense-report',
		'calc.bill-splitter',
		'calc.gst',
		'calc.freelance',
		'utility.purchase-order',
		'utility.packing-list',
		'utility.rent-receipt'
	],
	'utility.expense-report': [
		'calc.bill-splitter',
		'utility.invoice',
		'data.table-chart',
		'calc.gst',
		'calc.pay',
		'calc.break-even',
		'utility.rent-receipt'
	],
	'calc.bill-splitter': [
		'utility.expense-report',
		'calc.gst',
		'calc.percentage',
		'calc.shopping',
		'calc.pricing'
	],
	'calc.sip': [
		'calc.returns',
		'calc.savings',
		'calc.purchasing-power',
		'calc.emi',
		'calc.percentage',
		'calc.bill-splitter',
		'calc.age',
		'calc.gst',
		'calc.statistics',
		'calc.deposits'
	],
	'calc.shopping': [
		'calc.units',
		'calc.pricing',
		'calc.bill-splitter',
		'calc.percentage',
		'calc.paint-tiles'
	],
	'calc.pricing': ['calc.break-even', 'calc.shopping', 'calc.gst', 'calc.revenue'],
	'calc.break-even': ['calc.pricing', 'calc.revenue', 'utility.expense-report'],
	'calc.pay': ['calc.gratuity', 'calc.freelance', 'calc.savings', 'utility.invoice'],
	'calc.freelance': ['utility.invoice', 'calc.pay', 'utility.expense-report', 'calc.break-even'],
	'calc.campaign': ['calc.revenue', 'calc.break-even', 'calc.statistics'],
	'calc.revenue': ['calc.campaign', 'calc.pricing', 'calc.break-even', 'data.table-chart'],
	'calc.returns': ['calc.sip', 'calc.savings', 'calc.purchasing-power', 'calc.deposits'],
	'calc.savings': [
		'calc.returns',
		'calc.sip',
		'calc.purchasing-power',
		'calc.emi',
		'calc.deposits'
	],
	'calc.purchasing-power': ['calc.savings', 'calc.returns', 'calc.sip'],
	'utility.packing-list': ['utility.purchase-order', 'utility.invoice', 'utility.barcode'],
	'utility.purchase-order': ['utility.packing-list', 'utility.invoice', 'calc.pricing', 'calc.gst'],
	'archive.rename': ['archive.duplicates', 'archive.storage', 'archive.zip', 'archive.zip-encrypt'],
	'archive.duplicates': ['archive.storage', 'archive.rename', 'security.checksum', 'archive.zip'],
	'archive.storage': ['archive.duplicates', 'archive.rename', 'archive.zip', 'archive.extract'],
	'archive.zip': [
		'archive.rename',
		'archive.duplicates',
		'archive.storage',
		'archive.zip-encrypt',
		'archive.unzip'
	],
	'pdf.inspect': [
		'security.email-headers',
		'security.macros',
		'security.apk',
		'security.scrub',
		'pdf.repair',
		'pdf.compare'
	],
	'pdf.reader': [
		'pdf.inspect',
		'pdf.repair',
		'pdf.to-text',
		'pdf.embedded-images',
		'pdf.layout',
		'pdf.ocr'
	],
	'pdf.repair': ['pdf.inspect', 'pdf.reader', 'pdf.unlock', 'pdf.pages', 'pdf.compress', 'pdf.ocr'],
	'pdf.form-maker': [
		'pdf.edit-sign',
		'office.word-to-pdf',
		'pdf.annotate',
		'pdf.letterhead',
		'pdf.protect',
		'pdf.inspect'
	],
	'pdf.print-colours': ['pdf.nup', 'pdf.booklet', 'pdf.layout', 'pdf.pages', 'pdf.compress'],
	'pdf.letterhead': [
		'pdf.stamp',
		'office.word-to-pdf',
		'pdf.merge',
		'pdf.edit-sign',
		'pdf.form-maker',
		'utility.invoice'
	],
	'pdf.bookmarks': ['pdf.pages', 'pdf.merge', 'pdf.reader', 'pdf.stamp', 'pdf.to-markdown'],
	'office.compare-word': [
		'pdf.compare',
		'dev.diff',
		'office.to-markdown',
		'office.word-to-pdf',
		'office.doc-to-docx'
	],
	'office.to-markdown': [
		'pdf.to-markdown',
		'text.markdown',
		'office.compare-word',
		'office.word-to-pdf',
		'pdf.from-images'
	],
	'pdf.layout': [
		'pdf.pages',
		'pdf.crop',
		'pdf.nup',
		'pdf.poster',
		'pdf.booklet',
		'pdf.reader',
		'pdf.stamp'
	],
	'pdf.embedded-images': ['pdf.to-images', 'pdf.reader', 'pdf.inspect', 'image.viewer'],
	'pdf.to-images': [
		'pdf.embedded-images',
		'pdf.reader',
		'pdf.crop',
		'pdf.to-text',
		'image.convert'
	],
	'pdf.to-text': ['pdf.reader', 'pdf.ocr', 'pdf.to-markdown', 'pdf.embedded-images', 'pdf.resume'],
	'pdf.nup': [
		'pdf.print-colours',
		'pdf.layout',
		'pdf.booklet',
		'pdf.poster',
		'pdf.pages',
		'pdf.stamp'
	],
	'pdf.poster': ['image.print-size', 'image.tile-splitter', 'pdf.nup', 'pdf.crop', 'pdf.layout'],
	'pdf.crop': ['pdf.layout', 'pdf.to-images', 'pdf.redact', 'pdf.pages', 'pdf.inspect'],
	'pdf.stamp': [
		'pdf.letterhead',
		'pdf.layout',
		'pdf.pages',
		'pdf.annotate',
		'pdf.reader',
		'pdf.edit-sign'
	],
	'pdf.annotate': ['pdf.inspect', 'pdf.edit-sign', 'pdf.redact', 'pdf.pages', 'pdf.compare'],
	'pdf.duplex': ['pdf.scan', 'pdf.pages', 'pdf.merge', 'pdf.inspect', 'pdf.ocr'],
	'pdf.pages': [
		'pdf.split',
		'pdf.bookmarks',
		'pdf.duplex',
		'pdf.merge',
		'pdf.inspect',
		'pdf.crop',
		'pdf.nup',
		'pdf.layout'
	],
	'pdf.edit-sign': [
		'pdf.form-maker',
		'pdf.annotate',
		'pdf.inspect',
		'pdf.redact',
		'pdf.pages',
		'pdf.stamp'
	],
	'utility.application': [
		'office.resume',
		'pdf.resume',
		'image.signature',
		'image.passport',
		'pdf.compress',
		'image.compress',
		'image.increase',
		'image.resize',
		'image.name-date'
	],
	'office.resume': [
		'pdf.resume',
		'utility.application',
		'image.passport',
		'pdf.compress',
		'pdf.edit-sign',
		'office.biodata'
	],
	'office.biodata': [
		'image.passport',
		'image.crop',
		'pdf.compress',
		'pdf.to-images',
		'pdf.protect',
		'office.resume'
	],
	'pdf.resume': [
		'office.resume',
		'pdf.ocr',
		'office.word-to-pdf',
		'utility.application',
		'pdf.compress',
		'pdf.to-text'
	],
	'image.passport': [
		'utility.application',
		'image.signature',
		'image.name-date',
		'image.resize',
		'office.resume',
		'office.biodata'
	],
	'image.signature': [
		'utility.application',
		'pdf.edit-sign',
		'image.increase',
		'image.passport',
		'image.resize',
		'pdf.compress'
	],
	'image.increase': [
		'utility.application',
		'image.compress',
		'image.signature',
		'image.passport',
		'image.resize',
		'image.upscale'
	],
	'image.compress': [
		'utility.application',
		'image.increase',
		'image.resize',
		'image.convert',
		'image.crop',
		'image.passport',
		'image.compare'
	],
	'image.resize': [
		'image.print-size',
		'image.tile-splitter',
		'image.crop',
		'image.compress',
		'image.passport',
		'image.photo-editor'
	],
	'image.print-size': [
		'image.resize',
		'pdf.poster',
		'image.crop',
		'image.passport',
		'image.contact-sheet',
		'pdf.from-images'
	],
	'image.tile-splitter': [
		'pdf.poster',
		'image.sprite-atlas',
		'image.crop',
		'image.resize',
		'image.collage'
	],
	'image.contact-sheet': ['image.print-size', 'image.collage', 'pdf.from-images', 'image.viewer'],
	'image.colour-key': [
		'image.remove-bg',
		'image.photo-editor',
		'image.palette',
		'image.sprite-atlas'
	],
	'image.remove-bg': ['image.colour-key', 'image.photo-editor', 'image.passport', 'image.resize'],
	'image.sprite-atlas': ['image.tile-splitter', 'image.colour-key', 'image.resize', 'image.to-gif'],
	'image.text-art': [
		'image.photo-editor',
		'dev.code-snapshot',
		'text.styled',
		'image.ocr',
		'text.handwriting'
	],
	'image.photo-editor': [
		'image.compare',
		'image.crop',
		'image.compress',
		'image.watermark',
		'image.colour-vision',
		'image.colour-key'
	],
	'image.compare': [
		'image.photo-editor',
		'image.resize',
		'image.compress',
		'image.collage',
		'image.viewer'
	],
	'image.gif-frames': [
		'text.unicode',
		'media.visualiser',
		'image.viewer',
		'image.to-gif',
		'media.frames',
		'image.compare'
	],
	'image.viewer': [
		'image.gif-frames',
		'image.compare',
		'image.photo-editor',
		'image.exif',
		'image.contact-sheet',
		'image.text-art'
	],
	'image.to-gif': [
		'image.gif-frames',
		'media.slideshow',
		'media.to-gif',
		'media.frames',
		'image.resize',
		'image.photo-editor',
		'image.collage'
	],
	'image.collage': [
		'image.to-gif',
		'media.slideshow',
		'image.compare',
		'image.photo-editor',
		'image.resize',
		'image.contact-sheet',
		'image.sprite-atlas',
		'image.text-art'
	],
	'media.frames': ['image.to-gif', 'media.to-gif', 'image.collage', 'image.compare'],
	'media.visualiser': [
		'media.info',
		'media.editor',
		'media.silence',
		'media.audio',
		'media.record',
		'text.unicode',
		'image.gif-frames'
	],
	'media.info': ['media.visualiser', 'media.extract-audio', 'media.convert', 'media.audio'],
	'media.silence': ['media.visualiser', 'media.editor', 'media.trim', 'media.denoise'],
	'media.editor': [
		'media.visualiser',
		'media.silence',
		'media.audio',
		'media.trim',
		'media.merge',
		'media.add-music'
	],
	'media.metronome': [
		'media.tuner',
		'media.tone',
		'media.record',
		'media.visualiser',
		'media.editor',
		'media.audio'
	],
	'media.tuner': ['media.metronome', 'media.tone', 'media.visualiser', 'media.record'],
	'media.tone': ['media.tuner', 'media.visualiser', 'media.metronome', 'media.editor'],
	'media.teleprompter': ['media.record', 'text.count', 'media.tts', 'media.subtitle-editor'],
	'media.add-music': [
		'media.slideshow',
		'media.editor',
		'media.audio',
		'media.extract-audio',
		'media.trim',
		'media.compress'
	],
	'media.slideshow': [
		'media.add-music',
		'image.to-gif',
		'image.collage',
		'media.merge',
		'media.compress',
		'image.photo-editor'
	],
	'media.split': ['media.trim', 'media.merge', 'media.compress', 'media.convert', 'media.reframe'],
	'media.subtitle-editor': [
		'media.subtitles',
		'media.transcribe',
		'media.teleprompter',
		'media.convert'
	],
	'media.subtitles': [
		'media.subtitle-editor',
		'media.transcribe',
		'media.compress',
		'media.trim',
		'media.convert'
	],
	'media.transcribe': ['media.subtitle-editor', 'media.subtitles', 'media.tts', 'ai.summarize'],
	'media.merge': [
		'media.split',
		'media.add-music',
		'media.trim',
		'media.compress',
		'media.convert'
	],
	'media.audio': [
		'media.record-voice',
		'media.visualiser',
		'media.editor',
		'media.silence',
		'media.info',
		'media.denoise',
		'media.metronome'
	],
	'media.record-voice': [
		'media.transcribe',
		'media.audio',
		'media.denoise',
		'media.trim',
		'media.device-test',
		'media.record'
	],
	'media.record': [
		'media.device-test',
		'media.record-voice',
		'media.teleprompter',
		'media.redact',
		'media.trim',
		'media.reframe',
		'media.speed',
		'media.compress'
	],
	'media.device-test': [
		'media.record',
		'media.record-voice',
		'media.visualiser',
		'media.denoise',
		'media.transcribe'
	],
	'media.trim': [
		'media.split',
		'media.reframe',
		'media.speed',
		'media.redact',
		'media.merge',
		'media.compress'
	],
	'media.redact': ['media.trim', 'media.reframe', 'media.frames', 'media.compress'],
	'media.reframe': ['media.redact', 'media.speed', 'media.trim', 'media.merge'],
	'media.speed': ['media.reframe', 'media.trim', 'media.merge', 'media.compress'],
	'image.colour-vision': ['image.palette', 'dev.color', 'image.photo-editor', 'image.compare'],
	'image.colour-picker': [
		'image.palette',
		'dev.color',
		'image.palette-builder',
		'image.colour-vision',
		'image.gradient'
	],
	'image.palette': [
		'image.colour-picker',
		'image.colour-vision',
		'dev.color',
		'image.gradient',
		'image.photo-editor',
		'image.palette-builder'
	],
	'image.palette-builder': [
		'dev.color',
		'image.palette',
		'image.gradient',
		'image.pattern',
		'image.colour-vision',
		'dev.component'
	],
	'dev.color': [
		'image.colour-picker',
		'image.palette-builder',
		'image.gradient',
		'image.colour-vision',
		'dev.component',
		'dev.fluid-scale'
	],
	'dev.component': [
		'dev.fluid-scale',
		'image.palette-builder',
		'dev.color',
		'image.pattern',
		'image.gradient'
	],
	'dev.fluid-scale': [
		'dev.component',
		'dev.font-specimen',
		'image.placeholder',
		'dev.color',
		'image.palette-builder'
	],
	'dev.font-specimen': ['dev.fluid-scale', 'dev.component', 'text.unicode', 'image.placeholder'],
	'image.to-svg': [
		'image.svg-optimiser',
		'image.svg-to-png',
		'image.favicon',
		'image.remove-bg',
		'image.palette',
		'image.signature'
	],
	'image.svg-optimiser': [
		'image.to-svg',
		'image.svg-to-png',
		'image.favicon',
		'image.palette-builder',
		'dev.component'
	],
	'image.svg-to-png': [
		'image.to-svg',
		'image.svg-optimiser',
		'image.favicon',
		'image.resize',
		'image.compress'
	],
	'image.favicon': [
		'image.svg-optimiser',
		'image.svg-to-png',
		'image.colour-key',
		'image.palette',
		'image.resize'
	],
	'image.gradient': [
		'image.pattern',
		'image.palette-builder',
		'image.placeholder',
		'image.social-card',
		'dev.component'
	],
	'image.pattern': [
		'image.gradient',
		'image.palette-builder',
		'image.placeholder',
		'dev.component'
	],
	'image.placeholder': [
		'image.social-card',
		'image.gradient',
		'image.pattern',
		'text.placeholder',
		'image.print-size'
	],
	'dev.code-snapshot': [
		'dev.format',
		'image.screenshot',
		'image.social-card',
		'text.thread',
		'dev.font-specimen'
	],
	'dev.format': ['dev.code-snapshot', 'dev.diff', 'dev.regex', 'dev.json-types', 'dev.browser'],
	'dev.diff': ['office.compare-word', 'dev.change', 'dev.gitignore', 'dev.semver', 'dev.format'],
	'dev.semver': ['dev.change', 'dev.diff', 'dev.gitignore', 'dev.json-types'],
	'dev.change': ['dev.diff', 'dev.semver', 'dev.gitignore', 'text.case'],
	'dev.gitignore': [
		'security.secrets',
		'dev.chmod',
		'dev.diff',
		'dev.change',
		'dev.semver',
		'text.clean'
	],
	'dev.url': ['dev.query', 'dev.codec', 'security.clean-link', 'dev.html'],
	'dev.query': ['dev.url', 'dev.curl', 'security.clean-link', 'dev.codec', 'dev.browser'],
	'dev.codec': ['dev.query', 'dev.base', 'dev.format', 'dev.uuid', 'text.unicode'],
	'dev.regex': ['dev.diff', 'text.clean', 'dev.format', 'dev.shortcut'],
	'dev.browser': ['dev.shortcut', 'utility.screen-test', 'dev.format', 'dev.query', 'dev.color'],
	'dev.shortcut': [
		'utility.keyboard-test',
		'dev.browser',
		'text.unicode',
		'dev.regex',
		'dev.format'
	],
	'text.thread': [
		'text.count',
		'text.clean',
		'image.social-card',
		'dev.code-snapshot',
		'text.caption'
	],
	'text.count': [
		'text.grammar',
		'text.thread',
		'text.clean',
		'text.case',
		'text.markdown',
		'text.unicode',
		'text.repetition',
		'text.typing'
	],
	'text.unicode': [
		'text.krutidev',
		'image.gif-frames',
		'media.visualiser',
		'text.count',
		'text.clean',
		'text.case',
		'text.styled'
	],
	'text.repetition': ['text.grammar', 'text.count', 'text.list', 'text.clean', 'text.markdown'],
	'text.styled': [
		'text.unicode',
		'text.case',
		'text.caption',
		'text.placeholder',
		'dev.font-specimen'
	],
	'text.caption': ['text.thread', 'text.styled', 'text.count', 'text.list'],
	'text.placeholder': ['text.count', 'text.styled', 'text.markdown', 'data.sample-data'],
	'text.list': [
		'text.clean',
		'security.link-check',
		'security.email-headers',
		'security.server-log',
		'security.hash-kind',
		'security.yara'
	],
	'text.clean': ['text.case', 'text.list', 'text.repetition', 'text.unicode'],
	'text.case': ['text.styled', 'text.clean', 'text.unicode', 'text.caption'],
	'text.markdown': [
		'office.to-markdown',
		'text.count',
		'text.repetition',
		'text.list',
		'text.placeholder',
		'text.handwriting'
	],
	'image.social-card': [
		'text.thread',
		'dev.code-snapshot',
		'image.photo-editor',
		'image.gradient',
		'data.ctf-results',
		'image.screenshot'
	],
	'image.crop': [
		'image.photo-editor',
		'image.resize',
		'image.compare',
		'image.compress',
		'image.areas',
		'image.tile-splitter'
	],
	'pdf.compress': [
		'utility.application',
		'pdf.resume',
		'pdf.merge',
		'pdf.pages',
		'pdf.ocr',
		'pdf.to-text'
	],
	'pdf.ocr': ['pdf.resume', 'pdf.to-text', 'pdf.compress', 'utility.application', 'pdf.to-word'],
	'office.doc-to-docx': [
		'office.word-to-pdf',
		'office.compress',
		'office.compare-word',
		'office.to-markdown',
		'text.krutidev'
	],
	'office.word-to-pdf': [
		'office.compare-word',
		'office.to-markdown',
		'pdf.resume',
		'utility.application',
		'pdf.compress',
		'pdf.merge',
		'pdf.edit-sign'
	],
	'security.secrets': [
		'security.headers',
		'security.practice-lab',
		'security.server-log',
		'security.yara',
		'dev.gitignore',
		'security.ssh-key'
	],
	'security.headers': [
		'security.make-certificate',
		'security.certificate',
		'security.secrets',
		'security.practice-lab',
		'security.server-log',
		'security.cvss'
	],
	'security.make-certificate': [
		'security.certificate',
		'security.ssh-key',
		'security.rsa',
		'security.headers',
		'security.password',
		'security.note'
	],
	'security.password-hash': [
		'security.password-check',
		'security.hash-kind',
		'security.password',
		'security.ssh-key',
		'dev.hash'
	],
	'dev.jwt': [
		'dev.base64',
		'security.practice-lab',
		'security.hash-kind',
		'security.headers',
		'security.har',
		'dev.timestamp'
	],
	'security.ssh-key': [
		'security.make-certificate',
		'security.password-hash',
		'security.rsa',
		'security.secrets',
		'dev.chmod',
		'security.server-log'
	],
	'security.practice-lab': [
		'security.cipher',
		'security.privacy-ctf',
		'security.headers',
		'security.link-check',
		'dev.jwt',
		'data.sql'
	],
	'security.cipher': [
		'security.practice-lab',
		'text.morse',
		'security.rsa',
		'security.hash-kind',
		'security.hex',
		'security.stego'
	],
	'dev.chmod': [
		'security.ssh-key',
		'security.server-log',
		'dev.cron',
		'dev.regex',
		'dev.curl',
		'dev.gitignore'
	],
	'security.fingerprint': [
		'security.headers',
		'security.email-headers',
		'dev.browser',
		'security.clean-link',
		'utility.screen-test',
		'security.har'
	],
	'security.cvss': [
		'security.nmap',
		'security.headers',
		'security.practice-lab',
		'security.certificate',
		'security.subnet',
		'security.har'
	],
	'security.subnet': [
		'security.pcap',
		'security.nmap',
		'dev.base',
		'dev.curl',
		'security.certificate'
	],
	'security.password': [
		'security.password-check',
		'security.password-hash',
		'security.totp',
		'security.note',
		'security.encrypt'
	],
	'security.password-check': [
		'security.password',
		'security.totp',
		'security.password-hash',
		'security.hash-kind',
		'security.link-check',
		'security.encrypt'
	],
	'security.link-check': [
		'security.email-headers',
		'security.apk',
		'security.password-check',
		'security.practice-lab',
		'security.clean-link',
		'utility.qr'
	],
	'security.rsa': [
		'security.cipher',
		'security.ssh-key',
		'security.make-certificate',
		'security.certificate',
		'calc.integers',
		'dev.jwt'
	],
	'text.morse': [
		'security.cipher',
		'security.stego',
		'dev.codec',
		'media.tone',
		'media.visualiser',
		'security.practice-lab'
	]
};

function guideLink(id: string, locale?: ToolLocale) {
	switch (id) {
		case 'pdf.compress':
			return {
				href: toolHref('utility.application', locale),
				label: 'Check a signed PDF without rewriting it'
			};
		case 'image.signature':
			return {
				href: toolHref('utility.application'),
				label: 'Check a signature scan without changing the ink'
			};
		case 'image.compress':
		case 'image.increase':
			return {
				href: toolHref('utility.application'),
				label: 'Check the exact bytes and pixels against your form'
			};
		case 'utility.application':
			return {
				href: link('/recipes/form-upload-photo'),
				label: 'For uploads only: crop a photo to a 35 × 45 mm ratio and target 100 KB'
			};
		case 'pdf.resume':
			return { href: toolHref('pdf.ocr'), label: 'Add searchable text to a scanned PDF' };
		case 'media.redact':
			return {
				href: toolHref('media.info'),
				label: 'Check the recording’s video and audio tracks before editing'
			};
		case 'security.privacy-ctf':
			return {
				href: toolHref('security.practice-lab'),
				label: 'Next, find and repair ten mistakes in a made-up online shop'
			};
		case 'media.visualiser':
			return {
				href: toolHref('security.privacy-ctf'),
				label: 'Try another puzzle: spot private details in a fictional screenshot'
			};
		default:
			return null;
	}
}

/**
 * Runs at build time: each tool page carries only its own tool's metadata and what it shows about others
 * (related tiles, recipes), serialized into its HTML — not the whole catalogue in its JavaScript.
 */
export const load: PageServerLoad = ({ params }) => {
	const { slug, lang } = params;
	const exact = exactSizes.get(slug);
	const tool = exact ? tools.find((t) => t.id === exact.tool) : pages.get(slug);
	if (!tool || (lang !== undefined && (!isToolLocale(lang) || !hasTranslation(slug))))
		error(404, uiLabel('Tool not found'));
	const next = registry.nextSteps(tool).filter((t) => t.id !== tool.id);
	const same = registry
		.byCategory(tool.category)
		.filter((t) => t.id !== tool.id && !next.includes(t));
	const category = CATEGORIES.find((c) => c.id === tool.category)!;
	const path = taskPath(slug, lang);
	return {
		tool,
		path,
		exact,
		toolPath: taskPath(toolSlug(tool)),
		sizes: lang ? [] : sizePages(tool.id, slug),
		versions: versions(slug),
		locale: lang,
		preview: previewFor(exact ? taskPath(toolSlug(tool)) : path),
		guide: guideLink(tool.id, lang),
		category: { title: category.title, path: categoryPath(category.id) },
		related: (
			related[tool.id]?.map((id) => registry.require(id)) ?? [...next, ...same].slice(0, 6)
		).map((related) => ({
			...toolCard(related),
			href: toolHref(related, lang)
		})),
		recipes: homeRecipes
			.filter((r) => r.steps.some((s) => s.tool === tool.id))
			.slice(0, 3)
			.map(recipeCard),
		download: sureDownload([tool]),
		heights: heights[slug],
		code: tool.kind === 'studio' ? studioCode(tool.ui) : [],
		office: tool.packs?.includes('office') ? officeSize() : undefined
	};
};
