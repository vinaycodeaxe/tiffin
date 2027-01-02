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
		'office.resume',
		'office.biodata'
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

/** A part of a large category's list. */
export interface ToolGroup {
	/** Its address on the page, as in /tools/security#network. Others link to it, so it stays. */
	id: string;
	title: string;
	/** The ones most people need first. */
	tools: string[];
}

/**
 * A long list is easier to read in groups of about 4 to 9 tools, each named for what people want to do. Add a new tool's ID
 * to the group where they'd look for it. Until then it comes last, under “More”.
 */
export const toolGroups: Partial<Record<Category, ToolGroup[]>> = {
	pdf: [
		{
			id: 'pages',
			title: 'Merge, split and compress',
			tools: ['pdf.compress', 'pdf.merge', 'pdf.split', 'pdf.pages', 'pdf.crop']
		},
		{
			id: 'convert',
			title: 'Convert a PDF',
			tools: [
				'pdf.to-word',
				'pdf.to-excel',
				'pdf.to-powerpoint',
				'pdf.to-images',
				'pdf.to-text',
				'pdf.to-markdown',
				'pdf.ocr',
				'pdf.embedded-images'
			]
		},
		{
			id: 'make',
			title: 'Make a PDF',
			tools: ['pdf.from-images', 'pdf.scan', 'pdf.whatsapp', 'pdf.duplex']
		},
		{
			id: 'edit',
			title: 'Fill, sign and edit',
			tools: [
				'pdf.edit-sign',
				'pdf.annotate',
				'pdf.stamp',
				'pdf.letterhead',
				'pdf.form-maker',
				'pdf.bookmarks'
			]
		},
		{
			id: 'read',
			title: 'Read, compare and check',
			tools: ['pdf.reader', 'pdf.compare', 'pdf.inspect', 'pdf.resume']
		},
		{
			id: 'protect',
			title: 'Protect and repair',
			tools: ['pdf.protect', 'pdf.unlock', 'pdf.redact', 'pdf.repair']
		},
		{
			id: 'print',
			title: 'Prepare for printing',
			tools: ['pdf.nup', 'pdf.booklet', 'pdf.poster', 'pdf.layout', 'pdf.print-colours']
		}
	],
	image: [
		{
			id: 'convert',
			title: 'Resize, compress and convert',
			tools: [
				'image.compress',
				'image.resize',
				'image.crop',
				'image.convert',
				'image.to-svg',
				'image.svg-to-png'
			]
		},
		{
			id: 'forms',
			title: 'Photos for forms and printing',
			tools: [
				'image.passport',
				'image.signature',
				'image.increase',
				'image.name-date',
				'image.print-size',
				'image.contact-sheet'
			]
		},
		{
			id: 'edit',
			title: 'Edit and combine photos',
			tools: [
				'image.photo-editor',
				'image.collage',
				'image.watermark',
				'image.colour-key',
				'image.screenshot',
				'image.social-card'
			]
		},
		{
			id: 'details',
			title: 'View, compare and hide details',
			tools: ['image.areas', 'image.exif', 'image.ocr', 'image.compare', 'image.viewer']
		},
		{
			id: 'colours',
			title: 'Colours and backgrounds',
			tools: [
				'image.colour-picker',
				'image.palette',
				'image.palette-builder',
				'image.colour-vision',
				'image.gradient',
				'image.pattern'
			]
		},
		{
			id: 'web',
			title: 'GIFs, icons and web graphics',
			tools: [
				'image.to-gif',
				'image.gif-frames',
				'image.favicon',
				'image.svg-optimiser',
				'image.sprite-atlas',
				'image.tile-splitter',
				'image.placeholder',
				'image.text-art'
			]
		}
	],
	media: [
		{
			id: 'convert',
			title: 'Compress, convert and cut',
			tools: [
				'media.compress',
				'media.convert',
				'media.trim',
				'media.split',
				'media.merge',
				'media.extract-audio',
				'media.to-gif',
				'media.frames'
			]
		},
		{
			id: 'edit',
			title: 'Edit a video',
			tools: [
				'media.subtitles',
				'media.subtitle-editor',
				'media.add-music',
				'media.slideshow',
				'media.reframe',
				'media.speed',
				'media.redact'
			]
		},
		{
			id: 'record',
			title: 'Record and present',
			tools: ['media.record', 'media.record-voice', 'media.teleprompter', 'media.device-test']
		},
		{
			id: 'sound',
			title: 'Edit sound',
			tools: ['media.audio', 'media.editor', 'media.denoise', 'media.silence']
		},
		{
			id: 'music',
			title: 'Music and sound checks',
			tools: ['media.tuner', 'media.metronome', 'media.tone', 'media.visualiser', 'media.info']
		}
	],
	dev: [
		{
			id: 'encode',
			title: 'Encode, decode and hash',
			tools: ['dev.base64', 'dev.url', 'dev.html', 'dev.jwt', 'dev.hash', 'dev.uuid', 'dev.codec']
		},
		{
			id: 'code',
			title: 'Write, format and test code',
			tools: [
				'dev.format',
				'dev.diff',
				'dev.regex',
				'dev.json-types',
				'dev.curl',
				'dev.query',
				'dev.gitignore',
				'dev.change',
				'dev.code-snapshot'
			]
		},
		{
			id: 'design',
			title: 'Design for the web',
			tools: [
				'dev.color',
				'dev.component',
				'dev.fluid-scale',
				'dev.font-specimen',
				'dev.browser',
				'dev.shortcut'
			]
		},
		{
			id: 'numbers',
			title: 'Numbers, dates and versions',
			tools: ['dev.timestamp', 'dev.cron', 'dev.base', 'dev.semver', 'dev.chmod']
		}
	],
	security: [
		{
			id: 'protect',
			title: 'Protect files and passwords',
			tools: [
				'security.password',
				'security.password-check',
				'security.encrypt',
				'security.decrypt',
				'security.note',
				'security.totp',
				'security.backup'
			]
		},
		{
			id: 'share',
			title: 'Before you share something',
			tools: [
				'security.scrub',
				'security.text-redactor',
				'security.mask',
				'security.spreadsheet',
				'security.har',
				'security.clean-link',
				'security.fingerprint'
			]
		},
		{
			id: 'suspicious',
			title: 'Check something suspicious',
			tools: [
				'security.link-check',
				'security.email-headers',
				'security.apk',
				'security.macros',
				'security.checksum'
			]
		},
		{
			id: 'inside',
			title: 'Look inside files',
			tools: ['security.file-type', 'security.hex', 'security.stego', 'security.yara']
		},
		{
			id: 'network',
			title: 'Your network and servers',
			tools: [
				'security.server-log',
				'security.pcap',
				'security.evtx',
				'security.nmap',
				'security.subnet',
				'security.ssh-key'
			]
		},
		{
			id: 'website',
			title: 'Your website and code',
			tools: [
				'security.headers',
				'security.secrets',
				'security.certificate',
				'security.make-certificate',
				'security.password-hash',
				'security.hash-kind',
				'security.cvss'
			]
		},
		{
			id: 'practice',
			title: 'Puzzles and practice',
			tools: ['security.practice-lab', 'security.cipher', 'security.rsa', 'security.privacy-ctf']
		}
	],
	calculator: [
		{
			id: 'money',
			title: 'Loans, savings and investing',
			tools: [
				'calc.emi',
				'calc.sip',
				'calc.deposits',
				'calc.savings',
				'calc.returns',
				'calc.purchasing-power'
			]
		},
		{
			id: 'work',
			title: 'Pay, tax and business',
			tools: [
				'calc.gst',
				'calc.pay',
				'calc.gratuity',
				'calc.freelance',
				'calc.pricing',
				'calc.break-even',
				'calc.revenue',
				'calc.campaign'
			]
		},
		{
			id: 'home',
			title: 'Home, shopping and travel',
			tools: [
				'calc.shopping',
				'calc.bill-splitter',
				'calc.electricity',
				'calc.fuel',
				'calc.paint-tiles'
			]
		},
		{
			id: 'maths',
			title: 'Maths and school',
			tools: [
				'calc.percentage',
				'calc.cgpa',
				'calc.attendance',
				'calc.scientific',
				'calc.fractions',
				'calc.quadratic',
				'calc.integers',
				'calc.statistics'
			]
		},
		{
			id: 'units',
			title: 'Dates, units and numbers',
			tools: [
				'calc.age',
				'calc.duration',
				'calc.units',
				'calc.land',
				'calc.pace',
				'calc.number-words'
			]
		}
	]
};
