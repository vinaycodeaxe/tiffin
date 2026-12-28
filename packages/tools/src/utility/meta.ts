import type { ToolMeta } from '@tiffin/core';
import { defineTool } from '../lib/util';

export const application = defineTool({
	id: 'utility.application',
	version: 1,
	title: 'Application file checker',
	summary: 'Check a photo, handwritten signature or PDF against your form. Preview fixes before saving a copy.',
	category: 'utility',
	keywords: ['application kit', 'exam form', 'upload requirements', 'passport photo', 'signature', 'file size', 'certificate', 'jpeg dimensions', 'aspect ratio', 'SSC', 'CHSL 2026 live photo', 'GATE', '2027', 'PDF'],
	icon: 'clipboard-check',
	kind: 'studio',
	accepts: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
	produces: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
	batch: 'none',
	maxFiles: 3,
	env: 'main',
	ui: 'application',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Application file checker — photo, signature and PDF',
		answer: 'Check a photo, signature or PDF against your application form without uploading it. Compare exact bytes, image dimensions, aspect ratio and PDF page count.',
		steps: [
			'Start with the current notice. If it requires live capture, as in the SSC CHSL 2026 example, take the photo inside the official form instead of preparing an upload.',
			'Choose one file per role or select “Try example mismatch”. A 140 × 60 px signature can fit 10–20 KB but miss the GATE 2027 example’s 250 × 80 px minimum.',
			'Try the sample PDF with a one-page, 200 KB limit. Compression can reduce the file size, not the page count. Keep digitally signed originals.',
			'Check the size and dimensions separately. Preview any fix, then apply it to recheck the copy before downloading.'
		],
		limits: ['Near a size boundary, check whether the form counts 1 KB as 1,000 or 1,024 bytes. A different result under the two conventions means “Review manually”.', 'These checks cannot confirm identity, eligibility, visual quality or acceptance. Save or share a blank checklist, never your files.']
	}
});

export const qr = defineTool({
	id: 'utility.qr',
	version: 1,
	title: 'QR codes',
	summary: 'Make QR codes for links, Wi-Fi and contacts — or scan one from an image.',
	category: 'utility',
	keywords: ['qr code generator', 'qr scanner', 'wifi qr', 'vcard', 'barcode', 'scan qr', 'upi qr code generator', 'upi payment qr', 'payment qr code', 'upi id to qr', 'bhim upi'],
	icon: 'qr-code',
	kind: 'studio',
	accepts: ['image/*'],
	produces: ['image/png', 'image/svg+xml'],
	batch: 'none',
	env: 'main',
	ui: 'qr',
	offlineReady: true,
	params: [],
	seo: {
		title: 'QR code generator — UPI QR code, Wi-Fi and links',
		lead: 'Make a code for a link, Wi-Fi, a contact, an email or a UPI payment. Or scan one from a picture.',
		answer: 'Create permanent QR codes (no tracking redirects) for links, Wi-Fi and contacts, export PNG or SVG, and decode QR codes from images.',
		steps: ['Pick a type and fill in the details.', 'Adjust colours and size.', 'Download PNG or SVG — or switch to Scan and drop an image.'],
		faq: [
			{ q: 'Do these QR codes expire?', a: 'Never. The data is encoded directly in the code — there is no redirect service.' },
			{ q: 'How do I make a UPI QR code?', a: 'Choose UPI payment, then enter the UPI ID and the payee name. Add an amount, or leave it empty so the person paying types it. Any UPI app can scan the code. Scan it yourself first and check the payee name your payment app shows.' }
		]
	}
});

export const calendar = defineTool({
	id: 'utility.calendar',
	version: 1,
	title: 'Calendar file maker',
	summary: 'Make .ics events with time zones, repeats and reminders, or check a calendar file.',
	category: 'utility',
	keywords: ['ics', 'ics file', 'create ics', 'ical', 'icalendar', 'csv to ics', 'excel to calendar', 'calendar invite', 'add to calendar', 'ics validator', 'ics viewer', 'open ics file', 'recurring event', 'time zone', 'reminder'],
	icon: 'calendar-plus',
	kind: 'studio',
	accepts: ['text/calendar', 'text/csv', 'text/tab-separated-values', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
	produces: ['text/calendar'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'calendar',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'ICS file maker: calendar events from a form or CSV',
		answer: 'Make an .ics file that Google Calendar, Outlook and Apple Calendar can open, one event at a time or from a CSV or Excel table. A 9:00 meeting stays at 9:00 where it happens, even after the clocks change.',
		steps: [
			'Fill in an event, or choose a table with a row for each one.',
			'Set the time zone, and repeats and reminders if you need them. The next dates show in your own time too.',
			'Save the .ics file and open it in your calendar. To look inside a file you were sent, use Check a file.'
		],
		limits: [
			'Up to 2,000 events in a file you make. Checks files up to 20 MB.',
			'Makes events for your own calendar. It doesn’t send invitations or collect replies.',
			'Some calendar apps ignore the reminders in a file and use their own.'
		],
		faq: [
			{ q: 'What happens when the clocks change?', a: 'The event keeps its local time. The file includes the time zone’s rules, so calendar apps that don’t know the zone by name get it right too.' },
			{ q: 'Can I correct an event and open the file again?', a: 'Yes. Change the event while it’s still in the list here and save again. It keeps its ID, so most calendar apps update it instead of adding a second one.' }
		]
	}
});

export const barcode = defineTool({
	id: 'utility.barcode',
	version: 1,
	title: 'Barcode generator',
	summary: 'EAN-13, UPC-A, Code 128, Code 39, ITF, Data Matrix and PDF417 — one or hundreds at once.',
	category: 'utility',
	keywords: ['barcode maker', 'ean13', 'upc', 'code128', 'code39', 'itf-14', 'data matrix', 'pdf417', 'sku labels', 'bulk barcodes', 'product barcode'],
	icon: 'barcode',
	kind: 'transform',
	accepts: ['text/plain', 'text/csv', 'text/tab-separated-values'],
	produces: ['image/png', 'image/svg+xml'],
	batch: 'map',
	env: 'worker',
	ui: 'barcode',
	textInput: { name: 'codes.txt', placeholder: 'One value per line, e.g.\n590123412345\n890123456789' },
	offlineReady: true,
	params: [
		{
			id: 'format',
			label: 'Type',
			type: 'select',
			default: 'Code128',
			options: [
				{ value: 'Code128', label: 'Code 128 — letters & numbers' },
				{ value: 'EAN13', label: 'EAN-13 — retail products' },
				{ value: 'UPCA', label: 'UPC-A — US retail' },
				{ value: 'Code39', label: 'Code 39 — industrial' },
				{ value: 'ITF', label: 'ITF — cartons (ITF-14)' },
				{ value: 'DataMatrix', label: 'Data Matrix — small 2-D' },
				{ value: 'PDF417', label: 'PDF417 — IDs & tickets' },
				{ value: 'QRCode', label: 'QR code' }
			]
		},
		{
			id: 'source',
			label: 'Make',
			type: 'select',
			default: 'lines',
			options: [
				{ value: 'lines', label: 'One code per line' },
				{ value: 'all', label: 'One code from all the text' }
			]
		},
		{
			id: 'output',
			label: 'Save as',
			type: 'select',
			default: 'png',
			options: [
				{ value: 'png', label: 'PNG' },
				{ value: 'svg', label: 'SVG (for print)' },
				{ value: 'both', label: 'PNG + SVG' }
			]
		},
		{
			id: 'size',
			label: 'Size',
			type: 'select',
			default: 'medium',
			options: [
				{ value: 'small', label: 'Small' },
				{ value: 'medium', label: 'Medium' },
				{ value: 'large', label: 'Large' }
			]
		},
		{ id: 'text', label: 'Print the value under the bars', type: 'boolean', default: true },
		{ id: 'quietZone', label: 'Blank margin (quiet zone)', type: 'boolean', default: true, advanced: true, help: 'Scanners need it — only turn it off if your label adds its own margin.' },
		{ id: 'header', label: 'Skip the first row of a CSV', type: 'boolean', default: false, advanced: true, help: 'For CSV and TSV files the first column is used.' }
	],
	seo: {
		title: 'Barcode generator — EAN-13, UPC-A and Code 128, in bulk',
		answer: 'Make scannable EAN-13, UPC-A, Code 128, Code 39, ITF, Data Matrix and PDF417 barcodes — type one value per line or drop a CSV of SKUs to make hundreds at once, as PNG or print-ready SVG. Check digits are added and verified for you.',
		steps: ['Type values (one per line) or drop a .txt or .csv file.', 'Pick the barcode type and size; the preview shows any value that won’t work.', 'Press “{tool}” and download the images (many come as one ZIP).'],
		limits: ['EAN-13 and UPC-A numbers must come from GS1 to be valid in shops; this tool draws the code but can’t register numbers.'],
		faq: [{ q: 'What if I type 12 digits for EAN-13?', a: 'The 13th (check) digit is calculated and added. If you type all 13, it’s verified and you’re told if it’s wrong.' }]
	}
});

const local = {
	version: 1,
	category: 'utility',
	kind: 'studio',
	temporary: true,
	accepts: [],
	maxFiles: 0,
	batch: 'none',
	env: 'main',
	offlineReady: true,
	params: []
} satisfies Partial<ToolMeta>;

export const meeting = defineTool({
	...local,
	id: 'utility.meeting',
	title: 'Meeting time planner',
	summary: 'Find working hours that overlap in several time zones on the day you meet.',
	keywords: ['meeting planner', 'time zone meeting', 'world clock meeting', 'overlapping hours', 'schedule across time zones', 'best time to meet', 'IST to EST', 'working hours', 'daylight saving', 'international call'],
	icon: 'globe-clock',
	ui: 'meeting',
	produces: [],
	seo: {
		title: 'Meeting time planner — find a time across time zones',
		answer: 'Compare working hours in up to eight places on one date. See when everyone is at work, what time that is for each person, and copy the result. Clock changes on that date are included.',
		steps: ['Choose the date and how long the meeting is.', 'Add each city and its working hours. The first place sets the calendar date.', 'Pick a time from the list or the table, then copy it with every local time and date.'],
		limits: ['Weekends and public holidays aren’t checked.', 'Clock changes come from your browser’s own time-zone data. Governments sometimes change the rules, so keep the browser up to date.'],
		faq: [{ q: 'Does it handle daylight saving time?', a: 'Yes. Each time uses the offset in force on that date, and a note appears when clocks change that day. London and New York change on different dates, so their gap is four hours for a few weeks each year.' }]
	}
});

export const keyboardTest = defineTool({
	...local,
	id: 'utility.keyboard-test',
	title: 'Keyboard tester',
	summary: 'Press every key to find ones that stick or don’t respond, alone or several together.',
	keywords: ['keyboard', 'keyboard test', 'key test', 'check keyboard', 'keyboard checker', 'stuck key', 'keys not working', 'ghosting test', 'n-key rollover', 'laptop keyboard test', 'mechanical keyboard'],
	icon: 'keyboard',
	ui: 'keyboard-test',
	produces: [],
	seo: {
		title: 'Keyboard tester — check every key',
		answer: 'See each key light up on a full keyboard as you press it. Find keys that don’t respond or stay stuck, and see how many you can hold at once. Nothing you press is saved.',
		steps: ['Choose your keyboard’s size and Enter key, then Start.', 'Press every key. Hold several together to see how many register.', 'Read the list of keys not pressed yet, and stop with the button or by pressing Esc twice.'],
		limits: ['It needs a physical keyboard. On-screen keyboards usually don’t say which key was pressed.', 'The computer keeps some keys, such as Fn, and some shortcuts for itself. A key that doesn’t light up isn’t always broken.'],
		faq: [{ q: 'Why don’t three letters register together?', a: 'Many keyboards share wiring between keys, so some groups of three or more can’t be told apart. That’s called ghosting and is part of the design. Ctrl, Shift and Alt normally work with any key.' }]
	}
});

export const screenTest = defineTool({
	...local,
	id: 'utility.screen-test',
	title: 'Screen test',
	summary: 'Fill the screen with plain colours to find dead pixels, uneven light and touch faults.',
	keywords: ['dead pixel test', 'dead pixel', 'stuck pixel', 'monitor test', 'display test', 'backlight bleed', 'screen uniformity', 'touchscreen test', 'white screen', 'black screen', 'screen burn', 'phone screen test'],
	icon: 'monitor-check',
	ui: 'screen-test',
	produces: [],
	seo: {
		title: 'Dead pixel test — check a screen or touchscreen',
		answer: 'Fill any screen with solid colours, greys and gradients to look for dead or stuck pixels, uneven light and banding. A touch check shows parts of the screen that don’t respond.',
		steps: ['Clean the screen and choose a colour. It fills the whole screen.', 'Look closely, then move to the next pattern with the buttons or arrow keys.', 'On a touchscreen, drag over every square in the touch check. Exit at any time.'],
		limits: ['It helps you look. It can’t measure brightness or colour, or repair a pixel.', 'Nothing flashes. Colours change only when you ask, at most twice a second.', 'An iPhone keeps the browser’s bars on screen unless you open Tiffin from the Home Screen.'],
		faq: [{ q: 'What’s the difference between a dead and a stuck pixel?', a: 'A dead pixel stays dark on every colour. A stuck pixel keeps showing one colour, such as red or green, and sometimes recovers.' }]
	}
});

export const emailSignature = defineTool({
	...local,
	id: 'utility.email-signature',
	title: 'Email signature maker',
	summary: 'Turn your details into a signature to paste into Gmail, Outlook or Apple Mail.',
	keywords: ['email signature', 'email signature generator', 'gmail signature', 'outlook signature', 'html signature', 'apple mail signature', 'business email', 'email footer'],
	icon: 'mail',
	ui: 'email-signature',
	produces: ['text/html', 'text/plain'],
	seo: {
		title: 'Email signature maker — Gmail, Outlook and Apple Mail',
		answer: 'Enter your name, job and contact details to make a simple signature. Copy it as formatted text for your email settings, or as HTML. Its layout uses only what common email apps keep.',
		steps: ['Enter your details, or start from the example.', 'Choose Copy signature and paste it into your email app’s signature settings.', 'Send yourself a test and open it on a phone and a computer.'],
		limits: ['A logo needs a public https address. Email apps load it from the web, and Tiffin doesn’t host pictures. This page never loads it either.', 'Email apps and dark mode can still change colours, fonts and spacing.', 'Your details aren’t saved. Keep a copy of the signature if you’ll need it again.'],
		faq: [{ q: 'Can I use a picture from my computer?', a: 'Not directly. People who get your email can’t reach a file on your computer. Put the picture on your website or another public address first, then paste that address here.' }]
	}
});

export const expenseReport = defineTool({
	id: 'utility.expense-report',
	version: 1,
	title: 'Expense report',
	summary: 'Group expenses by day and category, keep currencies separate and export a CSV or PDF.',
	category: 'utility',
	keywords: ['expense tracker', 'expense sheet', 'travel expenses', 'spending', 'reimbursement', 'expenses by category'],
	icon: 'receipt',
	kind: 'studio',
	accepts: [],
	produces: ['text/csv', 'application/pdf'],
	batch: 'none',
	maxFiles: 0,
	env: 'main',
	ui: 'expense-report',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Expense report maker — totals by category, PDF or CSV',
		answer: 'Prepare an expense report with itemised amounts and totals by date, category and currency. Download a spreadsheet-friendly CSV or a printable PDF. No drafts are saved.',
		steps: ['Enter each date, category, currency and amount.', 'Review the daily and category totals for each currency.', 'Download the report before leaving the page.'],
		limits: ['Up to 100 positive expenses. Currencies are never converted or added together.']
	}
});

export const invoice = defineTool({
	id: 'utility.invoice',
	version: 1,
	title: 'Invoice generator',
	summary: 'GST invoices, quotations and receipts with drafts, or private hourly invoices and credit notes.',
	category: 'utility',
	keywords: ['invoice generator', 'gst invoice', 'tax invoice', 'bill format', 'simple bill generator', 'quotation', 'quote', 'estimate', 'proforma invoice', 'receipt', 'receipt maker', 'upi qr', 'cgst sgst igst', 'hsn', 'free invoice maker', 'hourly billing', 'timesheet', 'time entries', 'credit note', 'credit memo', 'credit adjustment'],
	icon: 'receipt-text',
	kind: 'studio',
	accepts: [],
	produces: ['application/pdf'],
	batch: 'none',
	env: 'main',
	ui: 'invoice',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Invoice generator — GST invoice, quotation and receipt PDF',
		answer: 'Make GST invoices, quotations, proforma invoices and receipts with amount in words and a UPI QR. Or bill by the minute and issue a credit note linked to an original invoice in a private workspace.',
		steps: ['Choose the workspace before entering details. Standard documents remember business details and save drafts.', 'For hourly work enter dates, hours, minutes and rates. For a credit give the original invoice number, date, total and reasons for each reduction.', 'Review the preview and download the PDF.'],
		limits: ['Export standard drafts as JSON to keep a backup. Private work is discarded when you switch views or leave; it never updates drafts, business details or numbering.', 'Credit notes show the adjusted invoice value without applying payments, refunds or changes to the original.'],
		faq: [
			{ q: 'When is CGST + SGST used instead of IGST?', a: 'When your state and the place of supply are the same, GST is split equally into CGST and SGST (UTGST in union territories without a legislature). Supplies to another state or for export use IGST.' },
			{ q: 'Which GST rates does it use?', a: 'The GST 2.0 slabs in force since 22 September 2025: 5%, 18% and 40%, plus 3% for gold and jewellery, 0.25% for rough diamonds and 0% for nil-rated or exempt supplies. The old 12% and 28% slabs are offered only for invoices dated before 22 September 2025.' },
			{ q: 'Is my business data uploaded?', a: 'No. Everything — including drafts, your logo and signature — stays on your device.' }
		]
	}
});
