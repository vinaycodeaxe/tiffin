<script lang="ts">
	import { ToolError } from '@tiffin/core';
	import { codeBytes, drawSnapshot } from '@tiffin/tools/lib/code-snapshot';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import CanvasDownload from './CanvasDownload.svelte';
	import TextSource from './TextSource.svelte';
	import type { Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	let code = $state('');
	let palette = $state<'dark' | 'light'>('dark');
	let lineNumbers = $state(true);
	let wrap = $state(true);
	let canvas = $state<HTMLCanvasElement>();
	let size = $state<ReturnType<typeof drawSnapshot>>();
	let error = $state('');

	function restore(saved: SafeSettings) {
		palette = saved.palette ?? palette;
		lineNumbers = saved.lineNumbers ?? lineNumbers;
		wrap = saved.wrap ?? wrap;
	}

	$effect(() => {
		const target = canvas;
		const input = code;
		const settings = { palette, lineNumbers, wrap };
		size = undefined;
		error = '';
		if (!target || !input) return;
		const timer = setTimeout(() => {
			try {
				const g = target.getContext('2d');
				if (!g) throw new ToolError('This browser cannot create a preview canvas.');
				size = drawSnapshot(g, input, settings);
			} catch (e) {
				error =
					e instanceof ToolError
						? e.message
						: 'Could not draw this snapshot. Try a shorter snippet.';
			}
		}, 70);
		return () => {
			clearTimeout(timer);
			target.width = target.height = 0;
		};
	});
</script>

<Workspace>
	<div class="pair">
		<section class="card panel" aria-label="Snapshot settings">
			<h2>Snippet</h2>
			<TextSource
				{takeFiles}
				{accept}
				value={code}
				onvalue={(text: string) => (code = text)}
				label="Source code"
				maxBytes={codeBytes}
			/>
			<p class="hint">
				Plain text only. No execution or link loading. Tabs render as four spaces in a local
				monospace font.
			</p>
			<div class="row between">
				<Segmented
					label="Colour scheme"
					bind:value={palette}
					options={[
						{ value: 'dark', label: 'Dark' },
						{ value: 'light', label: 'Light' }
					]}
				/>
				<label class="check">
					<input type="checkbox" bind:checked={lineNumbers} /> Line numbers
				</label>
				<label class="check"><input type="checkbox" bind:checked={wrap} /> Wrap long lines</label>
			</div>
			<ToolSettings
				tool="dev.code-snapshot"
				label="the colour scheme, line numbers and wrapping"
				values={{ palette, lineNumbers, wrap }}
				onrestore={restore}
			/>
		</section>
		<section class="card panel" aria-label="Snapshot preview">
			<h2>PNG preview</h2>
			<div class="stage grid-bg" role="img" aria-label="Snapshot of the source code">
				{#if code}
					<canvas bind:this={canvas} style:visibility={size ? 'visible' : 'hidden'}></canvas>
				{:else}
					<span class="hint">Enter code to see your snapshot</span>
				{/if}
			</div>
			{#if error}<p role="alert">{error}</p>{/if}
			<div class="row between">
				<p class="hint mono" role="status">
					{#if size}
						{size.width} × {size.height} px · {size.count} {size.count === 1 ? 'row' : 'rows'}
					{:else if code && !error}
						Drawing…
					{/if}
				</p>
				<CanvasDownload {canvas} name="code-snapshot" disabled={!size} />
			</div>
			<p class="hint">
				Up to 4,096 px on each side and 8 megapixels. The PNG uses the preview’s full dimensions.
			</p>
		</section>
	</div>
</Workspace>
