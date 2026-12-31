/** What a heading above a column says, in English and the languages of India. */

const CHILLU: Record<string, string> = { ൺ: 'ണ്', ൻ: 'ന്', ർ: 'ര്', ൽ: 'ല്', ൾ: 'ള്' };
/** Only for comparing: the same word is typed with and without a nukta, joiners or the newer Malayalam letters. */
const fold = (text: string) => text.normalize('NFC').toLowerCase()
	.replace(/[\u200c\u200d\u093c\u09bc\u0a3c\u0abc\u0b3c\u0cbc]/g, '').replace(/\u0901/g, '\u0902').replace(/[ൺൻർൽൾ]/g, (c) => CHILLU[c]!);
const list = (...lines: string[]) => new Set(fold(lines.join(' ')).split(' '));

const NAME = list('name naam नाम नाव नांव नावे आडनाव নাম பெயர் பெயர்கள் పేరు పేర్లు ಹೆಸರು ಹೆಸರುಗಳು പേര് പേര നാമം નામ ਨਾਮ ਨਾਂ ਨਾਂਅ ନାମ نام');
/** Only beside the word for “name”: “First” alone can be someone's award. */
const WHOLE = list(
	'full first fore given user original display complete printed print certificate english hindi',
	'शुभ पूर्ण संपूर्ण आपले हिंदी हिन्दी अंग्रेजी পুরো পূর্ণ সম্পূর্ণ আপনার முழு முழுப் పూర్తి ಪೂರ್ಣ മുഴുവൻ പൂർണ്ണ પૂરું આખું ପୂରା ସମ୍ପୂର୍ଣ୍ଣ مکمل'
);
/** Kinds of people. Some can also be what an award is for, such as “Participant”. */
const ROLE = list(
	'student pupil learner trainee candidate applicant aspirant user participant attendee delegate registrant recipient awardee nominee winner runner topper achiever member employee staff associate colleague worker manager supervisor engineer officer intern volunteer',
	'teacher faculty trainer coach captain leader speaker presenter author judge guest artist performer singer dancer athlete player swimmer contestant competitor child children kid cadet donor devotee beneficiary beneficiaries resident owner tenant customer client person people who',
	'छात्र छात्रा विद्यार्थी विद्यार्थिनी प्रतिभागी प्रतियोगी कर्मचारी सदस्य खिलाड़ी शिक्षक अध्यापक स्वयंसेवक अभ्यर्थी परीक्षार्थी सहभागी स्पर्धक सभासद खेळाडू',
	'ছাত্র ছাত্রী শিক্ষার্থী পরীক্ষার্থী অংশগ্রহণকারী প্রতিযোগী কর্মী কর্মচারী সদস্য শিক্ষক খেলোয়াড় மாணவர் மாணவி மாணவன் மாணவர்கள் பங்கேற்பாளர் போட்டியாளர் ஊழியர் பணியாளர் உறுப்பினர் ஆசிரியர்',
	'విద్యార్థి విద్యార్థిని విద్యార్థులు ఉద్యోగి సభ్యుడు సభ్యులు ఉపాధ్యాయుడు క్రీడాకారుడు అభ్యర్థి ವಿದ್ಯಾರ್ಥಿ ವಿದ್ಯಾರ್ಥಿನಿ ವಿದ್ಯಾರ್ಥಿಗಳು ಉದ್ಯೋಗಿ ಸದಸ್ಯ ಸದಸ್ಯರು ಶಿಕ್ಷಕ ಶಿಕ್ಷಕರು ಸ್ಪರ್ಧಿ ಅಭ್ಯರ್ಥಿ',
	'വിദ്യാർത്ഥി വിദ്യാർഥി വിദ്യാർത്ഥിനി ജീവനക്കാരൻ ജീവനക്കാർ അംഗം അധ്യാപകൻ മത്സരാർത്ഥി વિદ્યાર્થી વિદ્યાર્થિની કર્મચારી સભ્ય શિક્ષક ખેલાડી સ્પર્ધક ઉમેદવાર',
	'ਵਿਦਿਆਰਥੀ ਵਿਦਿਆਰਥਣ ਕਰਮਚਾਰੀ ਮੁਲਾਜ਼ਮ ਮੈਂਬਰ ਅਧਿਆਪਕ ਖਿਡਾਰੀ ਭਾਗੀਦਾਰ ଛାତ୍ର ଛାତ୍ରୀ ବିଦ୍ୟାର୍ଥୀ କର୍ମଚାରୀ ସଦସ୍ୟ ଶିକ୍ଷକ ଖେଳାଳି ପ୍ରତିଯୋଗୀ طالبعلم طالبہ ملازم رکن ممبر کھلاڑی امیدوار شرکاء'
);
/** In a list of students, the teacher isn't who a certificate is for. */
const STAFF = list('teacher faculty trainer coach manager supervisor judge शिक्षक अध्यापक শিক্ষক ஆசிரியர் ఉపాధ్యాయుడు ಶಿಕ್ಷಕ ಶಿಕ್ಷಕರು അധ്യാപകൻ શિક્ષક ਅਧਿਆਪਕ ଶିକ୍ଷକ');
/** How “Roll No” and “Flat No.” end. Not क्रमांक, which is also a rank: “प्रथम क्रमांक”. */
const NUMBER = list('no number num id code # № सं संख्या नं नंबर नम्बर क्र নং নম্বর সংখ্যা எண் సం సంఖ్య నం నంబర్ నెంబర్ ಸಂ ಸಂಖ್ಯೆ ನಂ ನಂಬರ್ നം നമ്പർ નં નંબર ਨੰ ਨੰਬਰ ନଂ ନମ୍ବର ସଂଖ୍ୟା نمبر شمار');
const DATE = list('date dated दिनांक तारीख तिथि তারিখ தேதி நாள் తేదీ ದಿನಾಂಕ തീയതി തിയ്യതി તારીખ ਮਿਤੀ ਤਾਰੀਖ ତାରିଖ تاریخ');
const BIRTH = list('birth joining जन्म জন্ম பிறந்த పుట్టిన ಹುಟ್ಟಿದ ಜನ್ಮ ജനന જન્મ ਜਨਮ ଜନ୍ମ پیدائش');
/** What else stands above numbers and addresses. */
const COUNT = list(
	'# № sno srno slno sino sn sr sl srl serial index id code number roll rank age dob doj birth joining class std standard grade semester sem year time timestamp duration marks score total percentage percent cgpa points runs amount money fee email mail address mobile phone contact whatsapp pin',
	'क्र क्रम क्रमिक क्रमांक अनुक्रमांक रोल कक्षा इयत्ता अंक प्राप्तांक गुण आयु उम्र वय राशि रक्कम वर्ष हजेरी मोबाइल मोबाईल फोन ईमेल ক্র ক্রম ক্রমিক রোল শ্রেণি শ্রেণী বয়স মোবাইল ফোন வரிசை எண் வகுப்பு வயது மதிப்பெண் தொகை கைபேசி தொலைபேசி',
	'క్ర క్రమ రోల్ తరగతి వయస్సు మార్కులు మొత్తం ఫోన్ మొబైల్ ಕ್ರ ಕ್ರಮ ರೋಲ್ ತರಗತಿ ವಯಸ್ಸು ಅಂಕಗಳು ಮೊತ್ತ ಮೊಬೈಲ್ ಫೋನ್ ക്ര ക്രമ നമ്പർ റോൾ ക്ലാസ് ക്ലാസ്സ് വയസ്സ് വയസ് മാർക്ക് തുക ഫോൺ മൊബൈൽ',
	'ક્રમ ક્રમાંક રોલ ધોરણ ઉંમર ગુણ રકમ મોબાઇલ મોબાઈલ ફોન ਲੜੀ ਕ੍ਰਮ ਰੋਲ ਜਮਾਤ ਉਮਰ ਅੰਕ ਮੋਬਾਈਲ ਫੋਨ କ୍ର କ୍ରମିକ ରୋଲ ଶ୍ରେଣୀ ବୟସ ମୋବାଇଲ ଫୋନ رول جماعت عمر موبائل فون'
);
const AWARD = list(
	'award awarded reason achievement event course subject category position prize medal competition contest activity topic workshop webinar training',
	'पुरस्कार विषय कार्यक्रम प्रतियोगिता पदक बक्षीस पारितोषिक स्पर्धा পুরস্কার প্রতিযোগিতা বিষয় অনুষ্ঠান பரிசு விருது போட்டி நிகழ்ச்சி பாடம் బహుమతి పురస్కారం పోటీ విషయం కార్యక్రమం ಬಹುಮಾನ ಪ್ರಶಸ್ತಿ ಸ್ಪರ್ಧೆ ವಿಷಯ ಕಾರ್ಯಕ್ರಮ',
	'സമ്മാനം പുരസ്കാരം മത്സരം വിഷയം പരിപാടി ઇનામ પુરસ્કાર સ્પર્ધા વિષય કાર્યક્રમ ਇਨਾਮ ਪੁਰਸਕਾਰ ਮੁਕਾਬਲਾ ਵਿਸ਼ਾ ਪ੍ਰੋਗਰਾਮ ପୁରସ୍କାର ପ୍ରତିଯୋଗିତା ବିଷୟ କାର୍ଯ୍ୟକ୍ରମ انعام مقابلہ مضمون پروگرام'
);
/** Whose name it is, where that isn't the person on the list, or which part of it. */
const ELSE = list(
	'middle last sur family nick आडनाव father mother parent guardian husband wife school college university institute institution company organisation organization club team event course paper project',
	'पिता माता पति अभिभावक विद्यालय स्कूल संस्था वडिलांचे आईचे पालकाचे शाळेचे পিতার মাতার অভিভাবকের বিদ্যালয়ের স্কুলের தந்தை தந்தையின் தாய் தாயின் பள்ளி பள்ளியின் తండ్రి తల్లి పాఠశాల ತಂದೆಯ ತಾಯಿಯ ಶಾಲೆಯ',
	'അച്ഛന്റെ അമ്മയുടെ പിതാവിന്റെ മാതാവിന്റെ രക്ഷിതാവിന്റെ സ്കൂളിന്റെ પિતાનું માતાનું વાલીનું શાળાનું ਪਿਤਾ ਮਾਤਾ ਸਕੂਲ ପିତାଙ୍କ ମାତାଙ୍କ ବିଦ୍ୟାଳୟର والد والدہ سرپرست اسکول'
);
const OTHER = list(
	'department dept designation gender section sec division div branch stream batch house group society unit zone region area location place city town village block taluka district state country office affiliation title form test exam committee certificate blood',
	'post role duty responsibility level belt size status remarks signature attendance performance item session programme program gotra nakshatra seva flat wing tower ticket type since paper reg registration adm admission enrollment enrolment start end issue completion month day hour minute',
	'विजेता पद पदनाम हुद्दा विभाग वर्ग तुकडी समूह गट संघ टीम शाळा स्थान पता पत्ता ग्राम गांव गाव जिला शहर गोत्र शाखा खेल कोर्स পদ পদবি পদবী বিভাগ শাখা দল স্থান ঠিকানা গ্রাম জেলা বিদ্যালয় স্কুল பதவி துறை பிரிவு இடம் குழு முகவரி ஊர் கல்லூரி',
	'హోదా పదవి విభాగం స్థానం జట్టు చిరునామా గ్రామం విజేత ಹುದ್ದೆ ಇಲಾಖೆ ವಿಭಾಗ ಸ್ಥಾನ ತಂಡ ವಿಳಾಸ ಗ್ರಾಮ ಶಾಲೆ ವಿಜೇತ തസ്തിക പദവി വിഭാഗം സ്ഥാനം സ്കൂൾ ടീം വിലാസം സ്ഥലം വാർഡ് ഇനം വിജയി',
	'હોદ્દો પદ વિભાગ સ્થાન શાળા ટીમ સરનામું ગામ વિજેતા ਅਹੁਦਾ ਵਿਭਾਗ ਸਥਾਨ ਟੀਮ ਪਤਾ ਪਿੰਡ ਜੇਤੂ ପଦବୀ ପଦ ବିଭାଗ ସ୍ଥାନ ଦଳ ଠିକଣା ଗ୍ରାମ ବିଦ୍ୟାଳୟ عہدہ شعبہ پوزیشن ٹیم پتہ ولدیت'
);
const LINK = list('list of the and or in as for with is your up all का के की व और एवं तथा में चे आणि ও এবং மற்றும் మరియు ಮತ್ತು અને ਅਤੇ ਦਾ ਦੇ ਦੀ ଓ اور کا کے کی');
/** Headings that are also first names: Tithi, Rashi, Umar, Vijeta. */
const GIVEN = list('seva nakshatra तिथि राशि अंक उम्र विजेता విజేత ವಿಜೇತ വിജയി વિજેતા ਉਮਰ ਜੇਤੂ عمر انعام');

const has = (words: Set<string>, word: string) => words.has(word) || (word.endsWith('s') && words.has(word.slice(0, -1)));

/** Whoever it is, only a heading asks for a name like this: “Swimmer's name”, “Name of the child”, “कर्मचारी का नाम”. */
const NAMING = new RegExp([
	/(?:^| )names?(?= ?(?:$|[&/,+])| (?:of|for|in|as|on|to|with|and|or|per|you|by|from|here) )/u,
	/(?:^| )(?:k[aei] naam|\S+che na+v)$|^(?:awarded|presented|given|issued) to$/u,
	/(?:^| )(?:का|के|की|अपना|आपका|पूरा|हेतु|ਦਾ|ਦੇ|ਦੀ|ਤੁਹਾਡਾ|ਪੂਰਾ|کا|کے|کی|پورا) (?:नाम|ਨਾਮ|ਨਾਂ|ਨਾਂਅ|نام)(?![\p{L}\p{M}])/u,
	/(?:(?<!(?:^| )की) (?:नाव|नांव|नावे)|[রৰ] নাম|[નર](?:ું|ુ|ાં|ા) નામ|(?:ଙ୍କ|ର) ନାମ|பெயர்|பெயர்கள்|పేరు|పేర్లు|ಹೆಸರು|ಹೆಸರುಗಳು|പേര്|പേരുകള്)(?![\p{L}\p{M}])/u
].map((r) => r.source).join('|'), 'u');
/** “Guess the name” and “Name the place” are contests, and “No name” is nobody's heading. */
const CONTEST = /(?:^| )(?:a|the|my|no|unknown) names?$|(?:^| )(?:best|guess) |^names? (?:a|the|this|that) /;
/** “Name: Asha Verma” and “Name - Asha Verma”, but not “Name - as on the certificate”. */
const VALUE = /(?:[:=] ?| [-–—] )(?!(?:as|in|to|for|with|please|exactly) )[\p{L}\p{M}]/u;

export interface Heading {
	/** Every word in it is one that headings are made of. */
	known: boolean;
	/** It asks for a name. */
	name: boolean;
	/** How surely the names of the people on the list are below it: 4 for “Student name”, 3 for “Student”, 2 for “Cyclist's name”, 1 for “Teacher name”, 0 for “School name”. */
	names: number;
	/** It mentions a kind of person: “Team member”. */
	person: boolean;
	/** It's nothing but that: “Participants”. */
	people: boolean;
	/** It's also a first name. */
	given: boolean;
	/** It fits above numbers, dates or addresses. */
	count: boolean;
	award: boolean;
	date: boolean;
}

export function readHeading(cell: string): Heading {
	// studentName, student_name, क्र०सं०, surname, child's, author(s), e-mail
	const text = fold(cell.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).replace(/_|॰|(?<=[\p{L}\p{M}])०/gu, ' ').replace(/(\p{L}{3})(names?)(?!\p{L})/gu, '$1 $2')
		.replace(/['’‘`´]s?(?!\p{L})|\(s\)/gu, '').replace(/\be[ -]mail/g, 'email').replace(/\s+/g, ' ');
	// What stands in brackets only explains the rest: “Name (in capital letters)”. A visarga at the end is typed for a colon.
	const bare = text.replace(/\([^()]*\)?|\[[^\]]*\]?/g, ' ').replace(/\s+/g, ' ').replace(/(?<![\s:;*.?।\u0903\u0983\u0a83\u0b03–-])[\s:;*.?।\u0903\u0983\u0a83\u0b03–-]+$/, '').trim() || text;
	const split = (part: string): string[] => part.match(/[\p{L}\p{M}]+|\p{Nd}+|[#№]/gu) ?? [];
	const words = split(bare);
	const [joined, last] = [words.join(''), words.at(-1) ?? ''];
	const telling = words.filter((word) => !has(LINK, word));
	const any = (...sets: Set<string>[]) => words.some((word) => sets.some((set) => has(set, word)));
	const all = (...sets: Set<string>[]) => telling.length > 0 && telling.every((word) => sets.some((set) => has(set, word)));
	// “No email” is what one person has where the others have an address.
	const none = /^no (?!of )/.test(bare);
	const known = !none && (COUNT.has(joined) || ROLE.has(joined) || joined === 'for' || all(NAME, ROLE, NUMBER, DATE, COUNT, AWARD, ELSE, OTHER, ...(any(NAME) ? [WHOLE] : [])));
	const numbered = !none && words.length > 1 && telling.length === words.length && has(NUMBER, last);
	const person = known && !numbered && (any(ROLE) || ROLE.has(joined));
	// Someone could be called “Name Day”, but Indian forms also say “नाम छात्र”.
	const name = !CONTEST.test(bare) && ((NAMING.test(bare) && (known || !VALUE.test(bare))) || (known && any(NAME) && !/^(?:names?|naam) [a-z]/.test(bare)));
	/** Whose name: “School name” and “Name of the school” both say so. “Name and class” doesn't. */
	const whose = () => {
		const at = words.findIndex((word) => has(NAME, word));
		const owner = words[at + 1] === 'of' ? words.slice(at + 2) : words.slice(0, Math.max(0, at)).reverse();
		// “Certificate name” can be the person's name for it, or its title.
		const word = owner.find((w) => !has(LINK, w) && (w === 'certificate' || !has(WHOLE, w)));
		if (word === 'certificate') return 2;
		if (!word || has(NUMBER, word)) return 4;
		if (has(ROLE, word)) return has(STAFF, word) ? 1 : 4;
		return [ELSE, OTHER, AWARD, COUNT].some((set) => has(set, word)) ? 0 : 2;
	};
	return {
		known, person, name,
		names: name ? whose() : person ? (words.every((word) => !has(ROLE, word) || has(STAFF, word)) ? 1 : 3) : 0,
		people: person && split(text).length === words.length && (telling.length === 1 || ROLE.has(joined) || (last.endsWith('s') && has(ROLE, last))),
		given: words.length === 1 && GIVEN.has(last),
		// “No” alone is also an answer.
		count: !person && (numbered || (known && (COUNT.has(joined) || all(COUNT, DATE, NUMBER)))) && !/^nos?$/i.test(cell.trim()),
		award: (any(AWARD) && !any(COUNT, NUMBER, DATE)) || last === 'for',
		// Also “Held on (date)”.
		date: split(text).some((word) => has(DATE, word)) && !split(text).some((word) => has(BIRTH, word))
	};
}
