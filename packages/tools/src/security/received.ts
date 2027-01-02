/** For everybody who got a file or a mail and isn't sure about it. */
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
