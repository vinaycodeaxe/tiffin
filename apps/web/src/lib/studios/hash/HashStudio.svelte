<script lang="ts">
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { identifiedCsv, identifyLines, type Guess } from '@tiffin/tools/lib/hash-kinds';
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';

	const LINES = 5000;
	const SHOWN = 30;
	/** A list as somebody might have it, with a text that isn't a hash. */
	const SAMPLE = [
		'6d0412ab6feb77b9b87dae2c8512cbc0',
		'$2y$05$H2N7uMsXi6.o3eMzG8jYZ.yF5x.hwR3z4QKCXjokK8UV.ie3wCLwi',
		'$argon2id$v=19$m=65536,t=3,p=4$Wf/piTkRTuR9E9pusO+HJg$02TCq1L6SXzHHuEtNz1SVFs6xzhUBsKwUrOoga6OOCs',
		'asha:$y$j9T$F5Jx5fExrKuPp53xLKQ..1$X3DX6M94c7o.9agCG9G317fhZg9SqC.5i5rd.RhAtQ7:19700:0:99999:7:::',
		'3c8b16c1447b1693ec84673956b839ca8e1b1ca2e71be2a66a0f31220b4baa9b  menu.pdf',
		'*9F2B80DA09ACD9F7915DA2775762CFE1732CE3C6',
		'6ba7b810-9dad-11d1-80b4-00c04fd430c8'
	].join('\n');
	const PASSWORDS: Record<NonNullable<Guess['passwords']>, { icon: string; text: UiMessage }> = {
		good: { icon: 'check', text: uiLabel('A good choice today.') },
		low: {
			icon: 'triangle-exclamation-point',
			text: uiLabel('Made for it, but set too low. OWASP advises: {wanted}')
		},
		old: {
			icon: 'triangle-exclamation-point',
			text: uiLabel('Made for it, but too fast by now. Argon2id or bcrypt take its place.')
		},
		fast: {
			icon: 'x',
			text: uiLabel('Not made for it. A graphics card tries billions of guesses each second.')
		}
	};
	const FILES: Record<NonNullable<Guess['files']>, UiMessage> = {
		good: uiLabel('Good for checking files and signatures.'),
		broken: uiLabel('Shows damage. But somebody can make two files with the same value.'),
		accidents: uiLabel('Only shows accidental changes.')
	};

	const downloads = studioDownloads();
	let text = $state('');
	let most = $state(SHOWN);
	let field = $state<HTMLTextAreaElement>();
	const lines = $derived(text.split('\n'));
	const look = identifyLines();
	const found = $derived(look(lines.slice(0, LINES)));
	/** How often each kind is there, the most frequent first. */
	const kinds = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew each time
		const counts = new Map<string, number>();
		for (const { guesses } of found) {
			const name = tr(guesses[0]?.name ?? 'Unknown');
			counts.set(name, (counts.get(name) ?? 0) + 1);
		}
		return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
	});

	function sample() {
		text = SAMPLE;
		field?.focus({ preventScroll: true });
	}
	const save = () =>
		downloads.save({
			name: 'hashes.csv',
			type: 'text/csv',
			blob: new Blob([identifiedCsv(found, (text) => plain(tr(text)))], { type: 'text/csv' })
		});
</script>

<div class="desk">
	<section class="card">
		<div class="head">
			<label for="hash-text">{tr('Hashes, one on each line')}</label>
			{#if text}
				<Button
					size="sm"
					icon="x"
					onclick={() => {
						text = '';
						field?.focus();
					}}
				>
					{tr('Clear')}
				</Button>
			{:else}
				<Button size="sm" icon="play" onclick={sample}>{tr('Try a sample')}</Button>
			{/if}
		</div>
		<textarea
			id="hash-text"
			class="input code"
			rows="6"
			spellcheck="false"
			autocapitalize="off"
			autocomplete="off"
			placeholder="$2b$12$…"
			bind:this={field}
			bind:value={text}
			oninput={() => (most = SHOWN)}></textarea>
		<p class="hint muted">
			{tr('This only names the kind. It doesn’t look for the text or password behind a hash.')}
		</p>
		{#if lines.length > LINES}
			<p role="status">
				{tr('First {count} lines shown.', { count: LINES.toLocaleString(language.intl) })}
			</p>
		{/if}
		{#if found.length > 1}
			<div class="head">
				<h2>{tr('Kinds')}</h2>
				<Button size="sm" icon="download" onclick={save}>{tr('Save as CSV')}</Button>
			</div>
			<ul class="kinds">
				{#each kinds as { name, count } (name)}
					<li><bdi>{name}</bdi> <strong>{count.toLocaleString(language.intl)}</strong></li>
				{/each}
			</ul>
		{/if}
	</section>

	{#if found.length}
		<ol>
			{#each found.slice(0, most) as { line, hash, guesses: [first, ...others] } (line)}
				<li class="card">
					{#if first}
						<div class="title">
							<h3><bdi>{tr(first.name)}</bdi></h3>
							<span class={{ fit: true, sure: first.sure }}>
								<Icon name={first.sure ? 'check' : 'search'} size={14} />
								{first.sure ? tr('Clear match') : tr('Most likely')}
							</span>
						</div>
					{:else}
						<h3>{tr('Unknown')}</h3>
					{/if}
					<code class="hash">{hash}</code>
					{#if !first}
						<p>{tr('It has no length or sign of a kind that’s known here. It may be cut off.')}</p>
					{:else}
						<p>
							{tr(first.why)}
							{#if others.length}{tr('Others look the same, so this is a guess.')}{/if}
						</p>
						{#if first.where || first.passwords || first.files || first.parts.length}
							<dl>
								{#if first.where}
									<div>
										<dt>{tr('Used by')}</dt>
										<dd><bdi>{tr(first.where)}</bdi></dd>
									</div>
								{/if}
								{#if first.passwords}
									{@const { icon, text: verdict } = PASSWORDS[first.passwords]}
									<div>
										<dt>{tr('For passwords')}</dt>
										<dd class={first.passwords}>
											<Icon name={icon} size={16} />
											<span>{tr(verdict, { wanted: first.wanted ? tr(first.wanted) : '' })}</span>
										</dd>
									</div>
								{/if}
								{#if first.files}
									<div>
										<dt>{tr('For files')}</dt>
										<dd>{tr(FILES[first.files])}</dd>
									</div>
								{/if}
								{#each first.parts as [name, value], i (i)}
									<div>
										<dt>{tr(name)}</dt>
										<dd><code>{value}</code></dd>
									</div>
								{/each}
							</dl>
						{/if}
						{#if first.note}<p class="muted">{tr(first.note)}</p>{/if}
						{#if others.length}
							<div class="others">
								<h4>{tr('Also possible')}</h4>
								<ul>
									{#each others as { name, where }, i (i)}
										<li>
											<bdi>{tr(name)}</bdi>
											{#if where}<span class="muted">{tr(where)}</span>{/if}
										</li>
									{/each}
								</ul>
							</div>
						{/if}
					{/if}
				</li>
			{/each}
		</ol>
		{#if found.length > most}
			<div>
				<Button onclick={() => (most += SHOWN)}>
					{tr('Show more ({count} left)', {
						count: (found.length - most).toLocaleString(language.intl)
					})}
				</Button>
			</div>
		{/if}
	{/if}
</div>

<style>
	.desk {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: var(--s-4);
	}
	.card {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding: clamp(12px, 2.5vw, 20px);
	}
	.head,
	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	label {
		font-weight: 600;
	}
	textarea {
		width: 100%;
		min-height: 120px;
		overflow-wrap: anywhere;
	}
	h2 {
		font-size: var(--fs-16);
	}
	h3 {
		font-size: var(--fs-20);
	}
	h4 {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	p,
	ol,
	ul,
	dl,
	dd {
		margin: 0;
	}
	ol,
	ul {
		padding: 0;
		list-style: none;
	}
	ol {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
		align-items: start;
		gap: var(--s-3);
	}
	.kinds {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	.kinds li {
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--tile);
	}
	.fit {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.sure {
		color: var(--success);
	}
	.hash {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		overflow: hidden;
		overflow-wrap: anywhere;
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	dl {
		display: grid;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	dl div {
		display: grid;
		grid-template-columns: minmax(0, 7.5rem) minmax(0, 1fr);
		gap: var(--s-2);
	}
	dt {
		color: var(--muted);
	}
	dd {
		overflow-wrap: anywhere;
	}
	dd:has(> :global(svg)) {
		display: flex;
		gap: 6px;
	}
	dd > :global(svg) {
		flex: none;
		margin-top: 2px;
	}
	.good > :global(svg) {
		color: var(--success);
	}
	.low > :global(svg),
	.old > :global(svg) {
		color: var(--warning);
	}
	.fast > :global(svg) {
		color: var(--danger);
	}
	.others {
		display: grid;
		gap: var(--s-2);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.others ul {
		display: flex;
		flex-wrap: wrap;
		gap: 4px var(--s-4);
	}
</style>
