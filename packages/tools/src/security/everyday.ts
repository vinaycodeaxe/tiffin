/** Security tools for everybody: links, passwords, networks, scores for weaknesses and what a browser tells. */
import { defineTool } from '../lib/util';

export const linkCheck = defineTool({
	id: 'security.link-check',
	version: 1,
	title: 'Phishing link checker',
	summary: 'See where a link, a message or a QR code really leads, without opening it.',
	category: 'security',
	keywords: ['is this link safe', 'is this link genuine', 'fake link', 'check link', 'url checker', 'link checker', 'fake website', 'suspicious link', 'scam link', 'sms fraud', 'smishing', 'kyc message', 'qr code check', 'upi fraud', 'upi scam', 'shortened link', 'punycode', 'lookalike domain', 'cyber crime 1930'],
	icon: 'fishing-hook',
	kind: 'studio',
	accepts: ['image/png', 'image/jpeg', 'image/webp'],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'link-check',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Phishing link checker — is this link genuine or fake?',
		answer: 'Paste a link or a whole message, or add a picture of a QR code. You see which website it really belongs to, which tricks are in it, and what a payment code asks for. The link is never opened, and nothing is sent.',
		steps: ['Copy the link or the whole message, without opening it, and paste it here. Or add a picture of the QR code.', 'Look at where it really goes, and read the warning signs.', 'If something is odd, leave it. Open the app, or type the address yourself.'],
		limits: [
			'It only reads the address, not the page behind it. Many false pages have an ordinary one: of 60,000 reported links in our test, half showed no sign beyond a missing https.',
			'It can’t see where a shortened link leads, because it would have to open it.',
			'It knows about 100 names that are often imitated, many of them from India. It doesn’t recognise others.'
		],
		faq: [
			{ q: 'Is a link with https or a padlock safe?', a: 'No. It only means that nobody on the way can read what you type. False pages have it, too.' },
			{ q: 'Do I have to scan a code or enter my UPI PIN to receive money?', a: 'No. To receive money, you only give your UPI ID or show your own code. Whoever asks you to scan a code or enter a PIN “to get a refund” is taking money from you.' },
			{ q: 'I opened the link. What now?', a: 'If you only looked, close the page. If you typed a password, change it now. If you gave card or bank details, call your bank. If you installed an app, switch off the internet, remove the app and check your accounts from another device.' },
			{ q: 'Money is gone. What should I do?', a: 'In India, call 1930 at once and report it at cybercrime.gov.in. The sooner you call, the more can be stopped on its way. Elsewhere, call your bank first and then the police.' }
		]
	}
});

export const passwordCheck = defineTool({
	id: 'security.password-check',
	version: 1,
	title: 'Password strength checker',
	summary: 'See how long guessing a password would take, and which parts make it easy.',
	category: 'security',
	keywords: ['how strong is my password', 'password checker', 'password tester', 'test my password', 'password meter', 'is my password safe', 'weak password', 'strong password', 'how long to guess a password', 'password entropy', 'common passwords'],
	icon: 'gauge',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'password-check',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Password strength checker — how strong is my password?',
		answer: 'Type a password and see how long guessing it would take. The parts that make it easy are marked: names, dates, rows of keys and common words, also those that people in India use. It’s checked on your device, and never sent or saved.',
		steps: ['Type a password. If you’d rather not type your own, build one like it with the buttons.', 'See how long it would hold, and which parts are tried first.', 'Follow the tips, or make a new one with the password generator.'],
		limits: [
			'The times are estimates. Somebody who knows you, or one of your other passwords, needs far fewer tries.',
			'It can’t tell whether a password has leaked already. For that, it would have to ask a list on the internet.',
			'It knows words in English and words from India. Words from other languages can look stronger than they are.'
		],
		faq: [
			{ q: 'Is it safe to type my password here?', a: 'It stays on this page, isn’t saved, and is gone when you leave. You don’t have to believe that: switch off the internet before you type, or build a password like yours instead.' },
			{ q: 'What makes a password strong?', a: 'Length and chance. Five words drawn by lot or 16 random characters take longer to guess than anybody has time. A password that you thought up yourself is nearly always easier than it looks.' },
			{ q: 'Why is a password like Rahul@1995 weak?', a: 'Because so many people build theirs the same way. Programs that guess passwords go through names and add @123, a year or both. That takes them seconds.' }
		]
	}
});
