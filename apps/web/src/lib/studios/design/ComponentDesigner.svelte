<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		componentCss,
		componentTheme,
		newShadow,
		stateNames,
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
	const stateName = $derived(tr(stateNames[selected]));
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
		<section class="card panel" aria-label={tr('Component preview')}>
			<div class="pair">
				<label>
					{tr('Component')}<select class="input" bind:value={kind}>
						<option value="Button">{tr('Button')}</option><option value="Surface">
							{tr('Surface')}
						</option>
					</select>
				</label>
				<label>
					{tr('Edit state')}<select class="input" bind:value={selected}>
						{#each states as choice (choice)}<option value={choice}>
								{tr(stateNames[choice])}
							</option>{/each}
					</select>
				</label>
			</div>
			{#if output.error !== undefined}
				<p role="alert">{tr(output.error)}</p>
			{:else}
				<div class="demo grid-bg" role="img" aria-label="{tr(kind)}: {stateName}">
					<div style={output.preview}>
						{#if model.surface}<strong>{tr('Project card')}</strong><br />{tr(
								'Last edited today'
							)}{:else}{tr('Save changes')}{/if}
					</div>
				</div>
				<p role="status">
					{tr('Text contrast {contrast} · {value}', {
						contrast: output.contrast,
						value: output.passes
							? tr('Passes AA for normal text')
							: tr('Below 4.5:1 for normal text')
					})}
				</p>
			{/if}
			<h2>{tr('{selected} colours', { selected: stateName })}</h2>
			<div class="row">
				<label>{tr('Text')}<input type="color" bind:value={paint.ink} /></label>
				<label>{tr('Fill')}<input type="color" bind:value={paint.fill} /></label>
				<label>{tr('Border')}<input type="color" bind:value={paint.border} /></label>
			</div>
			<h2>{tr('All states · corners (px)')}</h2>
			<div class="quad narrow">
				{#each edges as edge, i (edge)}
					<label>
						{tr(edge)}<input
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
					{tr('Padding X')}<input
						class="input"
						type="number"
						min="0"
						max="64"
						bind:value={model.paddingX}
					/>
				</label>
				<label>
					{tr('Padding Y')}<input
						class="input"
						type="number"
						min="0"
						max="64"
						bind:value={model.paddingY}
					/>
				</label>
				<label>
					{tr('Border width')}<input
						class="input"
						type="number"
						min="0"
						max="12"
						bind:value={model.stroke}
					/>
				</label>
			</div>
		</section>
		<section class="card panel" aria-label={tr('Shadow editor')}>
			<div class="row between">
				<h2>{tr('{selected} shadows', { selected: stateName })}</h2>
				<Button
					size="sm"
					icon="plus"
					disabled={paint.shadows.length >= 4}
					onclick={() => paint.shadows.push(newShadow())}
				>
					{tr('Add shadow')}
				</Button>
			</div>
			<p class="hint">
				{tr(
					'Up to four layers per state. The first layer is on top. Negative spread shrinks a shadow.'
				)}
			</p>
			{#each paint.shadows as shadow, i (shadow)}
				<fieldset class="tile fields">
					<legend>{tr('Layer {index}', { index: i + 1 })}</legend>
					<div class="quad narrow">
						{#each lengths as key (key)}
							<label>
								{key === 'blur' ? tr('blur') : key === 'spread' ? tr('spread') : key}<input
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
						{tr('Opacity · {opacity}%', { opacity: shadow.opacity })}<input
							type="range"
							min="0"
							max="100"
							bind:value={shadow.opacity}
						/>
					</label>
					<div class="row">
						<label>{tr('Colour')}<input type="color" bind:value={shadow.ink} /></label>
						<label class="check">
							<input type="checkbox" bind:checked={shadow.inset} />{tr('Inset')}
						</label>
						<Button
							size="sm"
							variant="ghost"
							icon="trash"
							aria-label="{tr('Remove')}: {tr('Layer {index}', { index: i + 1 })}"
							onclick={() => paint.shadows.splice(i, 1)}
						>
							{tr('Remove')}
						</Button>
					</div>
				</fieldset>
			{:else}
				<p>{tr('No shadow in this state.')}</p>
			{/each}
		</section>
	</div>
	{#if output.css}
		<section class="card panel" aria-label={tr('Component styles')}>
			<TextOutput
				format="CSS"
				name="{kind.toLowerCase()}.css"
				label={tr('{kind} CSS · all states', { kind: tr(kind) })}
				text={output.css}
			/>
			<p class="hint">
				{tr(
					'Apply .{kind} to your element. CSS doesn’t add keyboard behaviour or disable actions.',
					{ kind: kind.toLowerCase() }
				)}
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
		grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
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
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		cursor: pointer;
	}
	fieldset {
		border: 1px solid var(--line);
		margin: 0;
	}
</style>
