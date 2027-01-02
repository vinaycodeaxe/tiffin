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
	keywords: ['cipher identifier', 'cipher solver', 'decode secret message', 'caesar cipher decoder', 'vigenere cipher decoder', 'rot13 decoder', 'rot47', 'atbash', 'affine cipher', 'substitution cipher solver', 'cryptogram solver', 'rail fence cipher', 'columnar transposition', 'playfair cipher', 'bacon cipher', 'polybius square', 'a1z26', 'tap code', 'braille translator', 'xor', 'base32', 'base58', 'base85', 'base91', 'nato alphabet', 'phonetic alphabet', 'gzip', 'zlib', 'ctf', 'puzzle'],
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
		answer: 'Paste a secret or encoded text to see what it probably is, why, and what it says. This tries 37 ciphers and codes at once, and several on top of each other, such as ROT13 inside Base64. It finds the key by itself for texts in English, German, French and Spanish. A Caesar cipher can also be in Dutch, Indonesian, Polish, Portuguese, Turkish or Vietnamese. It’s made for puzzles, lessons and CTFs. Your text stays on your device.',
		steps: ['Paste the text. What it most likely says appears at once. For a cipher with a key word, the search goes on for a few seconds.', 'Look at the steps. You can change a key, add a step or choose another solution.', 'To make a puzzle, choose “Encode”, write a message and choose how to hide it.'],
		limits: ['A short text can mean many things. With only a word or two, the best solution is often a guess, and the page says so.', 'To find a key takes enough letters: about 100 for a simple substitution, and about seven for each letter of a key word.', 'Playfair needs its key. Texts that are really encrypted, for example with AES, can’t be read without the key, here or anywhere else. Nor can a hash be turned back.'],
		faq: [
			{ q: 'How does it know which cipher it is?', a: 'It tries all of them and measures how much each result looks like a language: which letters follow each other, and which words are common. The result that explains your text best comes first.' },
			{ q: 'Can it read a Vigenère cipher without the key?', a: 'Yes, if the text is long enough. It finds the length of the key word and then its letters. A key word of five letters needs a text of about 35 letters.' },
			{ q: 'Can I use this to protect a message?', a: 'No. These ciphers are old, and anybody can read them, as this page shows. To protect something, use “Encrypted note” or “Encrypt files”.' }
		]
	}
});

export const morseTranslator = defineTool({
	id: 'text.morse',
	version: 1,
	title: 'Morse code translator',
	summary: 'Turn text into Morse code and back, hear it, read it from a sound, and practise tapping it.',
	category: 'text',
	keywords: ['morse code', 'morse decoder', 'morse alphabet', 'morse code to text', 'text to morse code', 'morse code audio', 'morse code sound', 'sos', 'dots and dashes', 'telegraph', 'learn morse code', 'hindi morse code', 'cw', 'amateur radio', 'ham radio'],
	icon: 'radio-tower',
	kind: 'studio',
	accepts: ['audio/*', 'video/*'],
	maxFiles: 1,
	produces: ['audio/wav'],
	batch: 'none',
	env: 'main',
	ui: 'morse',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Morse code translator — text, sound and microphone',
		answer: 'Type a text to get its Morse code, or type dots and dashes to read them. Hear the code at any speed, save it as a WAV file or see it as a light. This also reads Morse code from a recording or your microphone, and finds the speed by itself. It knows Latin, Cyrillic, Greek, Arabic, Hebrew and Devanagari letters. Nothing leaves your device.',
		steps: ['Type a text on one side, or Morse code on the other. The other side follows.', 'Press “Play” to hear it. Set the speed and the pitch, or save it as a WAV file.', 'To read a sound, open “From a sound”, then choose a recording or use the microphone. To learn, open “Practise” and tap.'],
		limits: ['Reading a sound works best with one clear tone. Voices, music or two senders at once confuse it.', 'The same signal is another letter in each alphabet, so choose the alphabet before you read Morse code.', 'Chinese, Japanese and Korean have codes of their own, which this tool doesn’t know.'],
		faq: [
			{ q: 'What is SOS in Morse code?', a: 'Three short, three long and three short signals: ...---... They’re sent as a single sign, without gaps between the letters.' },
			{ q: 'How do I write Morse code with a keyboard?', a: 'Type a dot for a short signal and a hyphen for a long one. Put a space between letters and a slash between words: .... .. / - .... . .-. . means HI THERE.' },
			{ q: 'Is there a Morse code for Hindi?', a: 'Yes. India’s telegraph service had one for Hindi and Marathi, in which each sign is one Latin letter or two. This tool uses it as A. R. Kelkar printed it in 1967.' }
		]
	}
});

export const rsaCalculator = defineTool({
	id: 'security.rsa',
	version: 1,
	title: 'RSA calculator',
	summary: 'Work out n, φ(n) and d from two prime numbers, encrypt and decrypt, and see every step.',
	category: 'security',
	keywords: ['rsa', 'rsa calculator', 'rsa step by step', 'rsa example', 'find d', 'private exponent', 'public key', 'private key', 'modular exponentiation', 'modular inverse', 'extended euclidean algorithm', 'totient', 'phi', 'prime factorisation', 'cryptography', 'discrete mathematics'],
	icon: 'radical',
	kind: 'studio',
	accepts: [],
	minFiles: 0,
	maxFiles: 0,
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'rsa',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'RSA calculator step by step — with p, q and e, or n and e',
		answer: 'Enter two prime numbers p and q and a public exponent e. You get n, φ(n) and the private exponent d, with every line of the working, and can encrypt and decrypt numbers or a short text. With only n and e, this finds p and q when n has up to 20 digits. It’s made for classes, homework and puzzles, and everything stays on your device.',
		steps: ['Enter p, q and e, or open “From n and e”. “Other numbers” makes a new exercise.', 'Read n, e and d under “Public and private key”. Type a message to encrypt it, or switch to “Decrypt”.', 'Follow “Step by step” and compare it with your own working.'],
		limits: ['This is RSA as textbooks explain it, without random padding. Don’t use these keys or messages for real secrets.', 'From n and e alone, it works up to 20 digits. Today’s keys have at least 617.'],
		faq: [
			{ q: 'How do I find d in RSA?', a: 'd is the number for which e × d leaves the remainder 1 when you divide it by φ(n). The extended Euclidean algorithm finds it: divide φ(n) by e, then e by the remainder, until the remainder is 1. This page writes out each line with your numbers.' },
			{ q: 'Why does my book have another d?', a: 'Some books use λ(n), the least common multiple of p − 1 and q − 1, in place of φ(n). That gives a smaller d, and both decrypt the same messages. If they differ, this page shows both.' },
			{ q: 'Can I find d from n and e alone?', a: 'Only by splitting n into its two primes. That’s quick for the small numbers of a lesson. For today’s keys, which have 617 digits or more, no computer can do it.' }
		]
	}
});
