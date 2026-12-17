<script lang="ts">
	import {
		componentCss,
		componentTheme,
		newShadow,
		states,
		type ComponentStyle,
		type State
	} from '@tiffin/tools/lib/component-css';
	import Button from '#lib/ui/Button.svelte';
	import type { Intake } from '../publishing/stills.svelte.js';
	import DesignBoard from './DesignBoard.svelte';
	import TextOutput from './TextOutput.svelte';

	let { takeFiles }: Intake = $props();
	const defaults = (surface: boolean): ComponentStyle => ({
		surface,
		stroke: 1,
		radii: [12, 12, 12, 12],
		paddingX: surface ? 32 : 24,
		paddingY: surface ? 28 : 14,
		states: componentTheme(surface)
	});
	let button = $state(defaults(false));
	let surface = $state(defaults(true));
	let kind = $state('Button');
	let selected = $state<State>('Rest');
	const model = $derived(kind === 'Button' ? button : surface);
	const paint = $derived(model.states[selected]);
	const output = $derived(componentCss(model, selected));
	const edges = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
	const lengths = ['x', 'y', 'blur', 'spread'] as const;

	function reset() {
		button = defaults(false);
		surface = defaults(true);
		kind = 'Button';
		selected = 'Rest';
	}
</script>

<DesignBoard {takeFiles} {reset}>
	<div class="pair">
		<section class="card panel" aria-label="Component preview">
			<div class="pair">
				<label>
					Component<select class="input" bind:value={kind}>
						<option>Button</option><option>Surface</option>
					</select>
				</label>
				<label>
					Edit state<select class="input" bind:value={selected}>
						{#each states as choice (choice)}<option>{choice}</option>{/each}
					</select>
				</label>
			</div>
			{#if output.error !== undefined}
				<p role="alert">{output.error}</p>
			{:else}
				<div class="demo grid-bg" role="img" aria-label="{kind} in {selected} state">
					<div style={output.preview}>
						{#if model.surface}<strong>Project card</strong><br />Last edited today{:else}Save
							changes{/if}
					</div>
				</div>
				<p role="status">
					Text contrast {output.contrast} · {output.passes
						? 'Passes AA for normal text'
						: 'Below 4.5:1 for normal text'}
				</p>
			{/if}
			<h2>{selected} colours</h2>
			<div class="row">
				<label>Text<input type="color" bind:value={paint.ink} /></label>
				<label>Fill<input type="color" bind:value={paint.fill} /></label>
				<label>Border<input type="color" bind:value={paint.border} /></label>
			</div>
			<h2>All states · corners (px)</h2>
			<div class="quad">
				{#each edges as edge, i (edge)}
					<label>
						{edge}<input
							class="input"
							type="number"
							min="0"
							max="160"
							bind:value={model.radii[i]}
						/>
					</label>
				{/each}
			</div>
			<div class="row">
				<label>
					Padding X<input
						class="input"
						type="number"
						min="0"
						max="64"
						bind:value={model.paddingX}
					/>
				</label>
				<label>
					Padding Y<input
						class="input"
						type="number"
						min="0"
						max="64"
						bind:value={model.paddingY}
					/>
				</label>
				<label>
					Border width<input
						class="input"
						type="number"
						min="0"
						max="12"
						bind:value={model.stroke}
					/>
				</label>
			</div>
		</section>
		<section class="card panel" aria-label="Shadow editor">
			<div class="row between">
				<h2>{selected} shadows</h2>
				<Button
					size="sm"
					icon="plus"
					disabled={paint.shadows.length >= 4}
					onclick={() => paint.shadows.push(newShadow())}
				>
					Add shadow
				</Button>
			</div>
			<p class="hint">
				Up to four layers per state. The first layer is on top. Negative spread shrinks a shadow.
			</p>
			{#each paint.shadows as shadow, i (shadow)}
				<fieldset class="tile fields">
					<legend>Layer {i + 1}</legend>
					<div class="quad">
						{#each lengths as key (key)}
							<label>
								{key}<input
									type="number"
									class="input"
									min={key === 'blur' ? 0 : -64}
									max={key === 'blur' ? 128 : 64}
									bind:value={shadow[key]}
								/>
							</label>
						{/each}
					</div>
					<label>
						Opacity · {shadow.opacity}%<input
							type="range"
							min="0"
							max="100"
							bind:value={shadow.opacity}
						/>
					</label>
					<div class="row">
						<label>Colour<input type="color" bind:value={shadow.ink} /></label>
						<label class="check"><input type="checkbox" bind:checked={shadow.inset} />Inset</label>
						<Button
							size="sm"
							variant="ghost"
							icon="trash"
							aria-label="Remove layer {i + 1}"
							onclick={() => paint.shadows.splice(i, 1)}
						>
							Remove
						</Button>
					</div>
				</fieldset>
			{:else}
				<p>No shadow in this state.</p>
			{/each}
		</section>
	</div>
	{#if output.css}
		<section class="card panel" aria-label="Component styles">
			<TextOutput
				format="CSS"
				name="{kind.toLowerCase()}.css"
				label="{kind} CSS · all states"
				text={output.css}
			/>
			<p class="hint">
				Apply .{kind.toLowerCase()} to your element. CSS doesn’t add keyboard behaviour or disable actions.
			</p>
		</section>
	{/if}
</DesignBoard>

<style>
	.demo {
		display: grid;
		place-items: center;
		min-height: 208px;
		padding: var(--s-5);
		background-color: var(--tile);
		border-radius: var(--r-card);
		overflow: hidden;
		grid-template-columns: minmax(0, 1fr);
		overflow-wrap: anywhere;
	}
	.demo div {
		max-width: 100%;
	}
	.quad {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
		gap: var(--s-2);
		text-transform: capitalize;
	}
	input[type='number'] {
		width: 100%;
	}
	.row label:has(input[type='number']) {
		flex: 1 1 105px;
	}
	input[type='color'] {
		width: 64px;
		height: 44px;
		border: 1px solid var(--line);
		border-radius: 8px;
		cursor: pointer;
	}
	fieldset {
		border: 1px solid var(--line);
		margin: 0;
	}
</style>
