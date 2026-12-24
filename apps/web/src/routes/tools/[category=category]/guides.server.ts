import { uiLabel, type Category } from '@tiffin/core';

interface Guide {
	title: string;
	/** Opens the page and describes it in search results. */
	summary: string;
	/** What people come to do, in their words, with the tool that does it. */
	jobs: { label: string; tool: string }[];
	/** What's worth knowing before choosing a tool here. */
	notes: string[];
}

export const guides: Record<Category, Guide> = {
	pdf: {
		title: 'PDF tools',
		summary:
			'Merge, shrink, sign, convert and tidy up PDFs in your browser. Bank statements, certificates and contracts stay on your device while you work on them.',
		jobs: [
			{ label: 'Get a PDF under 200 KB', tool: 'pdf.compress' },
			{ label: 'Split a PDF to fit an upload limit', tool: 'pdf.split' },
			{ label: 'Delete, rotate or reorder pages', tool: 'pdf.pages' },
			{ label: 'Turn a PDF into slides you can edit', tool: 'pdf.to-powerpoint' },
			{ label: 'Make a scan searchable', tool: 'pdf.ocr' },
			{ label: 'Save a WhatsApp chat as a PDF', tool: 'pdf.whatsapp' }
		],
		notes: [
			uiLabel(
				'Changing a PDF can break its digital signature. Keep the signed original and work on a copy.'
			),
			uiLabel(
				'A scanned PDF is a picture of text. Run OCR PDF on it before you convert it to Word, Excel or plain text.'
			),
			uiLabel(
				'Cropping a PDF or drawing over it only hides what is there. Redact PDF removes it for good.'
			)
		]
	},
	office: {
		title: 'Office file converters',
		summary:
			'Turn Word, Excel and PowerPoint files into PDFs, bring old formats up to date and switch between Microsoft Office and OpenDocument. You need neither program.',
		jobs: [
			{ label: 'Send a Word file that looks the same everywhere', tool: 'office.word-to-pdf' },
			{ label: 'Fit a wide spreadsheet on the page', tool: 'office.excel-to-pdf' },
			{ label: 'Share slides as a PDF', tool: 'office.powerpoint-to-pdf' },
			{ label: 'Open a CSV in Excel with the right columns', tool: 'office.csv-to-excel' },
			{ label: 'Update an old .doc file', tool: 'office.doc-to-docx' },
			{ label: 'Make a presentation small enough to email', tool: 'office.compress' }
		],
		notes: [
			uiLabel(
				'The engine needs about 2 GB of free memory, so use a computer or tablet. On a phone, Word to PDF and Excel to PDF use a simpler converter instead.'
			),
			uiLabel(
				'Fonts a document uses but Tiffin doesn’t have are replaced by look-alikes (Calibri by Carlito, Arial by Arimo, and so on).'
			)
		]
	},
	image: {
		title: 'Image tools',
		summary:
			'Resize, compress, convert and edit photos, prepare pictures for forms and shops, and make graphics for a website. Photos in iPhone’s HEIC format work too.',
		jobs: [
			{ label: 'Get a photo under 100 KB', tool: 'image.compress' },
			{ label: 'Open iPhone photos as JPG', tool: 'image.convert' },
			{ label: 'Add your name and the date to a photo', tool: 'image.name-date' },
			{ label: 'Turn a logo into an SVG', tool: 'image.to-svg' },
			{ label: 'Find the exact colour in a picture', tool: 'image.colour-picker' },
			{ label: 'Remove the location from photos', tool: 'image.exif' }
		],
		notes: [
			uiLabel(
				'Photos can record where they were taken. Remove photo metadata shows the location and removes it without recompressing the picture.'
			),
			uiLabel(
				'Small pixelated or blurred text can sometimes be guessed. Cover card numbers, addresses and names with a solid fill.'
			)
		]
	},
	media: {
		title: 'Video & audio tools',
		summary:
			'Make a clip small enough for WhatsApp, trim it, change its format or save just the sound. Large recordings open straight from your device, so there is no upload to wait for.',
		jobs: [
			{ label: 'Send a video on WhatsApp or by email', tool: 'media.compress' },
			{ label: 'Save a video’s sound as MP3', tool: 'media.extract-audio' },
			{ label: 'Test your microphone and camera before a call', tool: 'media.device-test' },
			{ label: 'Record your screen', tool: 'media.record' },
			{ label: 'Hide part of a screen recording', tool: 'media.redact' },
			{ label: 'Take hum and hiss out of a recording', tool: 'media.denoise' }
		],
		notes: [
			uiLabel(
				'Video tools use the encoder built into your browser. Recent versions of Chrome, Edge and Safari work best.'
			),
			uiLabel(
				'Re-encoding a video takes about as long as playing it on a fast computer. Trim long clips first.'
			)
		]
	},
	ai: {
		title: 'On-device AI tools',
		summary:
			'Cut out backgrounds, enlarge photos, turn speech into text and listen to documents. The AI models run on your own device, so your pictures, voice and words go to no AI service.',
		jobs: [
			{ label: 'Put a product on a white background', tool: 'image.remove-bg' },
			{ label: 'Turn a recording into text or subtitles', tool: 'media.transcribe' },
			{ label: 'Enlarge a small photo', tool: 'image.upscale' },
			{ label: 'Blur faces before you share a photo', tool: 'image.blur-faces' },
			{ label: 'Listen to a document', tool: 'media.tts' },
			{ label: 'Translate a document or subtitles', tool: 'ai.translate' }
		],
		notes: [
			uiLabel(
				'A tool downloads its model the first time you use it, then works offline. The two marked “Chrome only” use models that Google Chrome downloads and manages itself.'
			),
			uiLabel('The other tools run on phones too, but a computer is several times faster.'),
			uiLabel(
				'AI makes mistakes. Check cut-out edges, blurred faces and transcripts before you share them.'
			)
		]
	},
	text: {
		title: 'Text tools',
		summary:
			'Count words, test your typing speed, turn notes into handwriting, change case and tidy up lists. Paste your text or open a file.',
		jobs: [
			{ label: 'Check the word count of an essay', tool: 'text.count' },
			{ label: 'Practise for a typing exam', tool: 'text.typing' },
			{ label: 'Turn typed notes into handwriting', tool: 'text.handwriting' },
			{ label: 'Remove duplicate lines from a list', tool: 'text.clean' },
			{ label: 'Find words you repeat too often', tool: 'text.repetition' },
			{ label: 'Pull email addresses out of notes', tool: 'text.list' }
		],
		notes: [
			uiLabel(
				'Words and characters are counted by Unicode rules, so Hindi, Tamil, Arabic, Chinese and emoji come out right.'
			),
			uiLabel(
				'Social networks count links and emoji in their own ways. Treat their post limits as estimates.'
			)
		]
	},
	data: {
		title: 'CSV, JSON & SQL tools',
		summary:
			'Clean up a CSV export, convert it to JSON or Excel, query it with SQL or draw a chart from it. Customer lists and sales figures stay on your device.',
		jobs: [
			{ label: 'Turn a CSV into JSON', tool: 'data.csv-json' },
			{ label: 'Remove duplicate and empty rows', tool: 'data.csv-clean' },
			{ label: 'Find out why a CSV won’t import', tool: 'data.csv-validator' },
			{ label: 'Query a file with SQL', tool: 'data.sql' },
			{ label: 'Make a chart from a table', tool: 'data.table-chart' },
			{ label: 'Create sample records for testing', tool: 'data.sample-data' }
		],
		notes: [
			uiLabel(
				'A CSV file can only hold a flat table. Nested JSON is flattened when you convert it to CSV or Excel.'
			),
			uiLabel(
				'Sharing a table with someone? Structured data masker drops private columns or replaces their values first.'
			)
		]
	},
	dev: {
		title: 'Developer tools',
		summary:
			'Format code, test a regex, compare files, decode tokens and generate IDs. Production data and secrets stay in your browser.',
		jobs: [
			{ label: 'Make minified code readable', tool: 'dev.format' },
			{ label: 'See what changed between two files', tool: 'dev.diff' },
			{ label: 'Read what is inside a JWT', tool: 'dev.jwt' },
			{ label: 'Understand a cron schedule', tool: 'dev.cron' },
			{ label: 'Turn JSON into TypeScript types', tool: 'dev.json-types' },
			{ label: 'Check the contrast of two colours', tool: 'dev.color' }
		],
		notes: [
			uiLabel(
				'Decoding a JWT doesn’t prove it is genuine. JWT decoder can also verify HS256 signatures if you have the secret.'
			),
			uiLabel('MD5 and SHA-1 are fine for checksums but not for passwords or security.')
		]
	},
	security: {
		title: 'Security & privacy tools',
		summary:
			'Make strong passwords, encrypt files, remove hidden details before you share something and check that a download is intact. Your secrets stay on your device.',
		jobs: [
			{ label: 'Create a strong password', tool: 'security.password' },
			{ label: 'Remove your name from a document’s properties', tool: 'security.scrub' },
			{ label: 'Lock a file with a passphrase', tool: 'security.encrypt' },
			{ label: 'Check that a download is intact', tool: 'security.checksum' },
			{ label: 'Remove tracking from a link', tool: 'security.clean-link' },
			{ label: 'Take personal details out of a text', tool: 'security.text-redactor' }
		],
		notes: [
			uiLabel(
				'Nobody can recover a forgotten passphrase. Save it in a password manager before you encrypt a file.'
			),
			uiLabel(
				'Automatic checks can miss names and numbers. Read the result yourself before you share it.'
			)
		]
	},
	archive: {
		title: 'ZIP & file tools',
		summary:
			'Create and open archives, rename files in bulk, find duplicates and see what fills a folder. You get copies and reports; your original files are never changed.',
		jobs: [
			{ label: 'Put files into one ZIP', tool: 'archive.zip' },
			{ label: 'Open a RAR or 7z file', tool: 'archive.extract' },
			{ label: 'Put a password on a ZIP', tool: 'archive.zip-encrypt' },
			{ label: 'Rename many files at once', tool: 'archive.rename' },
			{ label: 'Find duplicate files', tool: 'archive.duplicates' },
			{ label: 'See which folder takes up the space', tool: 'archive.storage' }
		],
		notes: [
			uiLabel(
				'Windows File Explorer and macOS Finder can’t open AES-encrypted ZIPs. Whoever gets yours needs an app such as 7-Zip, WinRAR or Keka.'
			),
			uiLabel(
				'Duplicates are matched byte for byte. The same photo saved at another size counts as a different file.'
			)
		]
	},
	utility: {
		title: 'Everyday tools',
		summary:
			'Make a QR code or an invoice, check files for an application form, print barcodes or time a study session. Small jobs, done without an account.',
		jobs: [
			{ label: 'Share your Wi-Fi with a QR code', tool: 'utility.qr' },
			{ label: 'Make a GST invoice', tool: 'utility.invoice' },
			{ label: 'Check photos and PDFs for an exam form', tool: 'utility.application' },
			{ label: 'Make rent receipts for the whole year', tool: 'utility.rent-receipt' },
			{ label: 'Pick a winner at random', tool: 'utility.wheel' },
			{ label: 'Time study sessions and breaks', tool: 'utility.timer' }
		],
		notes: [
			uiLabel(
				'The QR codes hold your link or text itself. They don’t expire, and no service in between can count or redirect the scans.'
			),
			uiLabel(
				'Barcode numbers for shops (EAN-13 and UPC-A) must come from GS1. Barcode generator draws them but can’t register them.'
			)
		]
	},
	calculator: {
		title: 'Calculators',
		summary:
			'Work out a percentage, a CGPA, a loan payment, GST or an exact age. Your marks, income, loan and savings figures stay on your device.',
		jobs: [
			{ label: 'Turn a CGPA into a percentage', tool: 'calc.cgpa' },
			{ label: 'See how many classes you can miss', tool: 'calc.attendance' },
			{ label: 'Check the age limit for an exam', tool: 'calc.age' },
			{ label: 'See what a loan really costs', tool: 'calc.emi' },
			{ label: 'Work out what a fixed deposit pays', tool: 'calc.deposits' },
			{ label: 'Write an amount in words', tool: 'calc.number-words' }
		],
		notes: [
			uiLabel(
				'Loan, investment and savings results are estimates. Banks round differently, and real returns change from year to year.'
			),
			uiLabel(
				'GST calculator offers the slabs in force since 22 September 2025, and the older rates for past invoices.'
			)
		]
	}
};
