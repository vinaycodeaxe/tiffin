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

export const subnet = defineTool({
	id: 'security.subnet',
	version: 1,
	title: 'Subnet calculator',
	summary: 'Work out IPv4 and IPv6 networks, split them, and compare ranges and lists.',
	category: 'security',
	keywords: ['subnet calculator', 'cidr calculator', 'ip calculator', 'ipv4', 'ipv6', 'subnet mask', 'wildcard mask', 'vlsm calculator', 'ip range to cidr', 'cidr to ip range', 'network address', 'broadcast address', 'supernet', 'merge cidr', 'overlapping subnets', 'aws subnet', 'azure subnet', 'ccna'],
	icon: 'ethernet-port',
	kind: 'studio',
	accepts: [],
	produces: ['text/csv'],
	batch: 'none',
	env: 'main',
	ui: 'subnet',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Subnet calculator — IPv4, IPv6, CIDR, VLSM and ranges',
		answer: 'Enter an address with its size, such as 192.168.1.10/24, and see the network, its range, mask and number of devices, bit by bit. Split a network into equal parts or by how many devices each one needs, and turn ranges and lists into as few networks as possible.',
		steps: ['Enter an address and its size as /24 or as a mask. Or move the slider.', 'Split the network, or switch to ranges and lists to merge them and find overlaps.', 'Copy the link to share the plan, or download it as CSV.'],
		limits: ['It only calculates. It doesn’t look at your network or contact any address.', 'Up to 65,536 parts, and 5,000 lines in a list.', 'What AWS, Azure and Google Cloud keep for themselves is from their documents of 2 January 2027.'],
		faq: [
			{ q: 'What does /24 mean?', a: 'The first 24 of the 32 bits are the same for every address in the network. The other 8 are for its devices, which makes 2⁸ = 256 addresses. Two of them stand for the network itself and for all devices, so 254 are left.' },
			{ q: 'How do I split a network for 50, 20 and 10 devices?', a: 'Choose “By number of devices” and enter 50, 20, 10. The largest part comes first and gets a /26, then a /27 and a /28. That way no addresses are lost between the parts.' },
			{ q: 'Why does AWS give me fewer addresses?', a: 'It keeps the first four and the last one of every subnet: for the network, its router, DNS, later use and the broadcast. Azure keeps five as well, and Google Cloud four.' }
		]
	}
});

export const cvss = defineTool({
	id: 'security.cvss',
	version: 1,
	title: 'CVSS calculator',
	summary: 'Score how serious a software weakness is, with every choice in plain words.',
	category: 'security',
	keywords: ['cvss calculator', 'cvss 4.0 calculator', 'cvss 3.1 calculator', 'cvss score', 'cvss vector', 'vulnerability score', 'vulnerability severity', 'severity rating', 'cve score', 'base score', 'environmental score', 'security report', 'pentest report'],
	icon: 'thermometer',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'cvss',
	offlineReady: true,
	params: [],
	seo: {
		title: 'CVSS 4.0 and 3.1 calculator — score, severity and vector',
		answer: 'Answer a few questions in plain words, and get the score, the severity and the vector of CVSS 4.0 or 3.1. Or paste a vector to see what it means. The scores are the same as those of FIRST, which looks after CVSS.',
		steps: ['Choose the version, and answer the questions about the attack and the harm.', 'If you like, add what’s known today and what’s special in your own systems.', 'Copy the score with its vector, or the text for a report.'],
		limits: ['A score says how serious a weakness is, not how likely an attack on you is.', 'Version 2 isn’t supported. Vectors of version 3.0 are scored as 3.1.'],
		faq: [
			{ q: 'What does a CVSS score mean?', a: 'It goes from 0 to 10. Up to 3.9 is low, up to 6.9 medium, up to 8.9 high, and from 9.0 on critical. Two weaknesses with the same score can still need very different things from you.' },
			{ q: 'Should I use CVSS 4.0 or 3.1?', a: 'Use 4.0 for new reports, as it separates the harm to the weak system from the harm to others. Use 3.1 where your customer or a list asks for it. The two scores can’t be converted into each other.' },
			{ q: 'Which value do I choose if I’m not sure?', a: 'Assume an attacker who knows the system well, and the worst that can reasonably happen. That’s how FIRST describes the base score.' }
		]
	}
});

export const fingerprint = defineTool({
	id: 'security.fingerprint',
	version: 1,
	title: 'Browser fingerprint test',
	summary: 'See what every website can read about your browser and device without asking.',
	category: 'security',
	keywords: ['browser fingerprint', 'what does my browser know about me', 'device fingerprint', 'fingerprinting', 'am i unique', 'canvas fingerprint', 'browser privacy', 'tracking without cookies', 'what is my browser', 'user agent', 'screen resolution'],
	icon: 'scan-eye',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'fingerprint',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Browser fingerprint test — what websites see about you',
		answer: 'Every website can read your screen, languages, fonts, graphics chip and much more without asking. Together they make a fingerprint that recognises you without cookies. See yours, what each part gives away, and what helps. Nothing is sent or saved.',
		steps: ['Open the page. It asks your browser the same questions that trackers ask.', 'Look at what it answers, and what that gives away.', 'Compare the code in a private window or in another browser.'],
		limits: ['It can’t say how rare your fingerprint is. That would take the data of many other people.', 'Trackers ask further questions, so a browser can be recognised even if the code here changes.'],
		faq: [
			{ q: 'What is a browser fingerprint?', a: 'The sum of many small answers that your browser gives to every website, such as the size of your screen, your fonts and your languages. Few people have the same mix, so it can recognise you without cookies.' },
			{ q: 'Does a private window protect me?', a: 'In Chrome and Edge it hardly changes the answers. In Safari and Firefox, a private window turns on more protection.' },
			{ q: 'Why do websites use it?', a: 'Banks and shops use it to notice strangers in your account. Advertisers use it to follow you from one website to the next. From the outside, you can’t tell which of the two it is.' }
		]
	}
});

export const chmod = defineTool({
	id: 'dev.chmod',
	version: 1,
	title: 'Chmod calculator',
	summary: 'File permissions as boxes, a number such as 755, letters and a chmod command.',
	category: 'dev',
	keywords: ['chmod', 'file permissions', 'linux permissions', 'unix permissions', 'chmod 755', 'chmod 777', 'chmod 644', 'chmod 600', 'rwx', 'rwxr-xr-x', 'octal permissions', 'permission denied', 'setuid', 'setgid', 'sticky bit', 'chmod +x', 'ls -l'],
	icon: 'user-lock',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'chmod',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Chmod calculator — 755, rwxr-xr-x and the command',
		answer: 'Tick who may read, write or run a file, and get the number, the letters and the chmod command for Linux and macOS. Or type any of them, such as 755 or u+x, to see what it means. Risky permissions such as 777 are explained.',
		steps: ['Choose whether it’s for a file or a folder.', 'Tick the boxes, or type a number, letters or a command.', 'Copy the command, and put the name of your file at its end.'],
		limits: ['Commands work as on Linux. If a command doesn’t say whom it’s for, such as +w, the usual umask 022 is assumed.', 'On Linux, a number doesn’t take setuid and setgid away from a folder. For that, use chmod u-s,g-s.', 'It only makes the command. It doesn’t change any files.'],
		faq: [
			{ q: 'What does chmod 755 mean?', a: 'The owner may read, write and run the file, everybody else may only read and run it. Each digit is a sum: 4 for read, 2 for write, 1 for run.' },
			{ q: 'Why shouldn’t I use chmod 777?', a: 'With it, every account on the computer can change the file, and so can any program that somebody took over. If something only works with 777, the file usually belongs to the wrong owner or group. Change that with chown.' },
			{ q: 'What helps against “Permission denied”?', a: 'For a script, chmod u+x lets you run it. Otherwise check with ls -l who owns the file. You also need the right to run on every folder on the way to it.' }
		]
	}
});
