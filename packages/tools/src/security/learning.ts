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

export const cipherDecoder = defineTool({
	id: 'security.cipher',
	version: 1,
	title: 'Cipher decoder',
	summary: 'Paste a secret text to see which cipher or code it is and what it says, or make a puzzle yourself.',
	category: 'security',
	keywords: ['cipher identifier', 'cipher solver', 'decode secret message', 'caesar cipher decoder', 'vigenere cipher decoder', 'rot13 decoder', 'rot47', 'atbash', 'affine cipher', 'substitution cipher solver', 'cryptogram solver', 'rail fence cipher', 'columnar transposition', 'playfair cipher', 'bacon cipher', 'polybius square', 'a1z26', 'tap code', 'braille translator', 'xor', 'base32', 'base58', 'base85', 'base91', 'ctf', 'puzzle'],
	icon: 'puzzle',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'cipher',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Cipher identifier and decoder — Caesar, Vigenère and more',
		answer: 'Paste a secret or encoded text to see what it probably is, why, and what it says. This tries 35 ciphers and codes at once, and several on top of each other, such as ROT13 inside Base64. It finds the key by itself for texts in English, German, French and Spanish. It’s made for puzzles, lessons and CTFs. Your text stays on your device.',
		steps: ['Paste the text. What it most likely says appears at once. For a cipher with a key word, the search goes on for a few seconds.', 'Look at the steps. You can change a key, add a step or choose another solution.', 'To make a puzzle, choose “Encode”, write a message and choose how to hide it.'],
		limits: ['A short text can mean many things. With only a word or two, the best solution is often a guess, and the page says so.', 'To find a key takes enough letters: about 100 for a simple substitution, and about seven for each letter of a key word.', 'Playfair needs its key. Texts that are really encrypted, for example with AES, can’t be read without the key, here or anywhere else. Nor can a hash be turned back.'],
		faq: [
			{ q: 'How does it know which cipher it is?', a: 'It tries all of them and measures how much each result looks like a language: which letters follow each other, and which words are common. The result that explains your text best comes first.' },
			{ q: 'Can it read a Vigenère cipher without the key?', a: 'Yes, if the text is long enough. It finds the length of the key word and then its letters. A key word of five letters needs a text of about 35 letters.' },
			{ q: 'Can I use this to protect a message?', a: 'No. These ciphers are old, and anybody can read them, as this page shows. To protect something, use “Encrypted note” or “Encrypt files”.' }
		]
	}
});
