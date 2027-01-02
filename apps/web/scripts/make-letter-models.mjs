#!/usr/bin/env node
// Counts how often four letters follow each other in English, German, French and Spanish, and lists the most common words,
// for the cipher decoder (packages/tools/src/security/cipher/language.ts). The books are in the public domain, from Project
// Gutenberg. Only the rounded counts and the words go into the repository.
// Usage: node scripts/make-letter-models.mjs [folder that keeps the books]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fold, foldLetters } from '../../../packages/tools/src/security/cipher/fold.ts';

const books = {
	// Pride and Prejudice, Sherlock Holmes, Alice, A Tale of Two Cities, Moby Dick, Little Women, The War of the Worlds,
	// Anne of Green Gables, My Man Jeeves, The Secret Garden
	en: [1342, 1661, 11, 98, 2701, 514, 36, 45, 8164, 113],
	// Die Verwandlung, Der Prozess, Die Leiden des jungen Werther, Effi Briest, Die Traumdeutung
	de: [22367, 69327, 2407, 5323, 40739],
	// Vingt mille lieues sous les mers, Les trois mousquetaires, Candide, Les misérables I, Germinal
	fr: [5097, 13951, 4650, 17489, 5711],
	// Don Quijote, Marianela, Fortunata y Jacinta
	es: [2000, 17340, 17013]
};
/** What's rarer than this in a few million letters is mostly a name. */
const RARE = 4;
const LEVELS = 10;
/** Common in puzzles, but not in old books. */
const puzzles = {
	en: 'hello hi world secret message key code cipher flag password puzzle treasure attack dawn midnight meet test clue answer welcome congratulations',
	de: 'hallo welt geheim nachricht schluessel code loesung raetsel hinweis treffen mitternacht schatz willkommen antwort',
	fr: 'bonjour salut monde secret message cle code tresor rendez minuit bienvenue reponse indice',
	es: 'hola mundo secreto mensaje clave codigo tesoro medianoche bienvenido respuesta pista'
};
const WORDS = 500;
const folder = process.argv[2] ?? '/tmp/letter-models';
const out = new URL('../../../packages/tools/src/security/cipher/letters.json', import.meta.url);

async function book(id) {
	const file = join(folder, `${id}.txt`);
	if (!existsSync(file)) {
		const answer = await fetch(`https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`);
		if (!answer.ok) throw new Error(`Book ${id}: HTTP ${answer.status}`);
		writeFileSync(file, await answer.text());
	}
	const text = readFileSync(file, 'utf8');
	const start = text.search(/\*\*\* ?START OF TH(?:E|IS) PROJECT GUTENBERG/);
	const end = text.search(/\*\*\* ?END OF TH(?:E|IS) PROJECT GUTENBERG/);
	return text.slice(start < 0 ? 0 : text.indexOf('\n', start), end < 0 ? undefined : end);
}

/** Digits for the levels 1 to 10 (as 0), and letters for runs of 1 to 26 groups that don't occur. */
function pack(levels) {
	let text = '';
	let none = 0;
	const gap = () => {
		for (; none > 26; none -= 26) text += 'z';
		if (none) text += String.fromCharCode(96 + none);
		none = 0;
	};
	for (const level of levels) {
		if (!level) none++;
		else {
			gap();
			text += level % 10;
		}
	}
	return text;
}

mkdirSync(folder, { recursive: true });
const models = {};
for (const [language, ids] of Object.entries(books)) {
	const counts = new Uint32Array(26 ** 4);
	const words = new Map();
	let letters = 0;
	for (const id of ids) {
		const text = await book(id);
		for (const [word] of fold(text).matchAll(/[a-z]+/g))
			words.set(word, (words.get(word) ?? 0) + 1);
		let group = 0;
		for (const letter of foldLetters(text)) {
			group = (group * 26 + letter) % counts.length;
			if (++letters > 3) counts[group]++;
		}
	}
	const top = Math.log2(counts.reduce((a, b) => Math.max(a, b)));
	const step = (top - Math.log2(RARE)) / (LEVELS - 1);
	const levels = Array.from(counts, (n) =>
		n < RARE ? 0 : 1 + Math.round(Math.log2(n / RARE) / step)
	);
	const common = [...words].sort((a, b) => b[1] - a[1]).slice(0, WORDS);
	models[language] = {
		step: Number(step.toFixed(4)),
		groups: pack(levels),
		// The most common first. Their place says how common they are.
		words: [...new Set([...common.map(([word]) => word), ...puzzles[language].split(' ')])].join(
			' '
		)
	};
	console.log(language, letters, 'letters', models[language].groups.length, 'characters');
}
writeFileSync(out, `${JSON.stringify(models, null, '\t')}\n`);
