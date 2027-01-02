<script lang="ts">
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack } from 'svelte';
	import {
		maxPixels,
		ToolError,
		uiLabel,
		messageDetail,
		type TFile,
		type UiMessage
	} from '@tiffin/core';

	import {
		cardInsets,
		drawCard,
		drawScreenshot,
		gradientCss,
		MAX_AREA,
		MAX_SIDE,
		paintGradient,
		screenshotSize,
		type Card,
		type Frame,
		type Gradient
	} from '@tiffin/tools/lib/creator';
	import { decodeImage } from '@tiffin/tools/lib/image';
	import { getDevice } from '#lib/engine/executor.js';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { studioDownloads } from './downloads';

	let {
		mode,
		takeFiles,
		accept
	}: { mode: 'screenshot' | 'social' | 'gradient'; takeFiles: () => TFile[]; accept: string[] } =
		$props();

	const sizes = [
		{ id: 'link', label: 'Link preview', width: 1200, height: 630 },
		{ id: 'square', label: 'Square', width: 1080, height: 1080 },
		{ id: 'portrait', label: 'Portrait', width: 1080, height: 1350 },
		{ id: 'story', label: 'Story', width: 1080, height: 1920 },
		{ id: 'banner', label: 'Banner', width: 1500, height: 500 },
		{ id: 'hd', label: 'Full HD', width: 1920, height: 1080 }
	];
	const thumbnails = [
		{ id: 'thumbnail', label: 'Video thumbnail', width: 1280, height: 720 },
		{ id: 'vertical', label: 'Vertical thumbnail', width: 720, height: 1280 },
		{ id: 'compact', label: 'Square thumbnail', width: 800, height: 800 }
	];
	const palettes = [
		{ name: uiLabel('Daybreak'), start: '#ffd18e', middle: '#f37e98', end: '#7054df' },
		{ name: uiLabel('Deep sea'), start: '#101a39', middle: '#154775', end: '#13a695' },
		{ name: uiLabel('Orchid'), start: '#5120b0', middle: '#c64191', end: '#ffa150' },
		{ name: uiLabel('Lagoon'), start: '#bcf792', middle: '#53dcce', end: '#4263dd' },
		{ name: uiLabel('Graphite'), start: '#171b23', middle: '#363e4f', end: '#78839b' }
	];
	const channels = [
		{ key: 'start', label: 'Start colour' },
		{ key: 'middle', label: 'Middle colour' },
		{ key: 'end', label: 'End colour' }
	] as const;
	const hex = /^#[0-9a-f]{6}$/i;
	const isShot = $derived(mode === 'screenshot');
	const isCard = $derived(mode === 'social');
	const presets = $derived(isCard ? [...sizes, ...thumbnails] : sizes);
	const downloads = studioDownloads();
	let source = $state.raw<File | TFile>();
	let reviewing = $state(false);
	let guide = $state(false);
	let image = $state.raw<ImageBitmap | null>(null);
	let loading = $state(false);
	let loadError = $state<UiMessage>('');
	let intakeError = $state<UiMessage>('');
	let canvas: HTMLCanvasElement | undefined = $state();
	let renderError = $state<UiMessage>('');
	let saveError = $state<UiMessage>('');
	let saving = $state(false);

	let sizeId = $state(untrack(() => (isShot ? 'fit' : 'link')));
	let width = $state(1200);
	let height = $state(630);
	let frame = $state<Frame>({ style: 'dark', padding: 14, radius: 18, shadow: 50 });
	let card = $state<Card>({
		headline: 'Big ideas.\nSmall steps.',
		detail: 'A field guide to getting started',
		font: 'sans-bold',
		align: 'left',
		colour: '#ffffff',
		overlay: 64,
		accents: true,
		placement: 'middle',
		safeArea: 'standard'
	});
	let colours = $state({ ...untrack(() => palettes[isShot ? 0 : isCard ? 1 : 2]!) });
	let kind = $state<Gradient['kind']>('linear');
	let angle = $state(125);
	let centreX = $state(50);
	let centreY = $state(50);
	let firstX = $state(18);
	let firstY = $state(22);
	let secondX = $state(82);
	let secondY = $state(78);
	let spread = $state(85);
	let middle = $state(true);
	let stop = $state(50);

	const size = $derived(
		sizeId === 'fit'
			? screenshotSize(image, frame)
			: (presets.find((s) => s.id === sizeId) ?? { width, height })
	);
	const gradient = $derived<Gradient>({
		kind,
		angle,
		x: kind === 'mesh' ? firstX : centreX,
		y: kind === 'mesh' ? firstY : centreY,
		mesh: { x: secondX, y: secondY, spread },
		stops: [
			{ colour: colours.start, at: 0 },
			...(middle || kind === 'mesh' ? [{ colour: colours.middle, at: stop }] : []),
			{ colour: colours.end, at: 100 }
		]
	});
	const validColours = $derived(gradient.stops.every(({ colour }) => hex.test(colour)));
	const css = $derived(validColours ? gradientCss(gradient) : '');
	const problem = $derived(intakeError || loadError || renderError || saveError);
	const designError = $derived.by(() => {
		const { width: w, height: h } = size;
		if (
			sizeId === 'custom' &&
			(![w, h].every((n) => Number.isInteger(n) && n >= 256 && n <= MAX_SIDE) || w * h > MAX_AREA)
		)
			return uiLabel(
				'Use whole pixels from 256 to 4,096 on each side, up to 8 megapixels in total.'
			);
		return validColours
			? ''
			: uiLabel('Enter each colour as a six-digit HEX code, for example #4050ff.');
	});

	onMount(() => {
		source = takeFiles()[0];
	});

	function takeScreenshot() {
		const input = source;
		source = undefined;
		intakeError = '';
		return input ? [input] : [];
	}

	function exitReview() {
		// The private editor may still be loading and not have claimed the input yet.
		source = undefined;
		intakeError = '';
		reviewing = false;
	}

	async function open(input: File | TFile) {
		const file = input instanceof File ? await toTFile(input) : input;
		if (!accept.includes(file.type))
			throw new ToolError('Choose a screenshot or photo, such as a PNG, JPG or WebP.');
		if (file.blob.size > 50 * 1024 * 1024) throw new ToolError('Choose an image under 50 MB.');
		const device = getDevice();
		const bitmap = await decodeImage(file, device);
		if (
			!bitmap.width ||
			!bitmap.height ||
			bitmap.width * bitmap.height > maxPixels(device.platform)
		) {
			bitmap.close();
			throw new ToolError('That image is too large to open safely. Try a smaller image.');
		}
		return bitmap;
	}

	$effect(() => {
		const input = source;
		downloads.reset();
		image = null;
		loadError = '';
		loading = !!input;
		if (!input) return;
		let cancelled = false;
		let loaded: ImageBitmap | undefined;
		void open(input).then(
			(bitmap) => {
				if (cancelled) return bitmap.close();
				loaded = bitmap;
				image = bitmap;
				loading = false;
			},
			(error: unknown) => {
				if (cancelled) return;
				loadError =
					error instanceof ToolError
						? messageDetail(error)
						: 'Could not read that image. Try another file.';
				loading = false;
			}
		);
		return () => {
			cancelled = true;
			loaded?.close();
		};
	});

	// The preview is the actual PNG canvas, scaled down only by CSS.
	$effect(() => {
		if (!canvas) return;
		saveError = '';
		const { width: w, height: h } = size;
		if (designError) {
			renderError = designError;
			return;
		}
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			renderError = 'This device could not create the preview. Try a smaller size.';
			return;
		}
		ctx.textRendering = 'geometricPrecision';
		ctx.imageSmoothingQuality = 'high';
		try {
			if (isCard) drawCard(ctx, gradient, image, card);
			else {
				paintGradient(ctx, gradient);
				if (isShot) drawScreenshot(ctx, image, frame);
			}
			renderError = '';
		} catch (error) {
			renderError =
				error instanceof ToolError
					? messageDetail(error)
					: 'Could not draw the preview. Try a smaller size.';
		}
		const target = canvas;
		return () => {
			target.width = target.height = 0;
		};
	});

	async function save() {
		if (!canvas || loading || saving || loadError || renderError || (isShot && !image)) return;
		const target = canvas;
		const input = source;
		const name = isShot ? 'screenshot' : isCard ? 'social-card' : 'gradient';
		saving = true;
		saveError = '';
		try {
			const blob = await new Promise<Blob | null>((done) => target.toBlob(done, 'image/png'));
			if (!blob) throw new ToolError('Could not create the PNG. Choose a smaller size.');
			if (target.isConnected && source === input && !reviewing)
				downloads.save({ name: `${name}.png`, type: blob.type, blob });
		} catch (error) {
			saveError =
				error instanceof ToolError
					? messageDetail(error)
					: 'Could not download the PNG. Try again.';
		} finally {
			saving = false;
		}
	}

	function reverse() {
		[colours.start, colours.end] = [colours.end, colours.start];
		stop = 100 - stop;
	}
</script>

{#snippet slider(
	label: string,
	value: number,
	max: number,
	unit: string,
	change: (n: number) => void,
	min = 0
)}
	<label class="slider">
		<span>{tr(label)}</span>
		<input
			type="range"
			aria-label={tr(label)}
			{min}
			{max}
			{value}
			aria-valuetext="{value}{unit}"
			oninput={(e) => change(e.currentTarget.valueAsNumber)}
		/>
		<span class="mono muted" dir="ltr" aria-hidden="true">{value}{unit}</span>
	</label>
{/snippet}

{#snippet row(choose: () => void)}
	<div class="upload">
		<Button size="sm" icon="image-plus" onclick={choose}>
			{source ? tr('Replace') : tr('Add photo')}
		</Button>
		<span class="muted" role="status">
			{#if loading}
				{tr('Opening…')}
			{:else if source}
				<bdi>{source.name}</bdi>
			{:else}
				<span class="with-mouse">{tr('Drop or paste an image')}</span>
			{/if}
		</span>
		{#if source}
			<Button
				size="sm"
				variant="ghost"
				icon="x"
				aria-label={tr('Remove image')}
				onclick={() => (source = undefined)}
			/>
		{/if}
	</div>
{/snippet}

{#snippet picture()}
	{@const first = isShot && !source}
	<DropZone
		{accept}
		multiple={false}
		paste
		variant={first ? 'hero' : 'compact'}
		title={first ? tr('Add a picture') : isShot ? tr('Screenshot input') : tr('Photo input')}
		hint={tr('Choose a screenshot or photo, such as a PNG, JPG or WebP.')}
		action={tr('Choose screenshot')}
		children={first ? undefined : row}
		onfiles={([file]: File[]) => {
			intakeError = '';
			source = file;
		}}
		onreject={isShot
			? (message: string) => {
					source = undefined;
					intakeError = message;
				}
			: undefined}
	/>
{/snippet}

{#if isShot && !reviewing}
	<div class="card row review-mode">
		<div>
			<h2>{tr('Screenshot privacy review')}</h2>
			<p class="muted">
				{tr(
					"Screenshots aren't added to your shelf. Cover details, add annotations and inspect the PNG."
				)}
			</p>
		</div>
		<Button icon="shield" onclick={() => (reviewing = true)}>
			{tr('Private review & markup')}
		</Button>
	</div>
{/if}
{#if reviewing}
	<div class="actions review-mode">
		<Button icon="trash" onclick={exitReview}>{tr('Clear & return to framing')}</Button>
	</div>
	{#await import('./publishing/ScreenshotReview.svelte')}
		<p role="status">{tr('Opening private review…')}</p>
	{:then { default: Review }}
		<Review
			takeFiles={takeScreenshot}
			{design}
			framing={{ frame, gradient, size: sizeId === 'fit' ? undefined : size, error: designError }}
		/>
	{:catch}
		<p role="alert">
			{tr('Could not open review. Open it once while online to save it for offline use.')}
		</p>
	{/await}
{:else}
	<div class="studio">
		<section class="card preview" aria-label={tr('Live preview')}>
			<div class="row">
				<h2>{isShot && !source ? tr('Sample screenshot') : tr('Live preview')}</h2>
				{#if !renderError}<span class="mono muted">
						{tr('{width} × {height} px', { width: size.width, height: size.height })}
					</span>{/if}
			</div>
			<div
				class="stage grid-bg"
				class:invalid={!!renderError || loading || !!loadError}
				role="img"
				aria-label={isShot
					? tr('Framed screenshot')
					: isCard
						? tr('Card: {headline}', { headline: card.headline })
						: tr('Gradient: {css}', { css })}
			>
				<div class="art" style:--ratio={size.width / size.height}>
					<canvas bind:this={canvas}></canvas>
					{#if isCard && guide && !renderError}
						{@const inset = cardInsets[card.safeArea]}
						<span class="guide" style:inset="{inset.y}% {inset.x}%"></span>
					{/if}
				</div>
			</div>
			{#if isShot}
				<div class:lead={!source}>{@render picture()}</div>
			{:else if !isCard}
				<code>{css}</code>
			{/if}
			{#if problem}<p class="error" role="alert">{tr(problem)}</p>{/if}
			<div class="actions">
				{#if mode === 'gradient'}<CopyButton text={css} label={tr('Copy CSS')} size="md" />{/if}
				<Button
					variant="primary"
					icon="download"
					busy={saving}
					disabled={saving || loading || !!loadError || !!renderError || (isShot && !image)}
					onclick={save}
				>
					{tr('Download PNG')}
				</Button>
			</div>
		</section>

		{@render design()}
	</div>
{/if}

{#snippet design()}
	<section class="card controls" aria-label={tr('Design')}>
		<label>
			{tr('Output size')}
			<select class="input" bind:value={sizeId}>
				{#if isShot}<option value="fit">{tr('Fit screenshot')}</option>{/if}
				{#each presets as s (s.id)}
					<option value={s.id}>{tr(s.label)} · {ltr(`${s.width} × ${s.height}`)}</option>
				{/each}
				<option value="custom">{tr('Custom size')}</option>
			</select>
		</label>
		{#if sizeId === 'custom'}
			<div class="pair">
				<label>
					{tr('Width (px)')}<input
						class="input"
						type="number"
						min="256"
						max={MAX_SIDE}
						bind:value={width}
					/>
				</label>
				<label>
					{tr('Height (px)')}<input
						class="input"
						type="number"
						min="256"
						max={MAX_SIDE}
						bind:value={height}
					/>
				</label>
			</div>
		{/if}

		{#if isShot}
			<div class="choice">
				<span>{tr('Window frame')}</span>
				<Segmented
					label={tr('Window frame')}
					bind:value={frame.style}
					options={[
						{ value: 'dark', label: 'Dark' },
						{ value: 'light', label: 'Light' },
						{ value: 'browser', label: 'Browser' },
						{ value: 'device', label: 'Device' },
						{ value: 'none', label: 'None' }
					]}
				/>
			</div>
			{@render slider('Padding', frame.padding, 40, '%', (n) => (frame.padding = n))}
			{@render slider(uiLabel('Corners'), frame.radius, 64, ' px', (n) => (frame.radius = n))}
			{@render slider(uiLabel('Shadow'), frame.shadow, 100, '%', (n) => (frame.shadow = n))}
		{:else if isCard}
			<label>
				{tr('Headline')}<textarea
					dir="auto"
					class="input"
					rows="2"
					maxlength="160"
					bind:value={card.headline}></textarea>
			</label>
			<label>
				{tr('Supporting line (optional)')}<input
					class="input"
					maxlength="120"
					bind:value={card.detail}
				/>
			</label>
			<div class="pair roomy">
				<label>
					{tr('Typeface')}
					<select class="input" bind:value={card.font}>
						<option value="sans-bold">{tr('Bold')}</option>
						<option value="serif">{tr('Serif')}</option>
						<option value="mono">{tr('Monospace')}</option>
					</select>
				</label>
				<label>{tr('Text colour')}<input type="color" bind:value={card.colour} /></label>
			</div>
			<Segmented
				label={tr('Text alignment')}
				bind:value={card.align}
				options={[
					{ value: 'left', label: 'Left' },
					{ value: 'center', label: 'Centre' },
					{ value: 'right', label: 'Right' }
				]}
			/>
			{@render picture()}
			{#if image}
				{@render slider(
					uiLabel('Photo overlay'),
					card.overlay,
					100,
					'%',
					(n) => (card.overlay = n)
				)}
			{:else}
				<label class="check">
					<input type="checkbox" bind:checked={card.accents} />
					{tr('Circle accents')}
				</label>
			{/if}
			<label>
				{tr('Caption placement')}
				<select class="input" bind:value={card.placement}>
					<option value="top">{tr('Top')}</option>
					<option value="middle">{tr('Middle')}</option>
					<option value="bottom">{tr('Bottom')}</option>
				</select>
			</label>
			<label>
				{tr('Safe area')}
				<select class="input" bind:value={card.safeArea}>
					<option value="standard">{tr('Standard · 8% sides, 10% ends')}</option>
					<option value="wide">{tr('Extra room · 14% all round')}</option>
					<option value="vertical">{tr('Story · 10% sides, 20% ends')}</option>
				</select>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={guide} />
				{tr('Show safe area (preview only)')}
			</label>
		{:else}
			<Segmented
				label={tr('Gradient type')}
				bind:value={kind}
				options={[
					{ value: 'linear', label: 'Linear' },
					{ value: 'radial', label: 'Radial' },
					{ value: 'mesh', label: 'Mesh' }
				]}
			/>
		{/if}

		<div class="row divider">
			<h2>{tr('Background')}</h2>
			<Button size="sm" variant="ghost" icon="arrow-left-right" onclick={reverse}>
				{tr('Reverse')}
			</Button>
		</div>
		<div class="palettes">
			{#each palettes as p (p.name)}
				<button
					type="button"
					title={tr(p.name)}
					aria-label={tr('{name} palette', { name: tr(p.name) })}
					aria-pressed={middle &&
						stop === 50 &&
						channels.every(({ key }) => colours[key] === p[key])}
					style:background="linear-gradient(125deg, {p.start}, {p.middle}, {p.end})"
					onclick={() => {
						colours = { ...p };
						middle = true;
						stop = 50;
					}}
				></button>
			{/each}
		</div>
		<div class="colours narrow">
			{#each channels as { key, label } (key)}
				{#if key !== 'middle' || middle || kind === 'mesh'}
					<div>
						<label>
							{tr(label)}
							<input
								type="color"
								value={hex.test(colours[key]) ? colours[key] : '#000000'}
								oninput={(e) => (colours[key] = e.currentTarget.value)}
							/>
						</label>
						<input
							dir="ltr"
							class="input mono"
							aria-label="{tr(label)} HEX"
							aria-invalid={!hex.test(colours[key])}
							maxlength="7"
							autocomplete="off"
							spellcheck="false"
							bind:value={colours[key]}
						/>
					</div>
				{/if}
			{/each}
		</div>
		{#if mode === 'gradient' && kind !== 'mesh'}
			<label class="check">
				<input type="checkbox" bind:checked={middle} />
				{tr('Middle stop')}
			</label>
			{#if middle}{@render slider(
					uiLabel('Stop position'),
					stop,
					99,
					'%',
					(n) => (stop = n),
					1
				)}{/if}
		{/if}
		{#if kind === 'linear'}
			{@render slider(uiLabel('Angle'), angle, 360, '°', (n) => (angle = n))}
		{:else if kind === 'mesh'}
			<p>{tr('The start and middle colours blend over the end colour.')}</p>
			{@render slider(uiLabel('Start X'), firstX, 100, '%', (n) => (firstX = n))}
			{@render slider(uiLabel('Start Y'), firstY, 100, '%', (n) => (firstY = n))}
			{@render slider(uiLabel('Middle X'), secondX, 100, '%', (n) => (secondX = n))}
			{@render slider(uiLabel('Middle Y'), secondY, 100, '%', (n) => (secondY = n))}
			{@render slider('Spread', spread, 150, '%', (n) => (spread = n), 10)}
		{:else}
			{@render slider(uiLabel('Centre X'), centreX, 100, '%', (n) => (centreX = n))}
			{@render slider(uiLabel('Centre Y'), centreY, 100, '%', (n) => (centreY = n))}
		{/if}
	</section>
{/snippet}

<style>
	.studio {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
		font-size: var(--fs-14);
	}
	@media (min-width: 860px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) minmax(346px, 36%);
		}
		.preview {
			position: sticky;
			top: calc(var(--header-h) + var(--s-4));
		}
	}
	.preview,
	.controls {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
		padding: clamp(12px, 2vw, 20px);
	}
	h2 {
		font-size: var(--fs-16);
	}
	.row,
	.upload,
	.actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.row {
		justify-content: space-between;
	}
	.review-mode {
		margin-bottom: var(--s-4);
	}
	.card.review-mode {
		padding: var(--s-4);
		font-size: var(--fs-14);
	}
	.review-mode :global(.btn) {
		white-space: normal;
	}
	.stage {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		place-items: center;
		background-color: var(--bg);
		border-radius: var(--r-input);
		padding: 12px;
	}
	.stage.invalid {
		opacity: 0.4;
	}
	.art {
		position: relative;
		width: min(100%, calc(clamp(190px, 49dvh, 520px) * var(--ratio)));
		box-shadow: var(--shadow-1);
	}
	canvas {
		display: block;
		width: 100%;
	}
	.guide {
		position: absolute;
		border: 2px dashed white;
		outline: 1px solid #101a39;
		box-shadow: inset 0 0 0 1px #101a39;
		pointer-events: none;
	}
	/* Adding a picture comes before looking at the sample. */
	.lead {
		order: -1;
	}
	.upload {
		padding: 10px;
	}
	.upload span {
		flex: 1 1 100px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.actions {
		justify-content: flex-end;
	}
	code {
		background: var(--bg);
		color: var(--local);
		border-radius: var(--r-input);
		padding: var(--s-3);
		user-select: all;
	}
	code,
	.error {
		overflow-wrap: anywhere;
	}
	.error {
		color: var(--danger);
	}
	label,
	.choice {
		display: grid;
		gap: 6px;
		min-width: 0;
		font-weight: 550;
	}
	.choice {
		justify-items: start;
	}
	.input {
		font: 400 var(--fs-16) var(--font-ui);
		min-width: 0;
	}
	input[type='color'] {
		padding: 3px;
		height: 44px;
		width: 100%;
		border: 1px solid var(--line-strong);
		background: var(--tile);
		border-radius: var(--r-input);
		cursor: pointer;
	}
	.check {
		display: flex;
		align-items: center;
		min-height: 32px;
		cursor: pointer;
	}
	input[type='checkbox'],
	input[type='range'] {
		margin: 0;
	}
	input[type='checkbox'] {
		width: 18px;
		height: 18px;
	}
	.slider {
		align-items: center;
		grid-template-columns: auto minmax(0, 1fr) 5ch;
		gap: var(--s-3);
	}
	.slider input {
		width: 100%;
		min-width: 0;
	}
	.slider .mono {
		text-align: end;
		white-space: nowrap;
	}
	.divider {
		border-top: 1px solid var(--line);
		padding-top: var(--s-2);
	}
	.pair,
	.colours,
	.palettes {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
		gap: var(--s-2);
	}
	.roomy {
		grid-auto-flow: row;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
	}
	.palettes button {
		height: 44px;
		border: 2px solid var(--surface);
		border-radius: var(--r-btn);
		cursor: pointer;
	}
	.palettes button[aria-pressed='true'] {
		outline: 2px solid var(--text);
	}
	.palettes button:focus-visible {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	.colours .mono {
		padding: 4px;
		text-align: center;
		font: 400 var(--fs-16) var(--font-mono);
		margin-top: 4px;
	}
	@media (max-width: 374px) {
		.colours {
			grid-auto-flow: row;
		}
		.colours > div,
		.colours label {
			display: grid;
			align-items: center;
			grid-template-columns: 1fr 100px;
			gap: var(--s-2);
		}
		.colours label {
			grid-template-columns: 88px 1fr;
		}
		.colours .mono {
			margin: 0;
		}
	}
	[aria-invalid='true'] {
		border-color: var(--danger);
	}
	@media (pointer: coarse) {
		.check {
			min-height: 44px;
		}
	}
</style>
