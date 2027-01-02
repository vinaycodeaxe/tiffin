const SPELLED: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', œ: 'oe', æ: 'ae', ø: 'oe', å: 'aa', ł: 'l', đ: 'd', ı: 'i' };
/** Turkish has ö and ü as well, but there they become o and u. */
export const turkish = (text: string): boolean => /[ığşİ]/.test(text);

/** Letters as ciphers write them, which know only A to Z: ä is ae, é is e. */
export const fold = (text: string, short = turkish(text)): string =>
	text
		.toLowerCase()
		.replace(/[äöüßœæøåłđı]/g, (letter) => (short && /[öü]/.test(letter) ? letter : SPELLED[letter]!))
		.normalize('NFD')
		.replace(/\p{M}/gu, '');

/** Only the letters of a text, as numbers from 0 to 25. */
export const foldLetters = (text: string): Uint8Array =>
	Uint8Array.from(fold(text).replace(/[^a-z]+/g, ''), (letter) => letter.charCodeAt(0) - 97);
