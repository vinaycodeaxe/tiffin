export const scenes = [
	{
		title: 'Share an event screenshot',
		task: 'The neighbourhood club wants to post this public event. Mark the details that identify the signed-in member.',
		hint: 'Look beyond the event itself. Who is signed in, and where do reminders go?',
		fields: [
			{ name: 'Signed in as', values: ['Mira Cloud'], hide: true, why: 'The profile name identifies the member.' },
			{ name: 'Public event', values: ['Paper lantern workshop'], hide: false, why: 'The workshop title is public.' },
			{ name: 'Starts', values: ['Saturday, 11:00'], hide: false, why: 'Everyone needs the public start time.' },
			{ name: 'Reminders', values: ['mira@example.invalid'], hide: true, why: 'A personal email address lets others contact the member.' }
		]
	},
	{
		title: 'Trim a volunteer spreadsheet',
		task: 'Only the public booths and their opening times belong on the fair noticeboard. Mark the columns to leave out.',
		hint: 'Which columns would let a stranger call someone or find out where they live?',
		fields: [
			{ name: 'Booth', values: ['Prints', 'Plants'], hide: false, why: 'These are the public booth names.' },
			{ name: 'Phone', values: ['555-0102', '555-0115'], hide: true, why: 'The volunteers did not agree to publish their personal numbers.' },
			{ name: 'Home', values: ['6 Kite Row', '9 Petal Way'], hide: true, why: 'Home addresses are not fair locations.' },
			{ name: 'Opens', values: ['09:00', '10:00'], hide: false, why: 'Opening times are part of the public schedule.' }
		]
	}
];

export function grade(fields: { hide: boolean }[], selected: number[]) {
	let points = 0;
	const feedback = fields.map(({ hide }, i) => {
		const picked = selected.includes(i);
		if (picked) points += hide ? 1 : -1;
		return picked === hide ? 'Correct' : hide ? 'Missed' : 'Can stay';
	});
	return { points: Math.max(0, points), feedback };
}
