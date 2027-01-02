import {
	methodFor,
	startSettings,
	type Settings,
	type Step
} from '@tiffin/tools/security/cipher/methods';

const step = (id: string, settings: Settings = {}): Step => ({
	id,
	settings: { ...startSettings(methodFor(id)), ...settings }
});

/** Messages to find out, from easy to hard. They're hidden only when somebody asks for one. */
export const samples: { text: string; steps: Step[] }[] = [
	{ text: 'The kettle sings when the guests are near.', steps: [step('caesar', { places: 7 })] },
	{
		text: 'Look under the third cup from the left.',
		steps: [step('caesar', { places: 13 }), step('base64')]
	},
	{
		text: 'We open the small door behind the shelf only when it rains, and only for those who know the name of the cat.',
		steps: [step('vigenere', { key: 'SAFFRON' })]
	},
	{ text: 'Meet me at the lighthouse at nine', steps: [step('morse')] },
	{
		text: 'Every evening the baker counts the stars above the harbour, writes the number on the door in white chalk, and wipes it off again before anybody wakes up and asks him what it means.',
		steps: [step('substitution')]
	}
];
