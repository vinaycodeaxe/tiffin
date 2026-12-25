/** A short list with a long name, two scripts and a missing award, to show how each one prints. */
export const exampleList = [
	['Name', 'Award', 'Date'],
	['Asha Verma', 'first place in the science quiz', '14 November 2026'],
	['प्रिया क्षत्रिय', 'the best handwriting in Class 5', '14 November 2026'],
	['Mohammed Faizan Ansari', 'reaching the spelling bee final', '14 November 2026'],
	[
		'Venkatanarasimharajuvaripeta Subrahmanyeswara Rao',
		'outstanding work in the inter-school mathematics exhibition',
		'14 November 2026'
	],
	['தமிழ்ச்செல்வி முருகன்', '', '14 November 2026']
]
	.map((row) => row.join('\t'))
	.join('\n');
