<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { page } from '$app/state';
	import { writeSettings, type Params, type ToolMeta } from '@tiffin/core';
	import TaskPlace from '#lib/run/TaskPlace.svelte';
	import { ToolTask } from './tool-task.svelte.js';
	import TransformWorkspace from './TransformWorkspace.svelte';

	type Workspace = Omit<ComponentProps<typeof TransformWorkspace>, 'task' | 'onanother'>;
	/** A tool's workspace. It shows one task at a time, while others can be at work in the background. */
	let { tool, start, ...rest }: Workspace & { tool: ToolMeta; start?: Params } = $props();
	let place = $state<{ current(): ToolTask }>();

	/** For a link that opens the tool the way it is set now. */
	export const settings = () => (place ? writeSettings(tool, place.current().params) : '');
</script>

<TaskPlace
	bind:this={place}
	make={(like?: ToolTask) => new ToolTask(tool, start, like)}
	fits={(task): task is ToolTask =>
		// The page for another size is another place, so work goes on in the background when somebody moves on to it.
		task instanceof ToolTask &&
		task.tool.id === tool.id &&
		(!task.running || task.slug === page.params.slug)}
>
	{#snippet children(task: ToolTask, onanother: () => void)}
		<TransformWorkspace {task} {start} {onanother} {...rest} />
	{/snippet}
</TaskPlace>
