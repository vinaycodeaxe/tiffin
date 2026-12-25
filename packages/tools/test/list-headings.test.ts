import { describe, expect, it } from 'vitest';
import { guessColumns, looksHeaded } from '../src/lib/certificates';
import { readRows } from '../src/lib/list-table';

/** First rows that name the columns, each with a row that could stand below it. */
const headings = {
	offices: `Sr No,Employee Name,Department|1,Asha Verma,Sales
Sl. No.,Emp Code,Emp Name,Dept|1,E12,Asha Verma,Sales
Employee Code,Employee,Division,Award Category|E12,Asha Verma,Retail,Star
S No,Staff Name,Branch|1,Asha Verma,Pune
Name of Staff,Dept,Award|Asha Verma,Sales,Star
No.,Employee's Name,Award|1,Asha Verma,Star
Employee Name|Asha Verma
Team Members|Asha Verma
Nominee,Category|Asha Verma,Star
Staff Member,For|Asha Verma,Teamwork
Awarded to,Reason|Asha Verma,Teamwork
Intern Name,Start Date,End Date|Asha Verma,1 May 2026,30 June 2026
Serial No,Welder's Name,Skill|1,Asha Verma,Arc
EMP_NAME,EMP_ID|Asha Verma,12
EmployeeName,Department|Asha Verma,Sales`,
	schools: `S.No.,Name,Class|1,Asha,5
Roll No,Student Name,Class,Section|7,Asha Verma,5,A
Student's Name,Class & Section,Prize|Asha Verma,5A,First
Child's Name|Asha
Name of Child,Parent's Name,Phone|Asha Verma,Ravi Verma,9812345678
Kid’s Name,Level|Asha,2
Adm No,Name,Std,Div|112,Asha Verma,5,A
Admission No.,Student,Class,House|112,Asha Verma,5,Red
Class,Section,Roll No,Name of the Student|5,A,7,Asha Verma
Name of School,Name of Student,Event|St Mary,Asha Verma,Quiz
Winner,Class,Event|Asha Verma,5,Quiz
Child,For|Asha,Kindness
List of winners|Asha Verma
Participants|Asha Verma
Participant,Event|Asha Verma,Quiz
Rank,Name,Marks|1,Asha Verma,91
Name (in block letters),Class|ASHA VERMA,5
Name for certificate|Asha Verma
Name (English)|Asha Verma
Name - as per school records,Class|Asha Verma,5
Faculty,Dept|Asha Verma,CSE
Batch,Student Name,Rank|A1,Asha Verma,1
Vidyarthi ka naam,Kaksha|Asha,5`,
	'clubs, temples and societies': `Player,Team,Runs|Asha Verma,Blue,54
Chest No,Athlete's Name,Event,Timing|12,Asha Verma,100 m,12.5
Swimmer's Name,Stroke,Distance|Asha Verma,Back,50 m
Student Name,Belt,Kyu|Asha Verma,Green,6
Name of the Skater,Club,Category|Asha Verma,Star,U12
Devotee Name,Gotra,Nakshatra|Asha Verma,Kashyap,Rohini
Receipt No,Name of Devotee,Seva,Amount|12,Asha Verma,Archana,501
Flat No.,Owner Name,Contact No|101,Asha Verma,9812345678
Wing,Flat No,Resident Name|A,101,Asha Verma
Member,Post|Asha Verma,Secretary
Donor Name,Blood Group|Asha Verma,O+
Volunteer,Zone|Asha Verma,North`,
	'courses and webinars': `Timestamp,Email Address,Full Name (as you want it on the certificate),City|1/5/2026,a@x.in,Asha Verma,Pune
Name (Original Name),User Email,Join Time,Duration (Minutes)|Asha Verma,a@x.in,10:01,61
Last Name,First Name,Email Address|Verma,Asha,a@x.in
Attendee Name,Email|Asha Verma,a@x.in
Speaker,Topic,Session|Asha Verma,Solar cells,2
Author(s),Title of Paper,Paper ID|Asha Verma,Solar cells,12
Recipient,Course,Issue Date|Asha Verma,Excel,1 May 2026
Name and Surname,Email|Asha Verma,a@x.in
#,Name|1,Asha Verma
full_name,course_name|Asha Verma,Excel
What is your name?,Which class are you in?|Asha Verma,5
Name *,Email *|Asha Verma,a@x.in
S.No.,Trekker,Peak|1,Asha Verma,Rajgad`,
	Hindi: `क्र.सं.,नाम,कक्षा|1,प्रिया शर्मा,5
क्र.,सहयोगी कलाकार,नाटक|1,प्रिया शर्मा,अंधायुग
क्रम संख्या,कर्मचारी का नाम,विभाग|1,प्रिया शर्मा,लेखा
कर्मचारी का नाम|प्रिया शर्मा
प्रतिभागी का नाम,विद्यालय,प्रतियोगिता|प्रिया शर्मा,केंद्रीय विद्यालय,निबंध
प्रतिभागी,प्रतियोगिता|प्रिया शर्मा,निबंध
खिलाड़ी का नाम,टीम|प्रिया शर्मा,नीली
भक्त का नाम,गोत्र|प्रिया शर्मा,कश्यप
रसीद सं.,दानदाता का नाम,राशि|12,प्रिया शर्मा,501
छात्र/छात्रा का नाम (हिंदी में),कक्षा|प्रिया शर्मा,5
नाम छात्र,पिता का नाम|रवि कुमार,ओम कुमार
नाम / Name,कक्षा / Class|प्रिया शर्मा,5
क्र०सं०,नामः,ग्राम|1,प्रिया शर्मा,रामपुर
कृपया अपना पूरा नाम लिखें|प्रिया शर्मा`,
	Marathi: `अ.क्र.,विद्यार्थ्याचे नाव,इयत्ता|1,प्रिया पाटील,5
नाव,इयत्ता,तुकडी|प्रिया पाटील,5,अ
नाव|प्रिया पाटील
मुलांची नावे|रवि पाटील
अनु. क्र.,कर्मचाऱ्याचे नाव,विभाग|1,प्रिया पाटील,लेखा
सभासदाचे नाव,सदनिका क्र.|प्रिया पाटील,101
स्पर्धकाचे संपूर्ण नाव,स्पर्धा|प्रिया पाटील,निबंध
इयत्ता,विद्यार्थिनीचे नाव,बक्षीस|5,प्रिया पाटील,पहिले`,
	Bengali: `ক্রমিক নং,নাম,শ্রেণি|১,প্রিয়া দাস,৫
ছাত্র/ছাত্রীর নাম|প্রিয়া দাস
নামঃ,পদবি|প্রিয়া দাস,সচিব
কর্মচারীর নাম ও পদ|প্রিয়া দাস
শ্রেণি,রোল,অংশগ্রহণকারীর নাম|৫,৭,প্রিয়া দাস
ছাত্র,শ্রেণি|রবি দাস,৫`,
	Tamil: `வ.எண்,பெயர்,வகுப்பு|1,பிரியா குமார்,5
மாணவர் பெயர்|பிரியா குமார்
முழுப்பெயர்,துறை|பிரியா குமார்,கணக்கு
வகுப்பு,மாணவியின் பெயர்,பரிசு|5,பிரியா குமார்,முதல்
மாணவர்,வகுப்பு|பிரியா குமார்,5`,
	Telugu: `క్ర.సం.,పేరు,తరగతి|1,ప్రియ రెడ్డి,5
విద్యార్థి పేరు|ప్రియ రెడ్డి
పాల్గొనేవారి పేరు,పోటీ|ప్రియ రెడ్డి,పాట
భక్తుని పేరు,గోత్రం|ప్రియ రెడ్డి,కాశ్యప
విద్యార్థి,తరగతి|ప్రియ రెడ్డి,5`,
	Kannada: `ಕ್ರ.ಸಂ.,ಹೆಸರು,ತರಗತಿ|1,ಪ್ರಿಯಾ ಗೌಡ,5
ವಿದ್ಯಾರ್ಥಿಯ ಹೆಸರು|ಪ್ರಿಯಾ ಗೌಡ
ಉದ್ಯೋಗಿಯ ಹೆಸರು,ಇಲಾಖೆ|ಪ್ರಿಯಾ ಗೌಡ,ಲೆಕ್ಕ
ತರಗತಿ,ವಿದ್ಯಾರ್ಥಿನಿಯ ಹೆಸರು|5,ಪ್ರಿಯಾ ಗೌಡ`,
	Malayalam: `ക്ര.നം.,പേര്,ക്ലാസ്|1,പ്രിയ നായർ,5
കുട്ടിയുടെ പേര്|പ്രിയ നായർ
വിദ്യാര്‍ത്ഥിയുടെ പേര്,ക്ലാസ്സ്|പ്രിയ നായർ,5
ജീവനക്കാരന്റെ പേര്,തസ്തിക|രവി നായർ,ക്ലർക്ക്
വിദ്യാർത്ഥി,ക്ലാസ്|പ്രിയ നായർ,5`,
	Gujarati: `ક્રમ,નામ,ધોરણ|1,પ્રિયા પટેલ,5
વિદ્યાર્થીનું નામ|પ્રિયા પટેલ
સભ્યનું નામ,ગામ|પ્રિયા પટેલ,ધોળકા
ધોરણ,વિદ્યાર્થિનીનું નામ,ઇનામ|5,પ્રિયા પટેલ,પ્રથમ`,
	Punjabi: `ਲੜੀ ਨੰ.,ਨਾਂ,ਜਮਾਤ|1,ਪ੍ਰੀਤ ਕੌਰ,5
ਨਾਂ|ਪ੍ਰੀਤ ਕੌਰ
ਵਿਦਿਆਰਥੀ ਦਾ ਨਾਮ,ਜਮਾਤ|ਪ੍ਰੀਤ ਕੌਰ,5
ਖਿਡਾਰੀ ਦਾ ਨਾਂ,ਟੀਮ|ਪ੍ਰੀਤ ਕੌਰ,ਨੀਲੀ`,
	Odia: `କ୍ରମିକ ନଂ,ନାମ,ଶ୍ରେଣୀ|1,ପ୍ରିୟା ଦାସ,5
ଛାତ୍ରଙ୍କ ନାମ|ରବି ଦାସ
କର୍ମଚାରୀଙ୍କ ନାମ,ବିଭାଗ|ପ୍ରିୟା ଦାସ,ହିସାବ
ପିଲାର ନାମ,ବୟସ|ପ୍ରିୟା,6`,
	Urdu: `نمبر شمار,نام,جماعت|1,Asha,5
طالب علم کا نام|Asha
ملازم کا نام,شعبہ|Asha,Sales
طالب علم,جماعت|Asha,5`
};

/** Whole lists without headings, their rows between semicolons. The first person must get a certificate. */
const people = `Asha Naman; Ravi Kumar
Name Singh; Asha Verma
Name Singh,Participant; Asha Verma,Winner
Name Singh,Class 5; Asha Verma,Class 6
Grace Course; Asha Verma
Grace Course,Participant; Asha Verma,Winner
Participant Award; Merit Award
Asha Verma,Participant Award; Ravi Kumar,Winner Award
Asha Verma,Participant; Ravi Kumar,Winner
Asha Verma,Absent; Ravi,91; Priya,88
Asha Date; Ravi Kulkarni
Asha,Date; Ravi,Kulkarni
Julia,Child; Asha,Verma
Michael Winner; Asha Verma
Shirley Temple,First; Asha,Second
Mark; Grace; Joy
Grace,First Prize; Joy,2nd Prize; Mark,3rd Prize
Grace,No; Joy,2; Mark,3
Grace,No Prize; Joy,First Prize
Participant 1; Participant 2
Name 1; Name 2
Name: Asha Verma; Name: Ravi Kumar
Name of student Asha; Name of student Ravi
Name - Asha Verma; Name - Ravi Kumar
Student Name: Asha,Class: 5; Student Name: Ravi,Class: 6
Asha,Name the Place; Ravi,Quiz
Asha,Guess the Name; Ravi,Quiz
Guess the Name,Asha Verma; Quiz,Ravi Kumar
Asha,Hour of Code; Ravi,Level 2; Om,Level 3
Asha,Code Club; Ravi,Level 2; Om,Level 3
Asha,Mobile,First; Ravi,Canon 5D,Second; Om,Nikon D90,Third
Asha Verma,Student of the Year; Ravi,Best Student
Student of the Year,Asha Verma; Best Student,Ravi
Teacher,Asha Verma; Volunteer,Ravi Kumar
Winner,Asha Verma,School; ,Ravi Kumar,District
Winner (Asha Verma); Runner-up (Ravi Kumar)
Captain,Asha Verma; 1,Ravi Kumar; 2,Om Jain; 3,Priya Shah
Asha Verma,State,Gold; Ravi Kumar,District,Silver
Winner,School,Asha Verma; Second,College,Ravi Kumar
Asha Verma,Class Topper; Ravi Kumar,Rank 2; Om,Rank 3
Asha Verma,No email; Ravi Kumar,ravi@x.in; Om,om@x.in
Asha Verma,asha@x.in; Ravi Kumar,ravi@x.in
1,Asha Verma,Sales; 2,Ravi Kumar,Accounts
Teachers; Parents; Volunteers
Tithi; Rashi; Puja
Sat Naam; Ravi
S. N.,Bose; C. V.,Raman
Do Minh; Asha
गुरनाम सिंह; रवि
गुरनाम,प्रथम; रवि,द्वितीय
सत नाम सिंह; रवि
हरि नाम; रवि
नामदेव पाटील; रवि
नाम सिंह,छात्र; रवि,छात्र
तिथि,छात्रा; रवि,निबंध
विद्यार्थी,राशि; कुमार,रवि
विजेता; रवि; आशा
आशा,राम का नाम; रवि,गायन
आशा,कागज़ की नाव; रवि,गायन
प्रिया शर्मा,प्रथम क्रमांक; रवि,2 क्रमांक; ओम,3 क्रमांक
नाम: प्रिया शर्मा; नाम: रवि कुमार
ਸਤਨਾਮ ਸਿੰਘ; ਰਵੀ
ਨਾਮ ਸਿੰਘ; ਰਵੀ
ਉਮਰ,ਵਿਦਿਆਰਥੀ; ਰਵੀ,ਗਿੱਧਾ
এনামুল হক; রবি
হরিনাম দাস; রবি
તિથિ પટેલ,વિદ્યાર્થી; રવિ,વિદ્યાર્થી
பெயரன்; ரவி
పేరయ్య; రవి
കുട്ടി; രവി
ହରିନାମ ଦାସ; ରବି
ست نام سنگھ; Ravi
عمر,انعام; علی,اول
Nakshatra,Participant; Ravi,Winner`.split('\n');

describe('telling headings from a first person', () => {
	it.each(Object.entries(headings))('recognises the usual headings: %s', (_, lines) => {
		const missed = lines.split('\n').filter((line) => {
			const [head, below = ''] = line.split('|');
			// Three rows like that one, their numbers counting on.
			const rows = [head, ...[0, 1, 2].map((i) => below.replace(/[0-9]+/g, (n) => String(Number(n) + i)))];
			return !looksHeaded(readRows(rows.join('\n'), 'auto', 500));
		});
		expect(missed).toEqual([]);
	});

	it('never takes a person for headings, whatever they’re called and get an award for', () => {
		expect(people.filter((list) => looksHeaded(readRows(list.replaceAll('; ', '\n'), 'auto', 500)))).toEqual([]);
	});

	it('finds the name, award and date by what the headings say, or without any by what stands below', () => {
		// Neither the row number nor the class is what the certificate is for.
		expect(guessColumns(['S.No.', 'Name', 'Class'])).toEqual({ name: 'Name', award: undefined, date: undefined });
		expect(guessColumns(['School name', 'Student name', 'Prize money', 'Date of birth', 'Event name'])).toEqual({ name: 'Student name', award: 'Event name', date: undefined });
		expect(guessColumns(['क्र.', 'पिता का नाम', 'नाम', 'बक्षीस', 'दिनांक'])).toEqual({ name: 'नाम', award: 'बक्षीस', date: 'दिनांक' });
		const bare = ['Column 1', 'Column 2', 'Column 3'];
		expect(guessColumns(bare, [['1', 'Asha', 'Quiz'], ['2', 'Ravi', 'Song']])).toEqual({ name: 'Column 2', award: 'Column 3', date: undefined });
		expect(guessColumns(bare, [['Asha', '5A', 'a@x.in'], ['Ravi', '5B', 'b@x.in']])).toEqual({ name: 'Column 1', award: undefined, date: undefined });
	});

	it('makes certificates out to the person on the list, not to the award, the teacher or the school', () => {
		// The column with the names has a star.
		const lists = `*Recipient,Award Name,Date
			*Student,Class,Teacher Name
			*Participant,Competition Name,Position
			District Name,School Name,*Student Name
			S.No.,*Name and class,Class Teacher
			Roll No,Father's Name,*Name,Mother's Name
			Class Name,*Name of the student,Name of the school
			Coach,*Player's name,Team name
			*Cyclist's Name,KM,Club Name
			*Recipient,Certificate Name,Date
			Email,*Certificate Name,Date
			*Awarded to,Course name,Trainer
			Sr. No. ,*First Name,School/College Name
			*Name (as on certificate),Name of the event,Judge
			Department,*Employee,Manager Name
			*Teacher name,School name
			*School name,Prize
			विद्यालय का नाम,*छात्र का नाम,शिक्षक का नाम
			वडिलांचे नाव,*विद्यार्थ्याचे नाव,इयत्ता
			பள்ளியின் பெயர்,*மாணவர் பெயர்,பரிசு
			বিদ্যালয়ের নাম,*ছাত্রের নাম,শ্রেণি`.split('\n').map((line) => line.trim().split(','));
		const wrong = lists.filter((list) => `*${guessColumns(list.map((heading) => heading.replace('*', '')), []).name}` !== list.find((heading) => heading.startsWith('*')));
		expect(wrong).toEqual([]);
		const rows = [['Asha Verma (5A)', 'Quiz'], ['Ravi Kumar (5B)', 'Song']];
		expect(guessColumns(['Column 1', 'Column 2'], rows)).toEqual({ name: 'Column 1', award: 'Column 2', date: undefined });
		const classes = [['Class 5', 'Asha Verma', 'Quiz'], ['Class 6B', 'Ravi Kumar', 'Song']];
		expect(guessColumns(['Column 1', 'Column 2', 'Column 3'], classes)).toEqual({ name: 'Column 2', award: 'Column 3', date: undefined });
	});
});
