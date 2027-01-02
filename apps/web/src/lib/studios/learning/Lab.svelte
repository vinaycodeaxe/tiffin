<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import { uiLabel } from '@tiffin/core';
	import { levels } from '@tiffin/tools/security/lab/levels';
	import { link } from '#lib/paths.js';
	import { publicUrl } from '#lib/site.js';
	import { readPractice, savePractice } from '#lib/stores/practice.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CardPreview from '../competition/CardPreview.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { drawPractice } from './card';
	import CodeChange from './CodeChange.svelte';
	import ShopWindow from './ShopWindow.svelte';
	import Told from './Told.svelte';

	/** The last page is after all levels. */
	const END = levels.length;
	const further = [
		{ place: 'PortSwigger Web Security Academy', url: 'https://portswigger.net/web-security' },
		{ place: 'OWASP Juice Shop', url: 'https://owasp.org/www-project-juice-shop/' },
		{ place: 'picoCTF', url: 'https://picoctf.org/' },
		{ place: 'OverTheWire', url: 'https://overthewire.org/wargames/' },
		{ place: 'TryHackMe', url: 'https://tryhackme.com/' }
	];
	const versions: { value: 'before' | 'repaired'; label: string }[] = [
		{ value: 'before', label: 'Before the repair' },
		{ value: 'repaired', label: 'After the repair' }
	];

	const saved = readPractice();
	let found = $state.raw(saved.found);
	let fixed = $state.raw(saved.fixed);
	let keep = $state(saved.kept);
	let failed = $state(false);
	/** Which level is open. Nothing is open at first. */
	let open = $state(-1);
	let hints = $state(0);
	let choice = $state(-1);
	let version = $state<'before' | 'repaired'>('before');
	let fill = $state.raw<() => void>();
	let heading = $state<HTMLElement>();
	let answer = $state<HTMLElement>();
	let shop = $state<HTMLElement>();

	const level = $derived(levels[open]);
	const ids = levels.map(({ id }) => id);
	const isFound = $derived(!!level && found.includes(level.id));
	const isFixed = $derived(!!level && fixed.includes(level.id));
	const repaired = $derived(ids.filter((id) => fixed.includes(id)).length);
	const next = $derived(ids.findIndex((id) => !fixed.includes(id)));
	const chosen = $derived(
		level?.fixes[isFixed && choice < 0 ? level.fixes.findIndex((fix) => fix.right) : choice]
	);

	function save() {
		failed = !savePractice({ found, fixed }, keep);
		if (failed) keep = false;
	}

	async function go(to: number) {
		open = to;
		hints = 0;
		choice = -1;
		version = 'before';
		await tick();
		heading?.focus({ preventScroll: true });
		heading?.scrollIntoView({ block: 'nearest' });
	}

	async function take(flag: string) {
		if (flag !== level?.flag) return;
		if (!isFound) {
			found = [...found, level.id];
			save();
		}
		await tick();
		answer?.focus({ preventScroll: true });
		answer?.scrollIntoView({ block: 'start' });
	}

	function choose(i: number) {
		choice = i;
		if (!level?.fixes[i]?.right) return;
		version = 'repaired';
		if (isFixed) return;
		fixed = [...fixed, level.id];
		save();
	}

	const standing = (id: string) =>
		fixed.includes(id)
			? tr('Found and repaired')
			: found.includes(id)
				? tr('Found, not repaired yet')
				: tr('Not found yet');
</script>

{#snippet remember()}
	<div>
		<label class="check">
			<input
				type="checkbox"
				bind:checked={
					() => keep,
					(value: boolean) => {
						keep = value;
						save();
					}
				}
			/>
			<span>{tr('Remember my progress on this device')}</span>
		</label>
		{#if failed}
			<p role="alert">{tr('This browser doesn’t let Tiffin save anything.')}</p>
		{/if}
	</div>
{/snippet}

<Workspace>
	<section class="card panel">
		{#if open < 0}
			<h2>{tr('Kettle Lane opens tomorrow')}</h2>
			<p>
				{tr(
					'Meera has built a website for her tea shop. Before it opens, she asks you in writing to look for its mistakes. There are {count}. Find each one, see why it works, and repair it.',
					{ count: levels.length }
				)}
			</p>
			<p>
				<Told
					text={uiLabel(
						'Each level hides a flag, which looks like {flag}. When you see it, press it.'
					)}
					code={{ flag: 'flag{…}' }}
				/>
				{tr(
					'The shop and its browser are made up. Nothing that you type is sent, and none of it runs as code.'
				)}
			</p>
			<div class="tile rules">
				<Icon name="scale" size={20} />
				<div>
					<p>
						<strong>{tr('Use this only on websites that are yours.')}</strong>
						{tr('For any other, you need written permission first, even if you mean well.')}
					</p>
					<p class="hint">
						{tr(
							'India: whoever opens a computer system without permission may have to pay compensation (Information Technology Act, section 43). If it was dishonest or fraudulent, the penalty is up to three years in prison, a fine of up to ₹5 lakh, or both (section 66).'
						)}
					</p>
				</div>
			</div>
			<div class="row">
				<Button
					variant="primary"
					size="lg"
					iconRight="arrow-right"
					onclick={() => go(next < 0 ? END : next)}
				>
					{found.length ? tr('Continue') : tr('Start')}
				</Button>
				{@render remember()}
			</div>
		{:else}
			<nav aria-label={tr('Levels')}>
				<ol>
					{#each levels as { id, title }, i (id)}
						<li>
							<button
								type="button"
								aria-current={open === i ? 'step' : undefined}
								aria-label="{i + 1}: {tr(title)}. {standing(id)}"
								title={tr(title)}
								onclick={() => go(i)}
							>
								{i + 1}
								{#if fixed.includes(id)}
									<span class="mark done"><Icon name="check" size={12} /></span>
								{:else if found.includes(id)}
									<span class="mark"><Icon name="flag" size={12} /></span>
								{/if}
							</button>
						</li>
					{/each}
					<li>
						<button
							type="button"
							aria-current={open === END ? 'step' : undefined}
							aria-label={tr('The end')}
							title={tr('The end')}
							onclick={() => go(END)}
						>
							<Icon name="trophy" size={18} />
						</button>
					</li>
				</ol>
			</nav>
		{/if}

		{#if level}
			{#key level.id}
				<div class="level">
					<div class="story">
						<h2 bind:this={heading} tabindex="-1">{open + 1}. {tr(level.title)}</h2>
						<p><Told text={level.body} code={level.code} /></p>
						<p class="task">
							<Icon name="flag" size={18} />
							<strong><Told text={level.task} code={level.code} /></strong>
						</p>
						{#if hints}
							<ol class="hints" aria-label={tr('Hints')}>
								{#each level.hints.slice(0, hints) as { hint } (hint)}
									<li><Told text={hint} code={level.code} /></li>
								{/each}
							</ol>
						{/if}
						{#if hints < level.hints.length}
							<div>
								<Button size="sm" onclick={() => hints++}>
									{hints ? tr('Show the next hint') : tr('Show a hint')}
								</Button>
							</div>
						{:else if fill}
							<div>
								<Button size="sm" icon="wand-sparkles" onclick={fill}>
									{tr('Fill it in for me')}
								</Button>
							</div>
						{/if}
					</div>

					<div class="shop" bind:this={shop}>
						{#if isFixed}
							<div>
								<Segmented options={versions} bind:value={version} label={tr('The shop')} />
							</div>
						{/if}
						{#key version}
							<ShopWindow
								bind:fill
								{level}
								fixed={version === 'repaired'}
								wanted={!isFound && version === 'before'}
								onflag={take}
							/>
						{/key}
					</div>

					{#if isFound}
						<div class="answer">
							<h2 class="success" bind:this={answer} tabindex="-1">
								<Icon name="circle-check" size={22} />
								{tr('You found it')}
							</h2>
							<h3>{tr('Why it worked')}</h3>
							<p><Told text={level.why} code={level.code} /></p>
							<p class="hint">
								{tr('To read more, search for:')}
								<span lang="en" dir="ltr">{level.term}</span>
							</p>

							<h3 id="repair">{tr('What repairs it?')}</h3>
							<ul class="fixes" aria-labelledby="repair">
								{#each level.fixes as fix, i (fix.label)}
									<li>
										<button type="button" aria-pressed={chosen === fix} onclick={() => choose(i)}>
											<Told text={fix.label} code={level.code} />
										</button>
									</li>
								{/each}
							</ul>
							<div role="status">
								{#if chosen}
									<p class="tile feedback">
										<Icon name={chosen.right ? 'circle-check' : 'x'} size={20} />
										<span>
											<strong>
												{chosen.right ? tr('This repairs it.') : tr('This doesn’t repair it.')}
											</strong>
											<Told text={chosen.why} code={level.code} />
										</span>
									</p>
								{/if}
							</div>

							{#if isFixed}
								<CodeChange before={level.before} after={level.after} />
								<p>{tr('The shop above runs the repaired code now. Try the same again.')}</p>
								<div class="row">
									<Button variant="primary" iconRight="arrow-right" onclick={() => go(open + 1)}>
										{open + 1 < END ? tr('Next level') : tr('The end')}
									</Button>
									<Button onclick={() => shop?.scrollIntoView({ block: 'start' })}>
										{tr('Back to the shop')}
									</Button>
								</div>
							{/if}
						</div>
					{/if}
				</div>
			{/key}
		{:else if open === END}
			<h2 bind:this={heading} tabindex="-1">
				{repaired === END
					? tr('All mistakes are repaired. Kettle Lane can open.')
					: tr('{count} of {total} mistakes repaired', { count: repaired, total: END })}
			</h2>
			{#if repaired}
				<CardPreview
					draw={(canvas: HTMLCanvasElement) =>
						drawPractice(canvas, {
							name: tr('Web security practice lab'),
							repaired: tr('Mistakes found and repaired'),
							count: repaired,
							total: END,
							place: publicUrl('/tools/web-security-practice-lab').replace(/^https?:\/\//, '')
						})}
					label={tr('{count} of {total} mistakes repaired', { count: repaired, total: END })}
					name="practice-lab"
				/>
			{/if}
			{#if next >= 0}
				<div>
					<Button variant="primary" iconRight="arrow-right" onclick={() => go(next)}>
						{tr('Continue')}
					</Button>
				</div>
			{/if}
			<h3>{tr('Where to go on')}</h3>
			<p>
				{tr(
					'These places are made for practice, and you may test them within their rules. Anywhere else, get permission in writing first.'
				)}
			</p>
			<ul class="further">
				{#each further as { place, url } (url)}
					<li><a href={url} target="_blank" rel="noopener noreferrer" lang="en">{place}</a></li>
				{/each}
				<li><a href={link('/tools/privacy-mini-ctf')}>{tr('Privacy mini-CTF')}</a></li>
			</ul>
			{@render remember()}
		{/if}
	</section>
</Workspace>

<style>
	p,
	li {
		max-inline-size: 72ch;
	}
	h3 {
		font-size: var(--fs-16);
	}
	h2:focus {
		outline: none;
	}
	.rules {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--s-3);
	}
	.rules > div {
		display: grid;
		gap: var(--s-2);
	}
	nav ol {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	nav button {
		position: relative;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: var(--surface);
		color: var(--text);
		font: 600 var(--fs-14) var(--font-ui);
		cursor: pointer;
	}
	nav button:hover {
		background: var(--tile-hover);
	}
	nav button[aria-current] {
		border-color: var(--primary);
		background: var(--primary);
		color: var(--on-primary);
	}
	.mark {
		position: absolute;
		inset-block-end: -4px;
		inset-inline-end: -4px;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 2px solid var(--surface);
		border-radius: 999px;
		background: var(--muted);
		color: var(--surface);
	}
	.mark.done {
		background: var(--success);
	}
	.level,
	.story,
	.shop,
	.answer {
		display: grid;
		align-content: start;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	.story {
		gap: var(--s-3);
	}
	@media (min-width: 900px) {
		.level {
			grid-template-columns: minmax(260px, 34%) minmax(0, 1fr);
			gap: var(--s-5);
		}
		.answer {
			grid-column: 1 / -1;
		}
	}
	.shop,
	.answer h2 {
		scroll-margin-top: calc(var(--header-h) + 12px);
	}
	.task {
		display: flex;
		align-items: flex-start;
		gap: var(--s-2);
	}
	.task :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--accent);
	}
	.hints {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-inline-start: 1.4em;
	}
	.answer {
		padding-top: var(--s-4);
		border-top: 1px solid var(--line);
	}
	.success {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.success :global(svg) {
		color: var(--success);
	}
	.fixes {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.fixes button {
		width: 100%;
		min-height: 44px;
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.fixes button:hover {
		background: var(--tile-hover);
	}
	.fixes button[aria-pressed='true'] {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	[role='status']:empty {
		display: none;
	}
	.feedback {
		display: flex;
		align-items: flex-start;
		gap: var(--s-2);
	}
	.feedback :global(svg) {
		flex: none;
		margin-top: 2px;
	}
	.further {
		display: grid;
		margin: 0;
		padding-inline-start: 1.2em;
	}
	.further a {
		display: inline-block;
		padding: 6px 0;
	}
</style>
