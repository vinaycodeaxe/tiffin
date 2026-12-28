import type { ToolMeta } from '@tiffin/core';
import { defineTool } from '../lib/util';

/** Shared shape: interactive studios with no file input that work offline. */
const studio = (): Pick<ToolMeta, 'kind' | 'accepts' | 'produces' | 'batch' | 'env' | 'offlineReady' | 'params'> => ({
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	offlineReady: true,
	params: []
});

export const age = defineTool({
	...studio(),
	id: 'calc.age',
	version: 1,
	title: 'Age calculator',
	summary: 'Exact age in years, months and days — on any date, with exam age-limit checks.',
	category: 'calculator',
	keywords: ['age', 'date of birth', 'dob', 'birthday', 'how old', 'age as on date', 'eligibility', 'exam age limit', 'days between dates'],
	icon: 'cake',
	ui: 'calc-age',
	seo: {
		title: 'Age calculator — exact age in years, months and days',
		answer: 'Find your exact age in years, months and days on any date — such as the cut-off date of an exam or job form — plus total days, your next birthday and the weekday you were born.',
		steps: ['Enter your date of birth.', 'Change “Age on” to the cut-off date if a form asks for age as on a date.', 'Optionally add the minimum and maximum age to check eligibility.'],
		limits: ['If you were born on 29 February, your birthday counts as 28 February in non-leap years.'],
		faq: [
			{ q: 'How is “age as on” a date calculated?', a: 'Completed years, then completed months, then the remaining days — the method used on application forms and certificates.' },
			{ q: 'What does a 21–32 years age limit mean?', a: 'At least 21 completed years and not more than 32 completed years on the cut-off date. The calculator shows the range of birth dates that qualify.' }
		]
	}
});

export const emi = defineTool({
	...studio(),
	id: 'calc.emi',
	version: 1,
	title: 'EMI calculator',
	summary: 'Loan EMI, total interest and a full amortisation schedule — with prepayments.',
	category: 'calculator',
	keywords: ['emi', 'loan', 'home loan', 'car loan', 'personal loan', 'interest', 'amortization', 'amortisation schedule', 'prepayment', 'mortgage'],
	icon: 'landmark',
	ui: 'calc-emi',
	seo: {
		title: 'EMI calculator — home, car and personal loan schedule',
		answer: 'Work out the monthly EMI for a home, car or personal loan, see how much interest you will pay, and test prepayments — with a month-by-month schedule you can export to CSV or PDF.',
		steps: ['Enter the loan amount, interest rate and tenure.', 'Add a part-payment or a monthly extra to see the interest and months saved.', 'Export the schedule as CSV or PDF, or copy a link to these numbers.'],
		limits: ['Uses the reducing-balance method most banks use; your lender’s rounding may differ by a few rupees.'],
		faq: [{ q: 'Should a prepayment reduce my EMI or my tenure?', a: 'Reducing the tenure (keeping the EMI) saves more interest. Switch between the two to compare.' }]
	}
});

export const gst = defineTool({
	...studio(),
	id: 'calc.gst',
	version: 1,
	title: 'GST calculator',
	summary: 'Add or remove GST, split CGST/SGST or IGST, and total several items.',
	category: 'calculator',
	keywords: ['gst', 'goods and services tax', 'cgst', 'sgst', 'igst', 'gst inclusive', 'reverse gst', 'tax invoice', 'india tax', '18%', 'hsn'],
	icon: 'receipt-indian-rupee',
	ui: 'calc-gst',
	seo: {
		title: 'GST calculator — add or remove GST, with CGST and SGST',
		answer: 'Add GST to a price or take it out of a GST-inclusive amount at 5%, 18%, 40%, 3% or any rate, with the CGST + SGST or IGST split and a multi-item tax summary.',
		steps: ['Enter an amount and pick the rate.', 'Choose whether the amount excludes or includes GST, and whether the supply is within your state.', 'Add more items for an invoice-style summary, then copy, print or export it.'],
		limits: ['Since 22 September 2025 the main slabs are 5%, 18% and 40%; the older 12% and 28% rates remain available for past invoices.'],
		faq: [{ q: 'When do I charge CGST + SGST and when IGST?', a: 'Within the same state or union territory, GST is split equally into CGST and SGST/UTGST. Between states (and on imports), the full amount is IGST.' }]
	}
});

export const percentage = defineTool({
	...studio(),
	id: 'calc.percentage',
	version: 1,
	title: 'Percentage calculator',
	summary: 'Calculate percentages, compare two values or reverse a discount.',
	category: 'calculator',
	keywords: ['percent', 'percentage', 'percent change', 'percentage increase', 'discount', 'marks percentage', 'reverse percentage', 'what percent'],
	icon: 'percent',
	ui: 'calc-percentage',
	seo: {
		title: 'Percentage calculator — find the original price',
		answer: 'Use the reverse percentage calculator to find a price before tax or a discount. You can also find a percentage of a number or the change between two values.',
		steps: ['Pick the question you have.', 'Type the two numbers — the answer updates as you type.', 'Copy the result, or share a link with the numbers filled in.']
	}
});

export const cgpa = defineTool({
	...studio(),
	id: 'calc.cgpa',
	version: 1,
	title: 'CGPA calculator',
	summary: 'SGPA and CGPA from credits and grades, a percentage by your own rule and a target planner.',
	category: 'calculator',
	keywords: ['cgpa to percentage', 'sgpa calculator', 'sgpa to cgpa', 'gpa calculator', 'grade point average', 'semester grades', 'credits', 'grade points', 'university marks'],
	icon: 'graduation-cap',
	ui: 'calc-cgpa',
	maxFiles: 0,
	temporary: true,
	seo: {
		title: 'CGPA to percentage and SGPA calculator',
		answer: 'Enter credits and grades to get the SGPA for each semester and your overall CGPA, or start from a CGPA you already have. Convert it with your university’s percentage rule and find the SGPA you need to reach a target.',
		steps: ['Check the grade scale and change it to match your university’s.', 'Add each subject’s credits and grade, or enter an SGPA or CGPA you already have.', 'Enter your university’s percentage rule, then a target CGPA to plan the credits ahead.'],
		limits: ['The scale starts with the grades the UGC suggests. Your university may use others, or leave out failed subjects.', 'There’s no single rule for turning CGPA into a percentage. Use the one your university publishes.', 'This is a calculation from what you enter, not an official result.']
	}
});

export const attendance = defineTool({
	...studio(),
	id: 'calc.attendance',
	version: 1,
	title: 'Attendance calculator',
	summary: 'Attendance for each subject, and how many classes you can miss or must attend.',
	category: 'calculator',
	keywords: ['75 attendance calculator', '75 percent attendance', 'attendance percentage', 'bunk calculator', 'classes i can miss', 'classes to attend', 'short attendance', 'college attendance', 'lectures'],
	icon: 'calendar-check',
	ui: 'calc-attendance',
	maxFiles: 0,
	temporary: true,
	seo: {
		title: '75% attendance calculator — classes you can miss',
		answer: 'Enter the classes held and attended to see your attendance. Find out how many you can still miss, or how many you must attend, to reach 75% or another target.',
		steps: ['Set your target. It starts at 75%.', 'Enter the classes attended and held for each subject. Add the classes left if you know them.', 'Read what each subject needs, and your attendance across all of them.'],
		limits: ['Colleges can treat leave, late arrival and practicals differently. Check how yours counts them.', 'Up to 20 subjects. Nothing is saved when you leave.']
	}
});

export const numberWords = defineTool({
	...studio(),
	id: 'calc.number-words',
	version: 1,
	title: 'Number to words',
	summary: 'Write numbers in English or Hindi words, with lakh and crore, currency or cheque wording.',
	category: 'calculator',
	keywords: ['number to words converter', 'amount in words', 'rupees in words', 'cheque amount in words', 'number in words', 'number to words in hindi', 'lakh crore in words', 'digits to words', 'numbers to text', 'spell number'],
	icon: 'whole-word',
	ui: 'calc-number-words',
	produces: ['text/csv'],
	maxFiles: 0,
	temporary: true,
	seo: {
		title: 'Number to words converter — rupees in lakh and crore',
		answer: 'Turn a number into words in English or Hindi. Choose lakh and crore or million and billion, and write it as a plain number, a currency amount or a cheque line. Convert a whole list at once.',
		steps: ['Type a number, or paste a list with one number on each line.', 'Choose the language, number system and wording.', 'Copy the words, or save a list as a CSV file.'],
		limits: ['Up to 18 digits before the decimal point and 500 numbers at a time.', 'Money amounts take up to two decimal places and are never rounded.', 'Hindi words use the Central Hindi Directorate’s standard spellings. Check your bank’s wording before you write a cheque.']
	}
});

export const statistics = defineTool({
	...studio(),
	id: 'calc.statistics',
	version: 1,
	title: 'Statistics calculator',
	summary: 'Mean, median, percentiles and spread for a list or table column, with optional weights.',
	category: 'calculator',
	keywords: ['average', 'weighted mean', 'standard deviation', 'variance', 'quartiles', 'descriptive statistics', 'csv stats', 'sum', 'range'],
	icon: 'sigma',
	ui: 'calc-statistics',
	accepts: ['text/plain', 'text/csv', 'text/tab-separated-values'],
	maxFiles: 1,
	temporary: true,
	seo: {
		title: 'Mean, median and standard deviation calculator',
		answer: 'Calculate descriptive statistics for a list of numbers or a CSV or TSV column. Compare sample and population variance, check exclusions and add weights.',
		steps: ['Enter a number list or open a table with headings.', 'Choose a column and optional weights.', 'Review excluded entries, percentiles and both measures of spread.'],
		limits: ['Weights describe relative importance, not repeat counts. Sample variance needs at least two included values.']
	}
});

export const billSplitter = defineTool({
	...studio(),
	id: 'calc.bill-splitter',
	version: 1,
	title: 'Bill splitter',
	summary: 'Divide a bill, tax and tip equally or by custom shares, down to the last cent or yen.',
	category: 'calculator',
	keywords: ['split bill', 'split check', 'restaurant bill', 'tip calculator', 'share expenses', 'split money', 'dinner'],
	icon: 'users-round',
	ui: 'calc-bill',
	maxFiles: 0,
	temporary: true,
	seo: {
		title: 'Split a restaurant bill with tax and tip — bill splitter',
		answer: 'Split a bill between 2 and 30 people. Each share includes tax and tip, and the rounded amounts add up to the original total in your currency.',
		steps: ['Choose a currency and enter the subtotal, tax and tip amounts.', 'Choose the number of people and equal or custom shares.', 'Check the breakdown and total for each person.']
	}
});

export const sip = defineTool({
	...studio(),
	id: 'calc.sip',
	version: 1,
	title: 'SIP calculator',
	summary: 'SIP, step-up SIP and lump-sum returns with a year-by-year growth chart.',
	category: 'calculator',
	keywords: ['sip', 'mutual fund', 'step up sip', 'lumpsum', 'lump sum', 'returns', 'investment', 'compound interest', 'future value', 'wealth'],
	icon: 'sprout',
	ui: 'calc-sip',
	seo: {
		title: 'SIP calculator — monthly, step-up and lump-sum returns',
		answer: 'Estimate what a monthly SIP, a yearly step-up SIP or a one-time lump sum could grow to, with the amount invested, estimated returns and an accessible year-by-year chart.',
		steps: ['Choose SIP, step-up SIP or lump sum.', 'Enter the amount, expected yearly return and period.', 'Read the projection and the year-by-year table; optionally adjust for inflation.'],
		limits: ['Returns are assumed constant; real market returns vary and are not guaranteed.']
	}
});

export const units = defineTool({
	...studio(),
	id: 'calc.units',
	version: 2,
	title: 'Unit converter',
	summary: 'Length, weight, area, temperature, data and more — plus lakh/crore ↔ million and Roman numerals.',
	category: 'calculator',
	keywords: ['unit converter', 'convert', 'volume', 'speed', 'bytes', 'data size', 'cm to inch', 'kg to lb', 'celsius to fahrenheit', 'acre', 'gaj', 'tola', 'mb to gb', 'lakh', 'crore', 'million', 'number in words', 'roman numerals', 'roman to decimal', 'number to roman', 'ordinal numbers', 'number formats'],
	icon: 'ruler',
	ui: 'calc-units',
	seo: {
		title: 'Unit converter — length, weight, area, lakh to million',
		answer: 'Convert length, weight, temperature, area, volume, speed, data size, time, energy and pressure — including tola, gaj, guntha and cent — and switch numbers between lakh/crore and million/billion, in words too.',
		steps: ['Pick a kind of unit.', 'Type a value and choose the units — every other unit is listed too.', 'Use “Numbers” for lakh/crore conversions and amounts in words, or “Roman & ordinals” for numbers from 1 to 3999.']
	}
});

const local = () => ({ ...studio(), version: 1, temporary: true, maxFiles: 0 } as const);

export const duration = defineTool({
	...local(),
	id: 'calc.duration',
	title: 'Duration calculator',
	summary: 'Add or subtract elapsed hours, minutes, seconds and fractions, even past 24 hours.',
	category: 'calculator',
	keywords: ['add time', 'subtract time', 'time calculator', 'sum durations', 'total hours', 'time sheet', 'milliseconds', 'ISO 8601 duration', 'duration calculation'],
	icon: 'clock',
	ui: 'calc-duration',
	produces: ['text/plain'],
	seo: {
		title: 'Duration calculator — add or subtract hours and minutes',
		answer: 'Add elapsed times and subtract breaks. See the total in hours, minutes and seconds, even beyond 24 hours. Copy or save the ISO 8601 duration.',
		steps: ['Enter a duration per line or join them with + and −.', 'Use a minus sign to deduct a break.', 'Check the total in hours or seconds and export it if needed.'],
		limits: ['A day is exactly 24 hours here. Use the timestamp converter for calendar dates and time zones.']
	}
});

export const draw = defineTool({
	...local(),
	id: 'utility.draw',
	title: 'Random draw',
	summary: 'Pick numbers or names, shuffle a list, roll dice or flip a coin.',
	category: 'utility',
	keywords: ['random number generator', 'random picker', 'pick a winner', 'raffle', 'sample without replacement', 'random list', 'shuffle list', 'dice roller', 'coin toss', 'coin flip', 'random decimal', 'random integer', 'leading zeros'],
	icon: 'dices',
	ui: 'draw',
	seo: {
		title: 'Random number generator — also dice, coin flip and names',
		answer: 'Draw random numbers in an inclusive range or sample entries from a list. Choose whether picks can repeat, or shuffle the whole list.',
		steps: ['Choose numbers, list, shuffle, dice or coin.', 'Set the number of picks and options for that draw.', 'Press Pick at random, Shuffle, Roll or Flip to generate a fresh result locally.'],
		limits: ['Up to 1000 results per draw. Nothing is saved when you leave.']
	}
});

export const wheel = defineTool({
	...local(),
	id: 'utility.wheel',
	title: 'Spin the wheel',
	summary: 'Spin a wheel of names for a fair pick. Give entries more chances or take winners off.',
	category: 'utility',
	keywords: ['wheel of names', 'spinner wheel', 'random name picker', 'name wheel', 'prize wheel', 'wheel spinner', 'classroom name picker', 'student picker', 'decision wheel', 'weighted random', 'raffle wheel', 'lucky draw'],
	icon: 'loader-pinwheel',
	ui: 'wheel',
	seo: {
		title: 'Spin the wheel — wheel of names, random name picker',
		lead: 'Enter names, spin and see who is picked. The winner is drawn fairly before the wheel moves.',
		answer: 'Spin a wheel of names or choices and get a fair winner. Give some entries more chances, take winners off between rounds, and use the large view for a class or an audience.',
		steps: ['Type one name or choice per line. Sample names are there to try.', 'Choose whether some entries get more chances, and whether winners leave the wheel.', 'Press Spin. Use Large view to fill the screen.'],
		limits: ['Up to 200 entries, each with 1 to 1000 chances. Names and winners are cleared when you leave.'],
		faq: [
			{ q: 'Is the wheel fair?', a: 'Yes. The winner is drawn with your browser’s secure random numbers before the wheel moves. Every chance is equally likely, so an entry with 3 chances is picked three times as often as an entry with 1.' },
			{ q: 'Can I turn the animation off?', a: 'Yes. If your device is set to reduce motion, the result appears without a spin. You can also press Show the result while the wheel is turning.' }
		]
	}
});

export const land = defineTool({
	...local(),
	id: 'calc.land',
	title: 'Land area converter',
	summary: 'Convert bigha, katha, guntha, kanal, cent and acre with the size used in your state.',
	category: 'calculator',
	keywords: ['bigha to acre', 'bigha', 'biswa', 'katha', 'kattha', 'dhur', 'guntha to acre', 'gunta', 'cent to acre', 'decimal land', 'dismil', 'kanal to marla', 'marla to square feet', 'ground to square feet', 'ankanam', 'vigha', 'nali', 'hectare to bigha', 'plot size', 'land measurement'],
	icon: 'land-plot',
	ui: 'calc-land',
	produces: ['text/plain'],
	seo: {
		title: 'Bigha to acre — land area converter by state',
		answer: 'Convert land between bigha, biswa, katha, guntha, cent, kanal, marla, acres and square feet. Choose a state, check the square feet used for one unit, and change it to match your land record.',
		steps: ['Choose your state, and the local size if there’s more than one.', 'Compare the square feet shown with your land record or survey office, and edit it if theirs differs.', 'Enter an area to see it in every unit. The copied result says which size it used.'],
		limits: ['This isn’t an official conversion. A bigha or katha has no single size, and it can differ between districts and even villages. The land record decides.', 'Starting sizes are the ones quoted most often. Assam’s bigha, Gujarat’s guntha and Haryana’s kanal come from the Government of India’s Glossary of Revenue Terms, and Tripura’s kani from its land records department.'],
		faq: [{ q: 'How many acres is one bigha?', a: 'It depends on the place. In Uttar Pradesh a pucca bigha is usually 27,225 square feet, which is 0.625 acre. A small bigha in the west of the state is about 6,806 square feet, or 0.156 acre.' }]
	}
});

export const paintTiles = defineTool({
	...local(),
	id: 'calc.paint-tiles',
	title: 'Paint and tile estimator',
	summary: 'Work out cans of paint or boxes of tiles for a room, with doors, windows and waste.',
	category: 'calculator',
	keywords: ['paint calculator', 'tile calculator', 'how much paint', 'how many tiles', 'wall area', 'floor tiles', 'paint coverage', 'tile boxes', 'wastage', 'painting cost', 'flooring'],
	icon: 'paint-roller',
	ui: 'calc-paint-tiles',
	produces: ['text/plain'],
	seo: {
		title: 'Paint and tile calculator — cans, boxes and cost',
		answer: 'Add up walls or floors, take off doors and windows, and see how many cans of paint or boxes of tiles to buy. Include coats, extra for waste and the price, in feet or metres.',
		steps: ['Enter each wall or floor, then the doors and windows to take off.', 'For paint, enter the coverage printed on the can. For tiles, enter the tile and box size.', 'Read the number of cans or boxes, what’s left over and the cost.'],
		limits: ['An estimate. New, rough or dark walls need more paint.', 'Tiles are counted by area. It doesn’t plan the layout or take off grout gaps.'],
		faq: [{ q: 'How much extra should I buy?', a: 'Ten percent is common for straight tile layouts and paint. Diagonal layouts and rooms with many corners often need 15% or more. A few spare tiles from the same batch help with later repairs.' }]
	}
});

export const fractions = defineTool({
	...local(),
	id: 'calc.fractions',
	title: 'Fractions & proportions',
	summary: 'Simplify fractions, calculate with exact ratios or solve for a missing term.',
	category: 'calculator',
	keywords: ['fractions and proportions', 'fraction calculator', 'simplify fractions', 'reduce fractions', 'add fractions', 'subtract fractions', 'ratio calculator', 'cross multiply', 'rule of three', 'decimal to fraction'],
	icon: 'divide',
	ui: 'calc-fractions',
	seo: {
		title: 'Fraction calculator — simplify, add and solve ratios',
		answer: 'Reduce and combine fractions without decimal rounding, or find the missing value in an equal pair of ratios.',
		steps: ['Select an operation.', 'Enter signed fractions, whole numbers or decimals.', 'For a proportion, leave one term blank.'],
		limits: ['Denominators must be non-zero. A proportion with zeros may have no unique answer.']
	}
});

export const integers = defineTool({
	...local(),
	id: 'calc.integers',
	title: 'Integer properties',
	summary: 'Check primes, find prime factors and compare two integers by GCD and LCM.',
	category: 'calculator',
	keywords: ['prime number checker', 'is prime', 'prime factorization', 'prime factorisation', 'factor calculator', 'greatest common divisor', 'highest common factor', 'least common multiple', 'gcd', 'lcm', 'hcf'],
	icon: 'hash',
	ui: 'calc-integers',
	seo: {
		title: 'Prime factorization, GCD and LCM calculator',
		answer: 'Factor whole numbers up to one trillion in magnitude and find the greatest common divisor and least common multiple of a pair.',
		steps: ['Enter a signed integer.', 'Add a second number to compare.', 'Check the prime factors and common values.']
	}
});

export const quadratic = defineTool({
	...local(),
	id: 'calc.quadratic',
	title: 'Quadratic solver',
	summary: 'Find real, repeated or complex roots and recognise linear or constant equations.',
	category: 'calculator',
	keywords: ['quadratic formula', 'quadratic equation calculator', 'polynomial roots', 'solve for x', 'linear equation', 'complex roots'],
	icon: 'square-function',
	ui: 'calc-quadratic',
	seo: {
		title: 'Quadratic equation solver — real and complex roots',
		answer: 'Solve ax² + bx + c = 0 and see whether there are two real roots, one repeated root or a complex conjugate pair.',
		steps: ['Move all terms to the left.', 'Enter the coefficients including any zeros.', 'Read the equation type and its solutions.']
	}
});

export const timer = defineTool({
	...local(),
	id: 'utility.timer',
	title: 'Timer & stopwatch',
	summary: 'Time laps, count down or alternate focus and rest rounds in this tab.',
	category: 'utility',
	keywords: ['countdown timer', 'stopwatch', 'elapsed time', 'pomodoro', 'focus timer', 'study timer', 'interval timer', 'lap timer', 'break timer'],
	icon: 'timer',
	ui: 'timer',
	seo: {
		title: 'Online stopwatch and countdown timer, with focus rounds',
		answer: 'Use one silent clock for elapsed time, a countdown or timed focus and rest intervals. No alerts or device permissions are needed.',
		steps: ['Choose the clock and any intervals.', 'Press Start, then pause or resume as needed.', 'Use Lap on the stopwatch or Reset to clear this session.'],
		limits: ['Keep this tab open. A browser or sleeping device may suspend the clock. This is not a background alarm.']
	}
});

export const electricity = defineTool({
	...local(),
	id: 'calc.electricity',
	title: 'Electricity cost planner',
	summary: 'Compare appliance use in kWh and estimate charges with a separate fixed fee.',
	category: 'calculator',
	keywords: ['electricity bill calculator', 'power consumption', 'appliance cost', 'energy cost', 'watt to kwh', 'units per month', 'tariff'],
	icon: 'zap',
	ui: 'calc-usage',
	mode: 'electricity',
	seo: {
		title: 'Electricity cost calculator — appliance watts to kWh',
		answer: 'Estimate the electricity used by each appliance from its wattage and daily hours. Apply your own flat price per kWh and a single fixed charge.',
		steps: ['Enter the days, tariff and any fixed fee for the period.', 'Add each appliance and its daily run time.', 'Compare energy, usage charges and the total.'],
		limits: ['This estimate assumes constant power and one tariff, without tiers or separate taxes.']
	}
});

export const fuel = defineTool({
	...local(),
	id: 'calc.fuel',
	title: 'Trip fuel budget',
	summary: 'Total kilometres, litres and fuel cost for a trip with different rates along the way.',
	category: 'calculator',
	keywords: ['fuel cost calculator', 'petrol cost', 'diesel cost', 'road trip', 'mileage calculator', 'km per litre', 'gas budget', 'travel cost'],
	icon: 'fuel',
	ui: 'calc-usage',
	mode: 'fuel',
	seo: {
		title: 'Fuel cost calculator for a trip — km per litre',
		answer: 'Budget for each segment of a trip using the distance, your expected kilometres per litre and the local price per litre.',
		steps: ['Enter the first segment’s distance, efficiency and fuel price.', 'Add further segments where the price or mileage changes.', 'Review the total fuel and cost in one currency.'],
		limits: ['Prices and efficiency come from you. No location, route lookup or currency conversion is used.']
	}
});

export const pace = defineTool({
	...local(),
	id: 'calc.pace',
	title: 'Pace & split planner',
	summary: 'Turn distance and elapsed time into pace and an even split table, including the last part.',
	category: 'calculator',
	keywords: ['pace calculator', 'running pace', 'split times', 'lap times', 'minutes per km', 'mile pace', '5k', 'marathon splits'],
	icon: 'footprints',
	ui: 'calc-pace',
	seo: {
		title: 'Running pace calculator with split times',
		answer: 'Use your own distance and elapsed time to work out average pace per kilometre or mile and cumulative times at each split.',
		steps: ['Choose kilometres or miles.', 'Enter the full distance, elapsed time and split distance.', 'Read individual and cumulative times, including any shorter last split.'],
		limits: ['Assumes an even pace, not a prediction. Up to 500 splits.']
	}
});

export const scientific = defineTool({
	...local(),
	id: 'calc.scientific',
	title: 'Scientific calculator',
	summary: 'Evaluate powers, roots, logs, factorials, modulo and trigonometry in degrees or radians.',
	category: 'calculator',
	keywords: ['math calculator', 'maths calculator', 'expression calculator', 'square root', 'exponent', 'logarithm', 'factorial', 'modulo', 'trigonometry', 'sine', 'cosine', 'tangent'],
	icon: 'calculator',
	ui: 'calc-scientific',
	seo: {
		title: 'Scientific calculator — logs, roots and trigonometry',
		answer: 'Calculate real-valued expressions with parentheses and standard operator precedence, using a keypad or your keyboard.',
		steps: ['Set the angle unit and significant digits.', 'Type a calculation or insert functions from the keypad.', 'Use parentheses around arguments and * for multiplication.'],
		limits: ['Results use floating-point arithmetic. Use Fractions & proportions for exact rational answers.']
	}
});
