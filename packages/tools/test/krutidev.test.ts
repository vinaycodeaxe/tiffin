import { describe, expect, it } from 'vitest';
import { areEnglish, findAddresses, findEnglish, textOf, toKrutiDev, toUnicode } from '../src/lib/krutidev';

const nfc = (text: string) => text.normalize('NFC');
const hindi = (text: string, keep?: string[]) => textOf(toUnicode(text, keep));
const kruti = (text: string) => textOf(toKrutiDev(text));

/**
 * What each code draws, read by eye from Kruti Dev 010 (regular, bold, italic and bold italic, from the Bihar Public
 * Service Commission's site). A sign is on क, a half letter has its halant. SIL's KrutiDev010.map, made independently,
 * agrees apart from å, which it reads as ॰, and Word's curly quotes, which releases of the font draw differently.
 */
const GLYPHS = `
! ! | " ष् | # रु | $ + | & - | ' श् | ( ; | ) द्ध | - . | . ण् | / ध् | 0 0 | 1 1 | 2 2 | 3 3 | 4 4 | 5 5 | 6 6 | 7 7 | 8 8 | 9 9 | : रू | ; य | < ढ | = त्र | > झ | ? घ् | @ / | A । | B ठ | C ब् | D क् | E म् | F थ् | G ळ |
H भ् | I प् | J श्र | K ज्ञ | L स् | M ड | N छ | O व् | P च् | Q फ | R त् | T ज् | U न् | V ट | X ग् | Y ल् | [ ख् | \\ ? | ] , | _ ऋ | , ए | b इ | c ब | d क | e म | g ह | i प | j र | l स |
m उ | n द | o व | p च | r त | t ज | u न | v अ | x ग | y ल | { क्ष् | | द्य | } द्व | ~ ् | dS कै | dW कॅ | dZ र्क | d\` कृ | da कं | dh की | dk का | dq कु | ds के | dw कू | dz क्र | d+ क़ |
d‚ कॉ | ƒ १ | „ २ | … ३ | † ४ | ‡ ५ | ˆ ६ | ‰ ७ | Š ८ | ‹ ९ | Œ ० | – दृ | — कृ | ˜ द्भ | ™ न्न् | d› र्कैं | Ÿ त्त् | d¡ कँ | d¢ के | £ ख्र | d¤ कॄ | ¥ ञ | d§ कॄ | d¨ को | d© कौ | Vª ट्र |
« त्र् | d® को | d± र्कं | ³ ङ | ´ ञ | ¶ फ् | · ऽ | ¸ य् | º ह् | » ÷ | ¼ ( | ½ ) | ¾ = | ¿ { | À } | Á प्र | Ã ई | Ä घ | Å ऊ | Æd र्कि | Çd किं | dÈ कीं | Éd र्किं | dÊ र्की | Ë ध् | Ì द्द | Í ट्ट |
Î ट्ठ | Ï ड्ड | Ñ कृ | Ò भ | VÓ ट्य | Ô ड्ढ | Ö झ् | Ø क्र | Ù त्त् | Û • | Ü श् | Ý फ्र | à ह्न | á ह्य | â हृ | ã ह्म | ä क्त | å ० | æ द्र | ç प्र | è ध् | é न्न | ê ट्ट | ë ट्ठ | ì ड्ड | í द्द |
Vî ट्य | ï ड्ढ | ð ठ्ठ | ñ ॰ | ó स्त्र | ô क्क | dõ र्कैं | ö द्भ | ÷ झ् | ø { | ù द्म | fd कि | Ú; र्\u200dय | ‐ . | ∙ ऽ`
	.trim()
	.split(/\s+\|\s+/)
	.map((entry) => entry.split(' ') as [string, string]);

/** Everyday and official words, written down before this converter existed. */
const WORDS = `
Hkkjr भारत | fgUnh हिन्दी | Ñi;k कृपया | izdkj प्रकार | deZ कर्म | fo|ky; विद्यालय | Jh श्री | {ks= क्षेत्र | Kku ज्ञान | jk"Vªh; राष्ट्रीय | mÙkj उत्तर | izns'k प्रदेश | ljdkj सरकार | dk;kZy; कार्यालय |
f'k{kk शिक्षा | ea=h मंत्री | esa में | gS है | vkSj और | dks को | ugha नहीं | i= पत्र | fnukad दिनांक | fo"k; विषय | egksn; महोदय | izkFkZuk प्रार्थना | fd कि | fLFkfr स्थिति | O;fDr व्यक्ति | Vªd ट्रक |
iw.kZ पूर्ण | xq# गुरु | :i;s रूपये | ân; हृदय | Js.kh श्रेणी | fuf'pr निश्चित | 'kCn शब्द | cPps बच्चे | fpfdRlk चिकित्सा | la[;k संख्या | eq[; मुख्य | lfefr समिति | vf/kdkjh अधिकारी | funsZ'k निर्देश |
fu/kkZfjr निर्धारित | vko';d आवश्यक | lwpuk सूचना | vkosnu आवेदन | izek.k प्रमाण | fnYyh दिल्ली | dk;kZUo;u कार्यान्वयन | o"kksZa वर्षों | mÙkh.kZ उत्तीर्ण | dÙkZO; कर्त्तव्य | vknzZ आर्द्र | y{eh लक्ष्मी |
f}rh; द्वितीय | m)j.k उद्धरण | n\`f"V दृष्टि | f=dks.k त्रिकोण | L=h स्त्री | czã ब्रह्म | egku~ महान् | xbZa गईं | g¡luk हँसना | MkWDVj डॉक्टर | vkWfQl ऑफिस | [+kcj ख़बर | t+ehu ज़मीन | i<+kbZ पढ़ाई |
«;acd त्र्यंबक | iqufuZekZ.k पुनर्निर्माण | dkjZokbZ कार्रवाई | v³~d अङ्क | lkS/ks सौधे | bfUnz; इन्द्रिय | jktLFkku राजस्थान | mi;qZDr उपर्युक्त`
	.trim()
	.split(/\s+\|\s+/)
	.map((entry) => entry.split(' ') as [string, string]);

describe('Kruti Dev to Unicode', () => {
	it('knows every code the font draws', () => {
		// Two of them are dashes when they stand alone.
		for (const [code, letters] of GLYPHS) expect.soft(hindi(`${code}${/[–—]/.test(code) ? 'r' : ''}`), code).toBe(nfc(`${letters}${/[–—]/.test(code) ? 'त' : ''}`));
		// All 191 codes that draw something, but for the marks and quotes that depend on what is around them (below).
		expect(new Set(GLYPHS.map(([code]) => code)).size).toBe(191 - 7);
	});

	it('reads everyday and official words', () => {
		for (const [code, word] of WORDS) expect.soft(hindi(code), code).toBe(nfc(word));
	});

	it('reads government orders as they were printed', () => {
		// From orders of Rajasthan (2026), Uttar Pradesh (2012) and Bihar (2026), checked against their PDF pages.
		expect(hindi('jktLFkku iqfyl lsok fu;e] 1954 ds fu;e 32 ds vUrxZr xfBr fjO;w foHkkxh; inksUufr lfefr dh cSBd fnukad 02-06-2026 ds }kjk dh xbZ vfHk\'ka"kkvksa ds vuqlkj')).toBe(
			'राजस्थान पुलिस सेवा नियम, 1954 के नियम 32 के अन्तर्गत गठित रिव्यू विभागीय पदोन्नति समिति की बैठक दिनांक 02.06.2026 के द्वारा की गई अभिशंषाओं के अनुसार'
		);
		expect(hindi('izns\'k ds 18 tuinksa esa 6 tqykbZ] 2009 ls ykxw fd;k x;k FkkA rRi\'pkr bl O;oLFkk dks foLrkj nsrs gq;s \'kklukns\'k la[;k% 1719@77&6&11&9&¼,e½@08')).toBe(
			'प्रदेश के 18 जनपदों में 6 जुलाई, 2009 से लागू किया गया था। तत्पश्चात इस व्यवस्था को विस्तार देते हुये शासनादेश संख्या: 1719/77-6-11-9-(एम)/08'
		);
		expect(hindi('vij eq[; lfpo] i;kZoj.k] ou ,oa tyok;q ifjorZu foHkkx ¼fn- 01-01-26 ls \'kh"kZ osrueku esa izksUur½')).toBe('अपर मुख्य सचिव, पर्यावरण, वन एवं जलवायु परिवर्तन विभाग (दि. 01.01.26 से शीर्ष वेतनमान में प्रोन्नत)');
	});

	it('puts signs in order, however they were typed', () => {
		for (const [typed, word] of [
			// The short i before, inside and after a cluster, and marks before the bar or another sign.
			['LfFkfr', 'स्थिति'], ['fpfV~B;k¡', 'चिट्ठियाँ'], ['fpV~fB;k¡', 'चिट्ठियाँ'], ["'akdj", 'शंकर'], ['gaSA', 'हैं।'], ['Izkdkj', 'प्रकार'], ['f=kdks.k', 'त्रिकोण'], ['xb±', 'गईं'], ['dsk', 'को'],
			// Typed twice, and a half letter without its bar.
			['gSaaA', 'हैं।'], ["'q:", 'शुरू'],
			// Signs without their letter, where a word was cut.
			['ks', 'ो'], ['~]', '्,'], ['f', 'ि'],
			// ॅ and ं make ँ, as the font has them.
			['gwWa', 'हूँ'], ['vkWa[k', 'आँख'], ['mWxyh', 'उँगली'], ['gwW', 'हूँ']
		] as const) expect.soft(hindi(typed), typed).toBe(word);
	});

	it('reads files with Windows’ codes as control characters, or in the place for symbol fonts', () => {
		expect(hindi('\x83\x84\x85')).toBe('१२३');
		expect(hindi('\uf048\uf06b\uf06b\uf06a\uf072')).toBe('भारत');
		expect(hindi('\x90kk\u0072')).toBe('भात');
	});

	it('tells the two letters behind a curly quote apart by the word, and says which words those were', () => {
		// ’ is श in the first line's source and ष in the second's: two releases of the font.
		const first = toUnicode('vkns’k] ’kklu] dSyk’k] fof’k"V] uks’kuy] mís’;] iz’u] fuf’pr] fo”okl] “kCn');
		expect(textOf(first)).toBe('आदेश, शासन, कैलाश, विशिष्ट, नोशनल, उद्देश्य, प्रश्न, निश्चित, विश्वास, शब्द');
		expect(first.guesses).toEqual(['आदेश', 'शासन', 'कैलाश', 'विशिष्ट', 'नोशनल', 'उद्देश्य', 'प्रश्न', 'निश्चित', 'विश्वास', 'शब्द']);
		expect(hindi('ifjHkk’kk izfrf’Br vkdf’kZr fo”ks’k o’kZ jk’Vªh; d`f’k Ñ‘.k iq#’k izsf’kr euq’; la?k’kZ ifj’kn fo’k;')).toBe('परिभाषा प्रतिष्ठित आकर्षित विशेष वर्ष राष्ट्रीय कृषि कृष्ण पुरुष प्रेषित मनुष्य संघर्ष परिषद विषय');
		// A quote with no letter after it is a quote.
		expect(hindi('uke’ ‘')).toBe('नाम’ ‘');
	});

	it('turns quote marks the right way round, whichever of the two keys was used', () => {
		for (const typed of ['^fuos\'k&fe=*', '*fuos\'k&fe=*', '^fuos\'k&fe=^']) expect(hindi(typed), typed).toBe('‘निवेश-मित्र’');
		for (const typed of ["Þfuos'kß", "ßfuos'kÞ", "Þfuos'kÞ"]) expect(hindi(typed), typed).toBe('“निवेश”');
		expect(hindi('^^,d**] ¼^nks*½')).toBe('‘‘एक’’, (‘दो’)');
	});

	it('takes a visarga for one only where Hindi has it', () => {
		expect(hindi("vr% iqu% eq[;r% nq%[k fu%'kqYd vUr%dj.k izk;% i;%iku")).toBe('अतः पुनः मुख्यतः दुःख निःशुल्क अन्तःकरण प्रायः पयःपान');
		expect(hindi("xzke%jkeiqj rglhy%lnj jkT;%fcgkj tkfr%lkekU; fyax%iq#\"k iksLV%iVuk foHkkx%f'k{kk izkr%dky iqj%LFkkfir Lokar%lq[kk;")).toBe('ग्राम:रामपुर तहसील:सदर राज्य:बिहार जाति:सामान्य लिंग:पुरुष पोस्ट:पटना विभाग:शिक्षा प्रातःकाल पुरःस्थापित स्वांतःसुखाय');
		expect(hindi('uke% fo"k;% la[;k%1022 fnukad % gS%& irk%jke fo"k;%Hkwfe')).toBe('नाम: विषय: संख्या:1022 दिनांक : है:- पता:राम विषय:भूमि');
	});

	it('leaves chosen words and what the font can’t draw alone, and says what it couldn’t read', () => {
		const text = 'Email % home.police@rajasthan.gov.in ij HkstsaA rki 40° × 2 ₹ 500';
		expect(findAddresses(text)).toEqual(['home.police@rajasthan.gov.in']);
		const { pieces, unknown } = toUnicode(text, ['Email', ...findAddresses(text)]);
		expect(textOf({ pieces })).toBe('Email : home.police@rajasthan.gov.in पर भेजें। ताप 40° × 2 ₹ 500');
		expect([...unknown]).toEqual([['°', 1], ['×', 1], ['₹', 1]]);
		// A kept word is a whole word.
		expect(hindi('No Nou', ['No'])).toBe('No छवन');
		expect(hindi('पहले से यूनिकोड Hkkjr\n\ttSls')).toBe('पहले से यूनिकोड भारत\n\tजैसे');
	});

	it('leaves Hindi that is in Unicode already alone, with its punctuation', () => {
		for (const text of ['पत्र संख्या: 45/2026 (गोपनीय), जयपुर - 302001.', '- 5. "भारत"; क्या?', '(1) नाम\n[2] पता']) expect(hindi(text)).toBe(text);
		// Beside Kruti Dev, each keeps its own.
		expect(hindi('Hkkjr (भारत), 12]500-00 ds & vUrj भारत: ljdkj ¼दिल्ली½ dks')).toBe('भारत (भारत), 12,500.00 के - अन्तर भारत: सरकार (दिल्ली) को');
	});

	it('takes the signs of Kruti Dev for letters beside a danda or digits in Unicode', () => {
		// Some keyboards type these two in Unicode. , ; = % ) and ' are letters here.
		for (const [typed, text] of [
			['pkfg,।', 'चाहिए।'], ['fo"k;।', 'विषय।'], ['{ks=।', 'क्षेत्र।'], ['cq)।', 'बुद्ध।'], ['fnukad%१२', 'दिनांक:१२'], ["gS।'kq: gqvk।;g", 'है।शुरू हुआ।यह'], [',e0,0। ,e-,-।', 'एम0ए0। एम.ए.।'], ['frfFk 12-05-2026। gS', 'तिथि 12.05.2026। है'],
			// Quotes, brackets and list numbers in Unicode are what they look like.
			['gS"। la[;k(१२) १.uke', 'है"। संख्या(१२) १.नाम'], ['Hkkjr(भारत) jke,श्याम', 'भारत(भारत) राम,श्याम'],
			// A joiner can be in both.
			['d~\u200cr (क्\u200dष)', 'क्\u200cत (क्\u200dष)']
		] as const)
			expect.soft(hindi(typed), typed).toBe(text);
		// Signs between or beside Unicode digits are from the same keyboard, also without any letters around.
		for (const text of ['२०२५ - २०२६', '१० : ३०', '५ + ३ = ८', 'शुल्क ₹५०० - नकद', '- ५', '५%', 'शुल्क ₹500 - नकद']) expect.soft(hindi(text), text).toBe(text);
		expect(hindi('dqy ५ + ३ = ८ 12-05-2026। 12-05-2026 ₹500')).toBe('कुल ५ + ३ = ८ 12.05.2026। 12.05.2026 ₹500');
		for (const [code, word] of WORDS) expect.soft(hindi(`${code}। ${code}`), code).toBe(nfc(`${word}। ${word}`));
	});

	it('tells which choices in a form are English', () => {
		const lists = ['Choose an item.|SC|ST|OBC|General', 'Yes|No', 'Hindu|Muslim|Sikh|Christian', 'A+|B+|O-|AB+', 'A+ve|B+ve', 'Low|Medium|High', 'Enter name', 'Class 9|Class 10'];
		for (const list of lists) expect.soft(areEnglish(list.split('|')), list).toEqual(list.split('|').map(() => true));
		for (const list of ['gk¡|ugha', 'in|uke|irk', "iq#\"k|efgyk|vU;", 'de|vf/kd', 'd{kk 9|d{kk 10', 'uke fy[ksa']) expect.soft(areEnglish(['Choose an item.', ...list.split('|')]), list).toEqual([true, ...list.split('|').map(() => false)]);
		expect(areEnglish(['SC', 'ST', 'lkekU;', 'fiNM+k oxZ'])).toEqual([true, true, false, false]);
		// The one that the page shows in the old font isn't, whatever the others are.
		for (const list of ['fgUnh|English', 'udn|Cheque|UPI|Draft', 'vk/kkj|PAN|Voter ID']) expect.soft(areEnglish(list.split('|'), list.split('|')[0]), list).toEqual(list.split('|').map((_, i) => i > 0));
	});

	it('ends addresses and kept words where Kruti Dev’s own punctuation starts', () => {
		const read = (text: string, keep: string[] = []) => hindi(text, [...findAddresses(text), ...keep]);
		// A is a danda, ] a comma, ½ a bracket, - a full stop and & a hyphen.
		for (const [typed, text] of [
			['www.rajasthan.gov.in] ij', 'www.rajasthan.gov.in, पर'], ['osclkbV www.rajasthan.gov.inA', 'वेबसाइट www.rajasthan.gov.in।'], ['¼home@rajasthan.gov.in½', '(home@rajasthan.gov.in)'],
			['ram@gmail.comA lEidZ', 'ram@gmail.com। सम्पर्क'], ['rajasthan.gov.in/formsA', 'rajasthan.gov.in/forms।'], ['https://example.com/notice.pdf- ;g', 'https://example.com/notice.pdf. यह'],
			// Codes at the end of a link can end in A.
			['https://youtu.be/kJQP7kiw5FA ij', 'https://youtu.be/kJQP7kiw5FA पर'],
			// Punctuation from the same font as the address stays too.
			['(ram@gmail.com, sita@gmail.com) ij', '(ram@gmail.com, sita@gmail.com) पर'], ['RAM@GMAIL.COM ;k <sita@nic.in>', 'RAM@GMAIL.COM या <sita@nic.in>']
		] as const)
			expect.soft(read(typed), typed).toBe(text);
		for (const [typed, text] of [
			['PDFA', 'PDF।'], ['¼PDF½] PDF- PDF&2', '(PDF), PDF. PDF-2'], ['"PDF", (PDF) PDF; PDF: ;k PDF?', '"PDF", (PDF) PDF; PDF: या PDF?'], ['PDF,oa PDF;k', 'PDFएवं PDFया'], ['fuPDF PDFk PDFØ', 'निच्क्थ् च्क्थ च्क्थ्क्र']
		] as const)
			expect.soft(read(typed, ['PDF']), typed).toBe(text);
		// Only what really was kept is listed.
		expect(toUnicode('PDFk RTI', ['PDF', 'RTI', 'GST']).kept).toEqual(['RTI']);
	});

	it('leaves the signs in numbers alone that Kruti Dev would draw as letters', () => {
		expect(hindi('jkf\'k 12,500.00 vkSj Rs- 1,04,300/- fnukad 5/12/2026 10:30 cts')).toBe('राशि 12,500.00 और त्े. 1,04,300/- दिनांक 5/12/2026 10:30 बजे'.replace('त्े', 'ते'));
		// Its own signs still count, and 0 is how many people type the sign after ए in एम॰ए॰.
		expect(hindi('12]500-00 26-12-2026 10%30 2025&26 ,e0,0 iznku fd,')).toBe('12,500.00 26.12.2026 10:30 2025-26 एम0ए0 प्रदान किए');
		// Numbers of a list, copied from Word with it, and dashes and dots between words.
		expect(hindi('1. uke\n(2) irk\n3) in\n4- (10.5) 10+2 ijh{kk 2025–26 – d{kk ...... v{kq..k')).toBe('1. नाम\n(2) पता\n3) पद\n4. (10.5) 10+2 परीक्षा 2025–26 – कक्षा ...... अक्षुण्ण');
	});

	it('finds phrases that are probably English', () => {
		expect(findEnglish('uke jke dqekj] Name of the Officer dk uke ¼RTI Act, 2005½ ds rgr PDF ;k GST@PAN dkMZ\nTerms & Conditions ykxw gSaA')).toEqual(['Name of the Officer', 'RTI Act', 'PDF', 'GST', 'PAN', 'Terms & Conditions']);
		expect(findEnglish('B.Ed. ikB~;Øe WhatsApp lewg Order No. 12/2026 dated fnukad')).toEqual(['B.Ed', 'WhatsApp', 'Order No. 12/2026 dated']);
		expect(findEnglish('Email RTI', ['RTI'])).toEqual(['Email']);
		// Without the danda after it, unless it could be a letter of the word.
		expect(findEnglish('WhatsAppA ;k NASA vkSj PDFA rFkk (PDF), fQj GST. gS')).toEqual(['WhatsApp', 'NASA', 'PDF', 'GST']);
		const english = 'Government India Department Secretary Office School website portal online Google Aadhaar Account Number Computer Operator Form Total Class English Science Principal Teacher District Collector Rajasthan Lucknow Private Limited Company Report Meeting Annexure Sharma Singh Gupta Kumar RTI GST MGNREGA'.split(' ');
		expect(english.filter((word) => !findEnglish(word).length)).toEqual(['Aadhaar']);
		// Hindi is made of the same letters. These are words from orders by two governments.
		const order = `jkT; ljdkj }kjk fu.kZ; fy;k x;k gS fd leLr foHkkxk/;{k] lEHkkxh; vk;qDr ,oa ftyk dysDVj vius v/khuLFk dk;kZy;ksa esa dk;Zjr deZpkfj;ksa dh lwph rqjUr miyC/k djkosaA bl lEcU/k esa iwoZ esa tkjh funsZ'kksa dk
			ikyu lqfuf'pr fd;k tkos rFkk vuqikyuk fjiksVZ bl foHkkx dks fnukad 26&12&2026 rd vfuok;Z :i ls fHktokbZ tkos in ij fu;qfDr ds fy, ,e0,0 ikl gksuk t:jh gS vkSj mez 40 o"kZ ls vf/kd u gksA jke dqekj dks lewg [k ds in dk osru feysxk`;
		expect(findEnglish(order)).toEqual([]);
	});

	it('gives each piece its place in the source', () => {
		const source = "f'k{kk esa fg\u0055nh";
		const { pieces } = toUnicode(source);
		expect(pieces[0]).toEqual({ from: 0, to: 3, text: 'शि' });
		for (const [i, piece] of pieces.entries()) expect(piece.from).toBe(i ? pieces[i - 1]!.to : 0);
		expect(pieces.at(-1)!.to).toBe(source.length);
	});

	it('takes no longer per letter for long and senseless text', () => {
		// The page converts up to 300,000 characters while someone types. Each of these took from seconds to minutes once.
		const work = (text: string) => {
			const keep = findAddresses(text);
			findEnglish(text, keep);
			hindi(text, keep);
			kruti(text);
		};
		const words = (n: number) => Array.from({ length: n / 10 }, (_, i) => `Word${i}x`);
		// Processor time, so that a busy computer makes no difference.
		const time = (run: () => void) => {
			let best = Infinity;
			for (let i = 0; i < 3; i++) {
				const start = process.cpuUsage();
				run();
				best = Math.min(best, process.cpuUsage(start).user / 1000);
			}
			return best;
		};
		const grows = (name: string, run: (length: number) => void) => {
			const short = time(() => run(3_000));
			const long = time(() => run(48_000));
			// Sixteen times the text takes about sixteen times as long, not 256 times.
			expect.soft(long < 100 || long < 80 * short, `${name}: ${short.toFixed(1)} and ${long.toFixed(1)} ms`).toBe(true);
		};
		for (const c of ['dk;kZy; ', 'a', 'a.', 'a1', 'A', '%', 'dz~', 'd+~', '@', 'a@', 'www.', 'a.com/', '(1', '1)', ',,', "''", '’k', '–', 'fkZ', 'क्', 'क्र', '₹']) grows(c, (length) => work(c.repeat(length / c.length)));
		grows('many kept words', (length) => hindi(words(length).join(' '), words(length)));
		for (const c of ['.', ',(', "'"]) grows(`Unicode beside ${c}`, (length) => hindi(`नामk${c.repeat(length / c.length)}k`));
	}, 240_000);
});

describe('Unicode to Kruti Dev', () => {
	it('types words the way people do', () => {
		// Ñ and d` draw the same. This one is on the keyboard.
		for (const [code, word] of WORDS) expect.soft(kruti(word), word).toBe(code.replace('Ñ', 'd`'));
	});

	it('chooses keys that the converter, and so the font, reads back as the same words', () => {
		// Drawn in the font itself and compared by eye with a Unicode font, in both weights.
		const words = `चिट्ठियाँ लक्ष्मी हृदय संस्कृति ग्रुप ट्रेन ड्राइंग चिह्न असह्य आह्वान ह्रास प्रह्लाद पद्म पद्मिनी उद्भव अद्भुत पट्टी मिट्ठू अड्डा बुड्ढा उद्देश्य उन्नति निर्मित उर्दू ख़बर ग़लत फ़ोन बड़ी चढ़ाई
			ऊँचा ऐसा ऋषि पुनः दुःख नाट्य धनाढ्य अङ्क चञ्चल मञ्जूषा संन्यास मन्त्री वाङ्मय श्वेत अश्लील पक्का शुक्ल फ्रांस शीघ्र तीव्र मूर्ख विद्वान् सिंह श्रृंगार ज्येष्ठ वस्त्र मिश्र भ्रष्ट घ्राण म्लान स्मृति क्लिष्ट राजर्षि
			वर्णों पार्श्व उज्ज्वल सन्ध्या झ्या ऑक्सीजन कॉलेज मैंने जाएँगे हुईं टॉर्च छः बॉक्स स्वास्थ्य रूसी रुई बाळ त्र्यंबक ऩ ऱ ऴ`;
		for (const word of words.split(/\s+/)) expect.soft(hindi(kruti(word)), `${word} → ${kruti(word)}`).toBe(nfc(word));
		// Joiners choose a shape: with one of them, both letters stay whole.
		expect(kruti('क्\u200cत')).toBe('d~r');
		expect(kruti('तऱ्हा दर्\u200dया')).toBe('rÚgk nÚ;k');
		expect(kruti('\u095c\u095d')).toBe(kruti('ड़ढ़'));
		expect(kruti('्, ि ो')).toBe('~] f ks');
	});

	it('moves punctuation and digits to the keys that draw them', () => {
		expect(kruti('“भारत”, ‘हिन्दी’; (१२३) 45/67 - है? म.प्र. = + { } • ÷ : ।॥ ॰')).toBe('ßHkkjrÞ] ^fgUnh*( ¼ƒ„…½ 45@67 & gS\\ e-iz- ¾ $ ¿ À Û » % AAA ñ');
		expect(kruti('"एक" ("दो") don\'t')).toBe('ß,dÞ ¼ßnksÞ½ don\'t');
	});

	it('keeps what the font has no letters for, and says so', () => {
		const { pieces, unknown } = toKrutiDev('50% ₹ ॐ ABC [क] 👩‍🏫');
		expect(textOf({ pieces })).toBe('50% ₹ ॐ ABC [d] 👩‍🏫');
		expect([...unknown.keys()]).toEqual(['%', '₹', 'ॐ', '[', ']', '👩‍🏫']);
		// The numbers beside them change all the same.
		expect(kruti('राशि ₹12,500.00 (18.5%)')).toBe("jkf'k ₹12]500-00 ¼18-5%½");
		expect(kruti('राम\t12,500.00\t26.12.2026\n₹3,000.00\t₹99.50')).toBe('jke\t12]500-00\t26-12-2026\n₹3]000-00\t₹99-50');
	});

	it('leaves English as it is, with the numbers and signs that touch it', () => {
		// It needs another font anyway. A line with only a number goes with the Hindi.
		const { pieces, unknown } = toKrutiDev('ईमेल: a.b@c.in पर, WhatsApp-समूह (Class 10, दिनांक 5.) No. 12/26.\n26.12.2026\nRs. 5');
		expect(textOf({ pieces })).toBe('bZesy% a.b@c.in ij] WhatsApp-lewg (Class 10, fnukad 5-½ No. 12/26.\n26-12-2026\nRs. 5');
		expect([...unknown]).toEqual([]);
		for (const [i, piece] of pieces.entries()) expect(piece.from).toBe(i ? pieces[i - 1]!.to : 0);
	});
});
