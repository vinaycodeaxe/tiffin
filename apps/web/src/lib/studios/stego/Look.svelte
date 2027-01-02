<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import {
		baseName,
		formatBytes,
		phrase,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';
	import { wayName, type BitFind } from '@tiffin/tools/lib/stego-bits';
	import type { Seen, Shown } from '#lib/engine/jobs/stego.js';
	import { language, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { catalogue } from '#lib/catalogue.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { studioDownloads } from '../downloads';
	import PlaceList from '../hex/PlaceList.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import { stegoWorker } from './worker';

	let { tool, onuse }: { tool: ToolMeta; onuse: () => void } = $props();
	const worker = stegoWorker();
	const downloads = studioDownloads();
	const opening = new Task();
	const trying = new Task();
	const unlocking = new Task();
	const drawing = new Task();
	let file = $state.raw<TFile>();
	let refused = $state<UiMessage>('');
	let seen = $state.raw<Seen>();
	let bits = $state.raw<BitFind[]>();
	let ours = $state.raw<Shown>();
	let passphrase = $state('');
	/** Which plane is shown: a letter for the channel and its bit, or the picture itself. */
	let plane = $state('');
	let real = $state(false);
	let canvas = $state<HTMLCanvasElement>();
	let word = $state(-1);

	const CHANNELS: Record<string, string> = {
		r: uiLabel('Red'),
		g: uiLabel('Green'),
		b: uiLabel('Blue'),
		a: uiLabel('Transparency'),
		l: uiLabel('Greyscale'),
		p: uiLabel('Palette')
	};
	const planes = $derived(
		seen
			? [
					'',
					...Array.from(seen.channels, (channel) =>
						Array.from({ length: seen!.depth }, (_, bit) => `${channel}${bit}`)
					).flat()
				]
			: []
	);

	onDestroy(() => {
		for (const task of [opening, trying, unlocking, drawing]) task.clear();
		worker.close();
	});

	async function open(next: TFile) {
		onuse();
		for (const task of [trying, unlocking, drawing]) task.clear();
		// Ends what still runs for the last picture. The next job starts a new worker.
		worker.close();
		refused = passphrase = plane = '';
		bits = ours = seen = undefined;
		real = false;
		word = -1;
		const done = await opening.run(phrase('Opening {name}…', { name: next.name }), async () => {
			const found = await worker.run('look', { file: next }, { keep: 'picture' });
			file = next;
			seen = found;
			if (found.ours && found.ours !== 'locked') ours = found.ours;
		});
		if (!done) return;
		void draw();
		void search();
	}
	async function sample() {
		await opening.run(uiLabel('Making an example…'), async () => {
			const blob = await worker.run('sample', { secrets: true });
			queueMicrotask(() => void open({ name: 'evening.png', type: 'image/png', blob }));
		});
	}
	async function search() {
		await trying.run(uiLabel('Trying the usual ways to hide something…'), async (progress) => {
			bits = await worker.run('bits', {}, { progress });
		});
	}
	async function unlock() {
		await unlocking.run(uiLabel('Opening it…'), async () => {
			ours = await worker.run('unlock', { passphrase });
			passphrase = '';
		});
	}
	async function draw() {
		if (!seen?.channels) return;
		const wanted = plane;
		await drawing.run(uiLabel('Drawing the picture…'), async () => {
			const bitmap = await worker.run('plane', {
				channel: wanted.slice(0, 1),
				bit: Number(wanted.slice(1))
			});
			await tick();
			if (wanted === plane && canvas) {
				canvas.width = bitmap.width;
				canvas.height = bitmap.height;
				canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
			}
			bitmap.close();
		});
	}
	function show(next: string) {
		plane = next;
		void draw();
	}
	const turn = (by: number) =>
		show(planes[(planes.indexOf(plane) + by + planes.length) % planes.length]!);

	async function inHex() {
		await opening.run(uiLabel('Opening it…'), async () => {
			const { registry, toolHref } = await catalogue();
			const to = registry.require('security.hex');
			await ui.openWithFiles(toolHref(to), [file!], to, tool);
		});
	}
	const save = (blob: Blob, name: string) =>
		downloads.save({ name, type: blob.type || 'application/octet-stream', blob });
	const named = (addition: string, ext: string) => `${baseName(file!.name)}-${addition}.${ext}`;
	async function saveBits({ way, at, format }: BitFind) {
		await trying.run(uiLabel('Opening it…'), async () => {
			const blob = await worker.run('extract', { way: { ...way }, at, file: !!format });
			save(blob, named('hidden', format?.ext ?? 'bin'));
		});
	}

	interface Find {
		title: string;
		/** What it is, in the words of the format. */
		what?: string;
		about?: string;
		text?: string;
		label?: string;
		save?: () => void;
	}
	const saving = (at: number, length: number, name: string, ext: string) => () =>
		save(file!.blob.slice(at, at + length), named(name, ext));
	const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

	function extraFind(extra: Seen['extras'][number]): Find {
		switch (extra.kind) {
			case 'after':
				return {
					title: tr('Data after the picture'),
					what: join(extra.name, formatBytes(extra.length)),
					about: tr(
						'Viewers stop where the picture ends, so this stays unseen. Cameras and editors leave things there as well.'
					),
					text: extra.name ? '' : extra.text,
					save: saving(extra.at, extra.length, 'hidden', extra.ext)
				};
			case 'inside':
				return {
					title: tr('A file inside the picture'),
					what: join(extra.name, formatBytes(extra.length)),
					save: saving(extra.at, extra.length, 'hidden', extra.ext)
				};
			case 'text':
				return {
					title: tr('Text beside the picture'),
					what: join(extra.where, extra.title),
					text: extra.text
				};
			case 'piece':
				return {
					title: tr('An unknown piece'),
					what: join(extra.where, formatBytes(extra.length)),
					save: saving(extra.at, extra.length, 'piece', 'bin')
				};
		}
		const { file: repaired } = extra;
		const fixed = {
			label: tr('Download repaired copy'),
			save: () => save(repaired, named('repaired', 'png'))
		};
		if (extra.kind === 'size')
			return {
				title: tr('Part of the picture is cut off'),
				about: tr('Its header says {was}, but the file holds {is}.', {
					was: `${extra.was.width} × ${extra.was.height}`,
					is: `${extra.is.width} × ${extra.is.height}`
				}),
				...fixed
			};
		if (extra.kind === 'start')
			return {
				title: tr('The first bytes are wrong'),
				about: tr('That keeps viewers from opening it. The rest is a PNG picture.'),
				...fixed
			};
		return {
			title: tr('A checksum doesn’t fit'),
			about: tr('These parts were changed by hand, or the file is damaged: {parts}', {
				parts: [...new Set(extra.where)].join(', ')
			}),
			...fixed
		};
	}
	const finds = $derived.by((): Find[] => {
		if (!seen) return [];
		const title = tr('Hidden with Tiffin');
		const own: Find[] = [];
		if (seen.damaged) own.push({ title, about: tr(seen.damaged) });
		if (ours && 'text' in ours) {
			const { text, blob } = ours;
			const about =
				blob &&
				tr('Showing the first {SHOW} characters — the saved file has everything.', {
					SHOW: text.length.toLocaleString(language.intl)
				});
			own.push({ title, about, text, save: blob && (() => save(blob, named('hidden', 'txt'))) });
		} else if (ours) {
			const { name, blob } = ours;
			own.push({ title, what: join(name, formatBytes(blob.size)), save: () => save(blob, name) });
		}
		return [
			...own,
			...seen.extras.map(extraFind),
			...(bits ?? []).map((find) => ({
				title: find.format ? tr('A file in the lowest bits') : tr('Text in the lowest bits'),
				what: join(wayName(find.way), find.format?.name ?? ''),
				text: find.text,
				save: () => void saveBits(find)
			}))
		];
	});
	const count = $derived(finds.length + (seen?.ours === 'locked' && !ours ? 1 : 0));
</script>

<PrivateFile
	takeFiles={() => []}
	variant={seen ? 'compact' : 'hero'}
	title={seen ? tr('Choose another picture') : tr('Add a picture')}
	hint={file && ltr(file.name)}
	accept={['image/*', '.avif', '.bmp']}
	onfile={open}
	onreject={(message: string) => (refused = message)}
	onsample={seen ? undefined : sample}
/>
{#if refused}<p role="alert">{tr(refused)}</p>{/if}
<TaskStatus task={opening} />
{#if seen && file}
	<div class="split">
		{#if seen.channels}
			<section aria-labelledby="stego-planes">
				<h2 id="stego-planes">{tr('Bit planes')}</h2>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="view"
					class:real
					class:plane
					tabindex="0"
					role="region"
					aria-label={tr('Bit planes')}
				>
					<canvas bind:this={canvas}></canvas>
				</div>
				<div class="task-actions">
					<Button icon="chevron-left" aria-label={tr('Previous')} onclick={() => turn(-1)} />
					<select class="input" aria-label={tr('Bit planes')} bind:value={() => plane, show}>
						{#each planes as id (id)}
							<option value={id}>
								{id ? `${tr(CHANNELS[id[0]!])} ${id.slice(1)}` : tr('Picture')}
							</option>
						{/each}
					</select>
					<Button icon="chevron-right" aria-label={tr('Next')} onclick={() => turn(1)} />
					<label class="check">
						<input type="checkbox" bind:checked={real} />
						{tr('Actual size')}
					</label>
				</div>
				<p class="hint muted">
					{tr(
						'Each shows one bit of one colour, and 0 is the lowest. What’s hidden there often shows as noise or a pattern at the edge.'
					)}
				</p>
			</section>
		{/if}

		<section aria-labelledby="stego-finds">
			<h2 id="stego-finds">{tr('What was found')}</h2>
			<TaskStatus task={trying} oncancel={() => worker.cancel()} />
			{#if bits}
				<p role="status">
					{count
						? tr('Found: {count}', { count })
						: tr(
								'Nothing was found. That’s no proof that nothing is hidden, as many ways leave no trace.'
							)}
				</p>
			{/if}
			<ul>
				{#if seen.ours === 'locked' && !ours}
					<li>
						<h3>{tr('Hidden with Tiffin')}</h3>
						<form
							class="task-actions"
							onsubmit={(event) => {
								event.preventDefault();
								void unlock();
							}}
						>
							<input
								class="input mono"
								type="password"
								autocomplete="off"
								aria-label={tr('Passphrase')}
								placeholder={tr('Passphrase')}
								bind:value={passphrase}
							/>
							<Button type="submit" icon="lock-open" disabled={!passphrase}>{tr('Open')}</Button>
						</form>
						<TaskStatus task={unlocking} />
					</li>
				{/if}
				{#each finds as { title, what, about, text, label, save }, i (i)}
					<li>
						<h3>{title}</h3>
						{#if what}<p><bdi>{what}</bdi></p>{/if}
						{#if about}<p class="muted">{about}</p>{/if}
						{#if text}<pre dir="auto">{text}</pre>{/if}
						<div class="task-actions">
							{#if text}<CopyButton {text} />{/if}
							{#if save}
								<Button size="sm" icon="download" onclick={save}>{label ?? tr('Save')}</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if seen.more}<p class="hint">{tr('There are more than this list can show.')}</p>{/if}
			{#if !seen.exact}
				<p class="hint muted">
					{tr(
						'The lowest bits don’t survive in this format, so they weren’t searched. Steghide and similar programs hide data in the compression of a JPEG, which can’t be seen here.'
					)}
				</p>
			{/if}
			{#if seen.words.length}
				{@const { words } = seen}
				<details>
					<summary>
						{tr('Readable text in the file')}
						<span class="muted">{words.length.toLocaleString(language.intl)}</span>
					</summary>
					<PlaceList
						label={tr('Readable text in the file')}
						count={words.length}
						bind:current={word}
						onpick={() => {}}
						item={(i: number) => ({
							place: words[i]!.at.toString(16).toUpperCase(),
							text: words[i]!.text
						})}
					/>
					{#if words[word]}
						{@const { text } = words[word]!}
						<div class="word">
							<pre dir="auto">{text}</pre>
							<CopyButton {text} />
						</div>
					{/if}
				</details>
			{/if}
			<div class="task-actions">
				<Button icon="file-digit" onclick={inHex}>
					{tr('Look at its bytes in the hex editor')}
				</Button>
			</div>
		</section>
	</div>
{/if}

<style>
	.split {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-5);
	}
	@media (min-width: 900px) {
		.split {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--s-3);
	}
	h3 {
		font-size: var(--fs-16);
	}
	.view {
		max-height: 460px;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	canvas {
		width: 100%;
		max-height: 458px;
		object-fit: contain;
	}
	.plane canvas,
	.real canvas {
		image-rendering: pixelated;
	}
	.real canvas {
		width: auto;
		max-width: none;
		max-height: none;
	}
	select {
		flex: 1 1 8rem;
		width: auto;
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 40px;
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		justify-items: start;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	pre {
		width: 100%;
		max-height: 220px;
		margin: 0;
		padding: var(--s-2) var(--s-3);
		overflow: auto;
		border-radius: var(--r-input);
		background: var(--surface);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	form {
		width: 100%;
	}
	form .input {
		flex: 1 1 10rem;
		width: auto;
	}
	.hint {
		font-size: var(--fs-14);
	}
	summary {
		min-height: 44px;
		padding: var(--s-2) 0;
		font-weight: 600;
		cursor: pointer;
	}
	.word {
		display: grid;
		justify-items: start;
		gap: var(--s-2);
		padding-top: var(--s-2);
	}
</style>
