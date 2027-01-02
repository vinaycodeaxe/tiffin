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
