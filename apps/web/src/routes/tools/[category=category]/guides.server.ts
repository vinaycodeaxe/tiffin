import { uiLabel, type Category } from '@tiffin/core';

interface Guide {
	title: string;
	/** Opens the page and describes it in search results. */
	summary: string;
	/** For search results only, and so in English, when the summary leaves out words that people search for. */
	description?: string;
	/** What people come to do, in their words, with the tool that does it, or that tool's page for one size. */
	jobs: { label: string; tool: string; page?: `/tools/${string}` }[];
	/** What's worth knowing before choosing a tool here. */
	notes: string[];
}

export const guides: Record<Category, Guide> = {
	pdf: {
		title: 'PDF tools',
		summary:
			'Merge, shrink, sign, convert and tidy up PDFs in your browser. Bank statements, certificates and contracts stay on your device while you work on them.',
		jobs: [
			{
				label: 'Get a PDF under 200 KB',
				tool: 'pdf.compress',
				page: '/tools/compress-pdf-to-200kb'
			},
			{ label: 'Rescue a PDF that won’t open', tool: 'pdf.repair' },
			{ label: 'Delete, rotate or reorder pages', tool: 'pdf.pages' },
			{ label: 'Make a form people can fill in', tool: 'pdf.form-maker' },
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
			'Turn Word, Excel and PowerPoint files into PDFs, compare two versions of a document, bring old formats up to date and switch between Microsoft Office and OpenDocument. You need neither program.',
		jobs: [
			{ label: 'Send a Word file that looks the same everywhere', tool: 'office.word-to-pdf' },
			{ label: 'Fit a wide spreadsheet on the page', tool: 'office.excel-to-pdf' },
			{ label: 'See what changed in a contract', tool: 'office.compare-word' },
			{ label: 'Open a CSV in Excel with the right columns', tool: 'office.csv-to-excel' },
			{ label: 'Prepare a document for an AI chat', tool: 'office.to-markdown' },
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
			{
				label: 'Get a photo under 100 KB',
				tool: 'image.compress',
				page: '/tools/compress-image-to-100kb'
			},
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
			'Make a clip small enough for WhatsApp, trim it, add music or subtitles, change its format or save just the sound. Large recordings open straight from your device, so there is no upload to wait for.',
		jobs: [
			{ label: 'Send a video on WhatsApp or by email', tool: 'media.compress' },
			{ label: 'Put a song under a video', tool: 'media.add-music' },
			{ label: 'Cut a video into parts for a status', tool: 'media.split' },
			{ label: 'Make a video from your photos', tool: 'media.slideshow' },
			{ label: 'Tune a guitar', tool: 'media.tuner' },
			{ label: 'Test your microphone and camera before a call', tool: 'media.device-test' }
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
			'Count words, check English grammar, keep private notes, test your typing speed and tidy up lists. Paste your text or open a file.',
		jobs: [
			{ label: 'Check the word count of an essay', tool: 'text.count' },
			{ label: 'Correct spelling and grammar in English', tool: 'text.grammar' },
			{ label: 'Keep notes that stay on this device', tool: 'text.notepad' },
			{ label: 'Practise for a typing exam', tool: 'text.typing' },
			{ label: 'Remove duplicate lines from a list', tool: 'text.clean' },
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
			'Merge or compare spreadsheets, clean up a CSV export, convert it to JSON or Excel, query it with SQL or draw a chart from it. Customer lists and sales figures stay on your device.',
		jobs: [
			{ label: 'Combine several Excel or CSV files', tool: 'data.merge-sheets' },
			{ label: 'See what changed between two spreadsheets', tool: 'data.compare-sheets' },
			{ label: 'Open contacts from a phone in Excel', tool: 'data.contacts' },
			{ label: 'Look inside a .db or .sqlite file', tool: 'data.sqlite' },
			{ label: 'Find out why a CSV won’t import', tool: 'data.csv-validator' },
			{ label: 'Make a chart from a table', tool: 'data.table-chart' }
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
			{ label: 'Turn a cURL command into code', tool: 'dev.curl' }
		],
		notes: [
			uiLabel(
				'Decoding a JWT doesn’t prove it is genuine. JWT decoder can also check the signature if you have the secret or the public key.'
			),
			uiLabel('MD5 and SHA-1 are fine for checksums but not for passwords or security.')
		]
	},
	security: {
		title: 'Security & privacy tools',
		summary:
			'Check suspicious links, apps and emails, make strong passwords, encrypt files, and remove hidden details before you share something. There’s practice for beginners, and tools for your own website and network. Your secrets stay on your device.',
		description:
			'Check phishing links, APK files and email headers. Open PCAP recordings and server logs, encrypt files and remove hidden metadata. Nothing is uploaded.',
		jobs: [
			{ label: 'Create a strong password', tool: 'security.password' },
			{ label: 'Check a suspicious link or message', tool: 'security.link-check' },
			{ label: 'Look into an app before you install it', tool: 'security.apk' },
			{ label: 'See who really sent an email', tool: 'security.email-headers' },
			{ label: 'Remove your name from a document’s properties', tool: 'security.scrub' },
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
			'Create and open archives, read saved emails, rename files in bulk, find duplicates and see what fills a folder. You get copies and reports; your original files are never changed.',
		jobs: [
			{ label: 'Put files into one ZIP', tool: 'archive.zip' },
			{ label: 'Open a RAR or 7z file', tool: 'archive.extract' },
			{ label: 'Read a saved email (.eml or .msg)', tool: 'archive.email' },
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
			'Make a QR code or an invoice, check files for an application form, study with flashcards or plan a meeting. Small jobs, done without an account.',
		jobs: [
			{ label: 'Share your Wi-Fi with a QR code', tool: 'utility.qr' },
			{ label: 'Check photos and PDFs for an exam form', tool: 'utility.application' },
			{ label: 'Learn words with flashcards', tool: 'utility.flashcards' },
			{ label: 'Make a certificate for everyone in a class', tool: 'utility.certificates' },
			{ label: 'Put an event in everyone’s calendar', tool: 'utility.calendar' },
			{ label: 'Find a time to meet across time zones', tool: 'utility.meeting' }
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
			{ label: 'Convert bigha to acres', tool: 'calc.land' },
			{ label: 'Work out how much paint to buy', tool: 'calc.paint-tiles' },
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
