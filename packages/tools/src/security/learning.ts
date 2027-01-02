import { defineTool } from '../lib/util';

export const practiceLab = defineTool({
	id: 'security.practice-lab',
	version: 1,
	title: 'Web security practice lab',
	summary: 'Find ten mistakes in a made-up online shop, see why they work, and repair them.',
	category: 'security',
	keywords: ['learn web security', 'cyber security course', 'ctf for beginners', 'capture the flag', 'white hat', 'penetration testing', 'pentest', 'sql injection', 'xss', 'cross-site scripting', 'idor', 'path traversal', 'jwt', 'owasp', 'security practice', 'security challenge', 'training'],
	icon: 'flask-conical',
	kind: 'studio',
	accepts: [],
	produces: ['image/png'],
	batch: 'none',
	env: 'main',
	ui: 'practice-lab',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Learn web security free — practice lab and CTF for beginners',
		answer: 'Learn how mistakes in websites are found and repaired, in ten short levels. A made-up online shop has the real ones: SQL injection, cross-site scripting, a price that the visitor can change, and more. Find each mistake, see why it works, then choose what repairs it. Nothing to install and no account, and nothing you type leaves your device.',
		steps: ['Read the story of a level. Then look around in the made-up shop: its page, its source and its cookies.', 'Find the flag and press it. Each level has three hints.', 'Choose what repairs the mistake, compare the code before and after, and try the same on the repaired shop.'],
		limits: ['This is a first course. Real websites have more kinds of mistakes, and finding them takes more practice.', 'The shop isn’t a real website. Its pages, cookies and emails are only drawn, and nothing you type runs as code. Only its database is real: SQLite, on your device.', 'Your progress is gone when you close the tab, unless you choose to keep it on this device.'],
		faq: [
			{ q: 'Do I have to know how to program?', a: 'No. You’ll read short pieces of code, and each level explains what they do. A level takes about 3 to 10 minutes.' },
			{ q: 'Is this legal?', a: 'Yes. The shop exists only on this page, in your own browser. On a website that isn’t yours, you need the owner’s written permission before you try anything like this.' },
			{ q: 'What can I learn after this?', a: 'PortSwigger Web Security Academy, OWASP Juice Shop, picoCTF, OverTheWire and TryHackMe have longer courses and servers made for practice. The last page of the lab links to them.' }
		]
	}
});
