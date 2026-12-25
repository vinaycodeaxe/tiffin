import { link } from '#lib/paths.js';
import { starterTask } from '#lib/recipes/tasks.js';
import { registry, starterRecipes, toolHref } from '#lib/registry.js';

/**
 * What visitors come to get done, each with the tools and starter recipes that do it. Add either by its
 * ID, four a goal at most; an unknown ID fails the build. Leave out Home's popular tools (FEATURED).
 */
const goals = [
	{
		id: 'form',
		title: 'Fill in a form',
		icon: 'clipboard-check',
		links: ['utility.application', 'image.passport', 'image.signature', 'image.name-date']
	},
	{
		id: 'study',
		title: 'Study',
		icon: 'graduation-cap',
		links: ['utility.flashcards', 'text.typing', 'calc.cgpa', 'text.handwriting']
	},
	{
		id: 'sell',
		title: 'Sell online',
		icon: 'store',
		links: ['product-photo-pack', 'image.remove-bg', 'utility.invoice', 'utility.qr']
	},
	{
		id: 'office',
		title: 'Office work',
		icon: 'briefcase-business',
		links: ['office.word-to-pdf', 'data.merge-sheets', 'office.compress', 'pdf.to-powerpoint']
	},
	{
		id: 'video',
		title: 'Make a video',
		icon: 'clapperboard',
		links: ['media.add-music', 'media.trim', 'auto-caption-video', 'media.record']
	},
	{
		id: 'code',
		title: 'Write code',
		icon: 'code-xml',
		links: ['dev.format', 'data.json-studio', 'dev.regex', 'dev.diff']
	}
];

export function goalLinks() {
	return goals.map((goal) => ({
		...goal,
		links: goal.links.map((id) => {
			const tool = registry.get(id);
			if (tool)
				return {
					title: tool.title,
					icon: tool.icon,
					category: tool.category,
					href: toolHref(tool)
				};
			const recipe = starterRecipes.find((r) => r.id === id);
			if (!recipe) throw new Error(`Unknown goal link: ${id}`);
			return {
				title: recipe.name,
				icon: starterTask(id).icon,
				category: undefined,
				href: link(`/recipes/${id}`)
			};
		})
	}));
}
export type Goal = ReturnType<typeof goalLinks>[number];
