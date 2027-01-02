/** For everybody who got a file or a mail and isn't sure about it. */
import { OFFICE_TYPES } from '@tiffin/core';
import { defineTool } from '../lib/util';

export const apk = defineTool({
	id: 'security.apk',
	version: 1,
	title: 'APK checker',
	summary: 'See what an Android app file could do, who signed it and whether it has signs of a fake app.',
	category: 'security',
	keywords: [
		'check apk file online', 'apk checker safe or not', 'apk permission checker', 'apk file checker', 'fake apk', 'apk viewer', 'open apk file', 'apk info', 'apk signature', 'apk certificate', 'package name', 'androidmanifest', 'xapk', 'apkm', 'android app',
		'wedding invitation apk', 'traffic challan apk', 'e challan', 'whatsapp apk', 'scam app', 'is this app safe'
	],
	icon: 'package-search',
	kind: 'studio',
	accepts: ['application/vnd.android.package-archive'],
	maxFiles: 1,
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'apk',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'APK checker — check permissions before you install',
		answer: 'Did somebody send you an app as an APK file? Open it here before you install it. You see its real name, what it could do on your phone, such as reading your SMS, who signed it and where it could connect. The file stays on your device, and the app never runs.',
		steps: ['Save the file without opening it, and choose it here: .apk, .xapk, .apks or .apkm.', 'Read the signs of a fake app and what it could do. Ask yourself whether an app like this needs that.', 'Compare its package name with the one in the address of the real app’s page in the Play Store.'],
		limits: ['It isn’t a virus scanner. It shows what’s in the file, and can’t tell whether an app is safe.', 'An app can hide code or fetch it later. That can’t be seen here.', 'The newest kind of signature (v4) is in a file of its own, so it isn’t checked.'],
		faq: [
			{ q: 'Somebody sent me a wedding invitation or a traffic fine as an APK. Is it real?', a: 'Don’t install it. An invitation or a fine never needs an app. India’s cyber security agency CERT-In warned about fake wedding invitations in June 2025 and about fake traffic challans in March 2026. Both were APK files that read SMS to get the codes from people’s banks. Look up a challan only at echallan.parivahan.gov.in.' },
			{ q: 'I already installed it. What should I do?', a: 'Turn off mobile data and Wi-Fi, then uninstall the app in the phone’s settings. Call your bank, and change your passwords and UPI PIN on another device. In India, call 1930 or report it at cybercrime.gov.in.' },
			{ q: 'Does “no warning signs” mean that the app is safe?', a: 'No. Only signs that can be read in the file are shown. An app can look harmless and fetch the harmful part after you install it. Get apps from the Play Store, and keep Play Protect on.' },
			{ q: 'Why does an app that I trust have warning signs?', a: 'Some apps need powers that fake apps misuse. One that shows your SMS on a computer has to read them. The signs are questions to ask, not a verdict.' }
		]
	}
});

const T = OFFICE_TYPES;

export const macros = defineTool({
	id: 'security.macros',
	version: 1,
	title: 'Macro viewer',
	summary: 'Read the macros of a Word, Excel or PowerPoint file without opening it, and save a copy without them.',
	category: 'security',
	keywords: [
		'excel macro viewer online', 'extract vba code from excel without opening', 'vba viewer', 'view vba code online', 'xlsm viewer', 'open xlsm without excel', 'docm viewer', 'pptm viewer', 'vba extractor', 'vba code', 'excel macro', 'word macro', 'macro checker',
		'remove macros from excel', 'remove macros', 'xlsm to xlsx', 'docm to docx', 'pptm to pptx', 'excel 4 macro', 'xlam', 'enable content', 'is this excel file safe', 'suspicious word document', 'dde'
	],
	icon: 'file-code',
	kind: 'studio',
	accepts: [...new Set([T.xlsm, T.xlsb, T.xlam, T.xltm, T.xls, T.docm, T.dotm, T.doc, T.pptm, T.ppsm, T.potm, T.ppam, T.ppt, T.xlsx, T.xltx, T.docx, T.dotx, T.pptx, T.ppsx, T.potx])],
	maxFiles: 1,
	produces: [T.xlsx, T.docx, T.pptx],
	batch: 'none',
	env: 'main',
	ui: 'macros',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Macro viewer — read VBA code without opening the file',
		answer: 'Did you get a Word, Excel or PowerPoint file that asks you to enable content? Open it here first. You see the code of its macros, which of them run by themselves and what they can do, and you can save a copy without macros. The file stays on your device, and nothing in it runs.',
		steps: ['Choose the file before you open it in Office: .xlsm, .xls, .docm, .doc, .pptm, .ppt and others.', 'Read its signs, when its macros run and what they can do. Click a line to see it in the code.', 'Save a copy without macros to read the document, or save the code.'],
		limits: ['It isn’t a virus scanner. It shows what’s in the file, and can’t tell whether a file is safe.', 'Some macros put their commands together only while they run. You see their code, but not what comes out.', 'Copies without macros are for files in the formats since 2007, up to 200 MB. An .xlsb file with Excel 4 macros can only be read.'],
		faq: [
			{ q: 'How can I see the VBA code of an Excel file without opening it?', a: 'Choose the file here. The code is read from the file itself, module by module, so you don’t need Excel. You can search it, copy it and save it as .bas and .cls files.' },
			{ q: 'An invoice asks me to enable content. What should I do?', a: 'Don’t click it. Invoices, price lists and applications don’t need macros. Look at the file here to see what its macros would do, and ask the sender by phone.' },
			{ q: 'How do I turn .xlsm into .xlsx without the macros?', a: 'Choose the file and save a copy without macros. .xlsm becomes .xlsx, .docm becomes .docx and .pptm becomes .pptx. The contents stay as they are, but buttons that start macros don’t do anything any more.' },
			{ q: 'Why does my antivirus program react to the code I saved?', a: 'The code of a harmful macro can be recognised in a text file, too. It can’t run there. Delete the file if you don’t need it.' }
		]
	}
});

export const emailHeaders = defineTool({
	id: 'security.email-headers',
	version: 1,
	title: 'Email header analyser',
	summary: 'See who really sent a mail, the way it took and what doesn’t fit. Paste its headers or open the file.',
	category: 'security',
	keywords: [
		'email header analyzer', 'email header analyser', 'mail header analyzer', 'message header analyzer', 'analyze email headers', 'email header checker', 'check email header', 'trace email', 'trace email origin', 'who sent this email', 'is this email real', 'fake email checker',
		'phishing email checker', 'spoofed email', 'spf dkim dmarc check', 'dkim checker', 'dkim signature', 'spf', 'dmarc', 'arc', 'received headers', 'email source', 'spam score', 'show original gmail', 'internet headers outlook'
	],
	icon: 'mail-search',
	kind: 'studio',
	accepts: ['message/rfc822', 'application/vnd.ms-outlook'],
	maxFiles: 1,
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'email-headers',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Email header analyzer — who really sent this email?',
		answer: 'Not sure who really sent a mail? Paste its headers or open the file. You see who sent it, whether the domain in From confirms that, the way it took from server to server, and what doesn’t fit. The mail stays on your device, and no server is asked.',
		steps: ['Copy all headers of the mail in your mail app, or save the mail as .eml or .msg.', 'Read who sent it and what doesn’t fit. Compare the domains letter by letter.', 'Open the .eml file to compare its text with its signature. With the domain’s key, you can check who signed it.'],
		limits: ['You can rely only on the lines of your own mail provider. Everything below them can be made up, and is shown like that.', 'Nothing is looked up on the internet, such as names, addresses or keys. You can paste a key yourself.', 'A confirmed sender can still be dishonest. It only means that the mail comes from that domain.', 'Outlook’s .msg files don’t keep the text as it was sent, so it can’t be compared with the signature.'],
		faq: [
			{ q: 'What do SPF, DKIM and DMARC mean?', a: 'SPF says whether a server may send mail for a domain. DKIM is a signature: it shows which domain signed the mail, and whether it was changed. DMARC says whether one of both belongs to the domain in From, which is the one you see.' },
			{ q: 'SPF and DKIM passed. Is the mail real?', a: 'Not always. Anybody can set up a domain with a similar name and pass every check. Look at which domain passed, and read it letter by letter.' },
			{ q: 'Why was a company’s mail sent by another domain?', a: 'Many companies send newsletters, invoices and tickets through other services. A signature of the company’s own domain should still be there. If it isn’t, ask the company, with a number that you look up yourself.' }
		]
	}
});
