/**
 * Tasks as plain data with files in it, and back: what it takes to show them again after a refresh (keep.ts). It's apart
 * from the tasks themselves, as no page without one has to load it.
 */
import { resolveParams } from '@tiffin/core';
import type { Catalogue } from '#lib/catalogue.js';
import { RunState, type SavedRun } from '#lib/engine/run.svelte.js';
import type { RecipeTask } from '#lib/recipes/recipe-task.svelte.js';
import type { ToolTask } from '#lib/tool-ui/tool-task.svelte.js';
import { outlive, type Task } from './task.svelte.js';

export interface SavedTask {
	id: string;
	seen: boolean;
	saved: boolean;
	run: SavedRun;
	/** What only this kind has. */
	tool?: ReturnType<typeof saveTool>;
	recipe?: ReturnType<typeof saveRecipe>;
}

/** What it takes to bring it back. Nothing for samples, private tools, and where somebody has entered a password. */
export function save(task: Task): SavedTask | undefined {
	const { id, seen, saved, run } = task;
	if (task.sample || task.unshelved || run?.secret !== false) return;
	const about = { id, seen, saved, run: run.save() };
	const one = task as ToolTask | RecipeTask;
	if (!('tool' in one))
		return Object.values(one.secrets).some(Boolean)
			? undefined
			: { ...about, recipe: saveRecipe(one) };
	return one.tool.params.some(({ id, secret }) => secret && one.params[id])
		? undefined
		: { ...about, tool: saveTool(one) };
}

/** Fails if this version of Tiffin doesn't have the tool, or a setting of the recipe. */
export async function revive(from: SavedTask, crashed: boolean, found: Catalogue): Promise<Task> {
	const { id, seen, saved, tool, recipe } = from;
	const run = RunState.revive(from.run, crashed);
	return Object.assign(tool ? await reviveTool(tool, found) : await reviveRecipe(recipe!, found), {
		...{ id, seen, saved, run }
	});
}

function saveTool(task: ToolTask) {
	const { tool, slug, link, rejected, more, params, pasted, files, unchanged, ran } = task;
	// What it ran with is what is set now, or else something that isn't there any more.
	const before = unchanged ? undefined : ran;
	return { id: tool.id, slug, link, rejected, more, params, pasted, files, before };
}
async function reviveTool(from: ReturnType<typeof saveTool>, { registry }: Catalogue) {
	const { id, params, before, ...rest } = from;
	const tool = registry.require(id);
	const { ToolTask } = await import('#lib/tool-ui/tool-task.svelte.js');
	const task = Object.assign(
		outlive(() => new ToolTask(tool)),
		rest
	);
	// A setting can be new, or have lost the choice that was made.
	task.params = { ...params, ...resolveParams(tool.params, params) };
	task.began(before?.files ?? task.inputs, before?.params ?? JSON.stringify(task.params));
	return task;
}

function saveRecipe(task: RecipeTask) {
	const { info, ...source } = task.source;
	const { link, chosen, rejected, files, given, ran, savedAs } = task;
	const { entries, reports, checks, photos, scanChecked, zipRequested } = task;
	return {
		// What Tiffin knows about the recipe can change with the next version.
		source: { ...source, choices: info.steps.map(({ choices }) => choices.map(({ id }) => id)) },
		...{ link, chosen, rejected, files, given, ran, savedAs },
		...{ entries, reports, checks, photos, scanChecked, zipRequested }
	};
}
async function reviveRecipe(from: ReturnType<typeof saveRecipe>, { recipeInfo }: Catalogue) {
	const { source, chosen, ...rest } = from;
	const { choices, ...known } = source;
	const info = recipeInfo(known.recipe, choices);
	const { RecipeTask } = await import('#lib/recipes/recipe-task.svelte.js');
	const task = Object.assign(
		outlive(() => new RecipeTask({ ...known, info })),
		rest
	);
	task.chosen = { ...task.chosen, ...chosen };
	return task;
}
