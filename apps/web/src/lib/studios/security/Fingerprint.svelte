<script lang="ts">
	import { onMount } from 'svelte';
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { codeFor, drawing, PICTURE, readTraits, type TraitGroup } from './fingerprint';

	let { settle }: { settle?: (reading: Promise<unknown>) => void } = $props();
	let groups = $state.raw<TraitGroup[]>([]);
	let code = $state('');
	let isReading = $state(false);

	async function read() {
		isReading = true;
		groups = readTraits({
			yes: tr('Yes'),
			no: tr('No'),
			camera: tr('Cameras'),
			microphone: tr('Microphone')
		});
		code = await codeFor(groups);
		isReading = false;
	}
	onMount(() => settle?.(read()));

	/** The picture itself, so that people see what the code is about. */
	const picture = (node: HTMLElement) => {
		try {
			node.replaceChildren(drawing());
		} catch {
			node.remove();
		}
	};
	let report = $state('');
	$effect(() => {
		const [found, mine] = [groups, code];
		void Promise.all(
			found.map(async ({ title, traits }) => {
				const values = await Promise.all(traits.map((trait) => trait.value));
				const rows = traits.map(
					({ label }, i) => `- ${tr(label)}: ${values[i] || tr('Your browser doesn’t say.')}`
				);
				return [tr(title), ...rows].join('\n');
			})
		).then((parts) => {
			if (found === groups)
				report = [`${tr('Your browser’s code')}: ${mine}`, ...parts].join('\n\n');
		});
	});
</script>

<div class="studio" aria-busy={isReading}>
	<section class="card pane" aria-labelledby="fingerprint-code">
		<h2 id="fingerprint-code">{tr('Your browser’s code')}</h2>
		<p class="code mono" role="status" translate="no"><bdi>{code || '…'}</bdi></p>
		<p>
			{tr(
				'It’s made from everything below that stays the same. Write it down and open this page in a private window, or come back next week. If the code is the same, every website can recognise you just as easily.'
			)}
		</p>
		<p class="muted">
			{tr(
				'Nothing is sent or saved. That’s also why this page can’t say how rare your code is: for that, it would have to collect the codes of many people.'
			)}
		</p>
		<div class="row">
			<Button icon="refresh-cw" disabled={isReading} onclick={read}>{tr('Check again')}</Button>
			<CopyButton text={plain(report)} label={tr('Copy result')} size="md" />
		</div>
	</section>

	{#each groups as { title, tells, traits } (title)}
		<section class="card pane">
			<div>
				<h2>{tr(title)}</h2>
				<p class="muted">{tr(tells)}</p>
			</div>
			<dl>
				{#each traits as { label, value } (label)}
					<div>
						<dt>{tr(label)}</dt>
						<dd>
							{#await value}
								…
							{:then answer}
								{#if answer}
									<bdi translate="no">{answer}</bdi>
								{:else}
									<span class="muted">{tr('Your browser doesn’t say.')}</span>
								{/if}
							{/await}
							{#if label === PICTURE}
								<span class="picture" aria-hidden="true" {@attach picture}></span>
							{/if}
						</dd>
					</div>
				{/each}
			</dl>
			{#if title === 'Your languages and where you are'}
				<p>
					{tr(
						'Every website also sees your IP address, which gives away your provider and roughly where you are. This page asks nobody, so it can’t show it.'
					)}
				</p>
			{/if}
		</section>
	{/each}

	{#if groups.length}
		<div class="advice">
			<section class="card pane" aria-labelledby="fingerprint-helps">
				<h2 id="fingerprint-helps">{tr('What helps')}</h2>
				<ul>
					<li>
						{tr(
							'Brave, Firefox and the Tor Browser tell websites less, or something else each time. Safari does so in private windows, and everywhere for known trackers.'
						)}
					</li>
					<li>{tr('An ad blocker keeps many trackers from asking at all.')}</li>
					<li>
						{tr(
							'Few extra fonts, extensions and unusual settings. What others don’t have makes you stand out.'
						)}
					</li>
				</ul>
			</section>
			<section class="card pane" aria-labelledby="fingerprint-not">
				<h2 id="fingerprint-not">{tr('What doesn’t')}</h2>
				<ul>
					<li>{tr('Deleting cookies. Everything here stays the same.')}</li>
					<li>
						{tr(
							'A private window in Chrome or Edge. It forgets what you did, but looks much the same.'
						)}
					</li>
					<li>{tr('A VPN. It hides your IP address, but nothing that’s listed here.')}</li>
				</ul>
			</section>
		</div>
		<p class="muted">
			{tr(
				'For your exact location, camera, microphone, contacts and files, websites still have to ask.'
			)}
		</p>
	{/if}
</div>

<style>
	.studio,
	.pane {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}
	.studio {
		gap: var(--s-4);
	}
	.pane {
		align-content: start;
		gap: var(--s-3);
		padding: clamp(12px, 3vw, 24px);
	}
	h2 {
		font-size: var(--fs-20);
	}
	.code {
		font-size: clamp(1.35rem, 6vw, var(--fs-32));
		font-weight: 700;
		letter-spacing: 0.02em;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	dl {
		margin: 0;
	}
	dl div {
		display: grid;
		gap: 2px var(--s-4);
		padding-block: var(--s-2);
		border-block-end: 1px solid var(--line);
	}
	dl div:last-child {
		border: 0;
		padding-block-end: 0;
	}
	@media (width >= 640px) {
		dl div {
			grid-template-columns: 16rem minmax(0, 1fr);
		}
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	dd .muted {
		font-weight: 400;
	}
	.picture {
		display: block;
		margin-block-start: var(--s-2);
	}
	.picture :global(canvas) {
		max-inline-size: 100%;
		border: 1px solid var(--line);
		border-radius: 8px;
	}
	.advice {
		display: grid;
		gap: var(--s-4);
	}
	@media (width >= 800px) {
		.advice {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-inline-start: 1.2em;
	}
</style>
