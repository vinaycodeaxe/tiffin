<script lang="ts">
	import { writeSettings } from '@tiffin/core';
	import TaskPlace from '#lib/run/TaskPlace.svelte';
	import { RecipeTask, sameRecipe, type Source } from './recipe-task.svelte.js';
	import RecipeRunner from './RecipeRunner.svelte';

	/** What a recipe runs in. It shows one task at a time, while others can be at work in the background. */
	let source: Source = $props();
	let place = $state<{ current(): RecipeTask }>();

	/** For the link to this page, as it is set now. */
	export const settings = () => {
		const task = place?.current();
		return task ? writeSettings(task.offered, task.chosen) : '';
	};
	/** For the recipe builder. */
	export const asSet = () => $state.snapshot(place?.current().tuned ?? source.recipe);
</script>

<TaskPlace
	bind:this={place}
	make={(like?: RecipeTask) => new RecipeTask({ ...source }, like)}
	fits={(task): task is RecipeTask => task instanceof RecipeTask && sameRecipe(task.source, source)}
>
	{#snippet children(task: RecipeTask, onanother: () => void)}
		<RecipeRunner {task} {onanother} />
	{/snippet}
</TaskPlace>
