#!/usr/bin/env node
/**
 * Words that people in India use in passwords, the most common first: names, places, and well-known people, teams and films.
 * From Wikidata (CC0), ranked by how many people have a name, or by how many Wikipedias have an article. The words that no
 * database has are listed below.
 *   node tools/passwords/india-words.mjs > packages/tools/src/security/india-words.ts
 */
/** The free service is often busy, so each question gets several tries. */
const ask = async (query, tries = 6) => {
	try {
		const response = await fetch(`https://query.wikidata.org/sparql?${new URLSearchParams({ query })}`, {
			headers: { accept: 'application/sparql-results+json', 'user-agent': 'TiffinPasswordWords/1.0 (https://tiffin.tools)' }
		});
		if (!response.ok) throw new Error(`Wikidata: ${response.status}`);
		const { results } = await response.json();
		return results.bindings.map((row) => row.l.value);
	} catch (error) {
		if (!tries) throw error;
		console.error(`${error.message}, once more in 20 seconds`);
		await new Promise((done) => setTimeout(done, 20_000));
		return ask(query, tries - 1);
	}
};
const named = (property, most) =>
	ask(`SELECT ?l (COUNT(?p) AS ?c) WHERE { ?p wdt:P27 wd:Q668; wdt:${property} ?n . ?n rdfs:label ?l . FILTER(LANG(?l)="en") } GROUP BY ?l ORDER BY DESC(?c) LIMIT ${most}`);
const known = (what, least, most) =>
	ask(`SELECT ?l (MAX(?s) AS ?m) WHERE { ${what} ?x wikibase:sitelinks ?s; rdfs:label ?l . FILTER(?s > ${least}) FILTER(LANG(?l)="en") } GROUP BY ?l ORDER BY DESC(?m) LIMIT ${most}`);

/** Among the most used ones in India, according to NordPass' yearly list. Other lists of passwords don't have them. */
const PASSWORDS = 'pass@123 admin@123 india@123 password@123 welcome@123 abcd@123 abcd@1234 pass@1234 admin@1234 abc@123 abc@1234 welcome@1 qwerty@123 test@123 user@123';
/** In Latin letters, as people type them. */
const WORDS = `
	india jaihind jaimatadi omsairam saibaba sairam jaishreeram jaishriram krishna radhe radhekrishna radheradhe harekrishna mahadev mahakal
	omnamahshivaya omnamahshivay harharmahadev bholenath shivshambhu jaishankar jaibajrangbali bajrangbali jaiganesh ganpati bappa jaishrikrishna
	waheguru satnam satsriakal ekonkar allah bismillah mashallah inshallah alhamdulillah khuda jesus yesu namaste namaskar vanakkam namaskaram
	bharat hindustan indian bharatmata vandemataram incredibleindia tiranga desi swadesh chakde maa mummy papa mummypapa mumpapa maapapa mompapa
	pyaar pyar ishq mohabbat dil jaan jaanu janu jaaneman sona shona babu baby gudiya pari rani raja rajkumar shehzada didi bhai bhaiya dada dadi
	nana nani chacha beta beti bittu chintu pinky sonu monu golu guddu chotu pappu munna bunty bablu rinku tinku lucky happy sweety honey
	zindagi dost dosti yaar yaari masti khushi sapna armaan chand suraj sitara tara phool gulab kamal moti heera chandi paisa rupaye rupee
	lakh crore roti chai samosa biryani paneer dosa idli mango pani ghar gaon masala jalebi laddu kheer panipuri paanipuri golgappa vadapav dal tadka
	cricket ipl teamindia csk rcb kkr srh chennaisuperkings mumbaiindians royalchallengers kolkataknightriders knightriders sunrisers
	rajasthanroyals delhicapitals delhidaredevils punjabkings gujarattitans lucknowsupergiants dhoni msdhoni mahi thala captaincool hitman
	kingkohli masterblaster worldcup kabaddi
	bollywood tollywood kollywood srk kingkhan bhaijaan bahubali baahubali pushpa kgf sholay dabangg singham pathaan jawan robot thalaiva
	upsc neet jee iit iitian ssc bsnl airtel jio paytm phonepe aadhaar aadhar irctc reliance tata infosys wipro lic sbi hdfc icici tirupati
	govinda gopal vasudev narayan balaji tirumala venkateswara murugan ayyappa ayyappan swamiye hanuman ganesh ganesha shiva shiv durga kali
	lakshmi laxmi saraswati parvati sita ram rama radha gayatri om omom omshanti shanti diwali holi dussehra eid pongal onam
	ekdoteen chalo accha bindaas jugaad jhakaas bakwas badshah sultan nawab maharaja maharani sher shera tiger toofan bijli aag hindi tamil
	telugu marathi punjabi gujarati bengali malayali kannada rajput jatt gujjar yadav thakur pandit
`;
/** Cities by other names than the official ones, which many people still use. */
const PLACES = 'bangalore bombay madras calcutta newdelhi gurugram allahabad mysuru baroda vizag cochin trivandrum mangalore trichy pondy benares banaras kashi';

/** First names of today. Wikidata's are mostly those of an older generation. */
const NAMES = `
	rahul priya amit pooja neha rohit anjali ravi sneha rohan divya aditya kavya arjun ananya vikas shreya akash nisha karan riya suresh swati
	sanjay ramesh kiran deepak jyoti manish sunita rajesh geeta vijay rekha ajay seema anil meena sunil asha mahesh usha ganesh lata mukesh
	preeti sandeep pallavi naveen komal varun payal nikhil sonali abhishek shruti ankit megha vivek aishwarya gaurav isha siddharth tanvi
	harsh aarti yash simran kunal khushi aarav diya vihaan aadhya reyansh saanvi ayaan pari ishaan myra krish anika shivam tanya dev sakshi
	prashant radhika akshay monika mohit shweta ashish mansi pankaj archana rajat priyanka tushar ritika sagar bhavna nitin kajal hemant
	richa dinesh madhuri lokesh poonam yogesh vandana alok shalini manoj sarita pramod rashmi vinod savita ashok kavita prakash manju
	imran fatima salman ayesha arif zoya aamir sana faizan zainab irfan shabana asif nazia sameer farhan gurpreet jaspreet harpreet manpreet
	simranjeet jasleen navneet amandeep karthik lakshmi arun deepa senthil kavitha murali saranya ganesan vidya prabhu sangeetha naresh
	swathi sai teja pranav harini surya keerthi bharath nandini anand sowmya chaitanya sindhu sourav moumita subhash mithun rina arnab
	payel debashis tanmay shubham nidhi vishal garima kapil surbhi tarun ruchi himanshu pragya piyush vaishali ritesh bhavesh hardik dhruv
	jignesh mitesh hetal jigar parth krupa dhaval urvashi kalpesh rinku jatin chirag ankur parul mayank tina rishabh ritu shaan
`;
/** Who is missing above, because Wikidata has them under another profession. */
const FAMOUS = 'sachin sachintendulkar tendulkar msdhoni dhoni yuvraj yuvrajsingh harbhajan harbhajansingh shahrukh srk amitabh aishwarya deepika katrina katrinakaif ranbir ranbirkapoor alia aliabhatt salman hrithik arijit arijitsingh kapilsharma rajnikanth prabhas alluarjun ramcharan yash vijay thalapathy ajith modi narendramodi abdulkalam gandhi ambedkar bhagatsingh subhash';

const words = (text) => text.trim().split(/\s+/);
/** "Shah Rukh Khan" → shahrukhkhan. Initials and titles of films with a year or a colon don't make passwords. */
const plain = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/ district$|:.*|\(.*/g, '').toLowerCase().replace(/[^a-z\d]/g, '');
const list = (texts, { least = 3, parts = false } = {}) =>
	[...new Set(texts.flatMap((text) => [plain(text), ...(parts ? text.split(' ').map(plain).filter((part) => part.length > 3) : [])]))].filter((word) => word.length >= least && word.length < 24 && !/^\d+$/.test(word));

const given = await named('P735', 1400);
const family = await named('P734', 900);
// Given and family names turn by turn, as both are as likely.
const names = list([...words(NAMES), ...given.flatMap((name, i) => [name, family[i] ?? ''])]);
const cities = await known('VALUES ?t { wd:Q515 wd:Q1549591 wd:Q3957 wd:Q486972 wd:Q1637706 wd:Q174844 wd:Q200250 wd:Q15221242 } ?x wdt:P31 ?t; wdt:P17 wd:Q668 .', 40, 400);
const states = await known('VALUES ?t { wd:Q12443800 wd:Q467745 } ?x wdt:P31 ?t .', 20, 60);
const cricketers = await known('?x wdt:P27 wd:Q668; wdt:P106 wd:Q12299841 .', 10, 120);
const actors = await known('?x wdt:P27 wd:Q668; wdt:P106 wd:Q10800557 .', 30, 200);
const films = await known('?x wdt:P31 wd:Q11424; wdt:P495 wd:Q668 .', 20, 200);
const stars = list([...cricketers.flatMap((name, i) => [name, actors[i] ?? '']), ...actors.slice(cricketers.length)], { parts: true, least: 4 });

const groups = {
	names,
	places: [...new Set([...list(cities.slice(0, 60)), ...words(PLACES), ...list([...states, ...cities.slice(60)])])],
	famous: [...new Set([...words(FAMOUS), ...stars, ...list(films, { least: 5 })])].filter((word) => !names.includes(word)),
	words: [...new Set(words(WORDS))],
	passwords: words(PASSWORDS)
};
const lines = Object.entries(groups).map(([name, all]) => `\t${name}:\n\t\t'${all.join(' ')}'`);
console.log(`/**
 * Words that people in India use in passwords, the most common first. From Wikidata (CC0), except for \`words\`.
 * Made by tools/passwords/india-words.mjs on ${new Date().toISOString().slice(0, 10)}. Don't edit it by hand.
 */
export const INDIA_WORDS = {
${lines.join(',\n')}
};`);
console.error(Object.entries(groups).map(([name, all]) => `${name}: ${all.length}`).join(', '));
