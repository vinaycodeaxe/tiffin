<script lang="ts">
	import { tick } from 'svelte';
	import { direction, languages, locales, type Locale } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import Icon from './Icon.svelte';

	let open = $state(false);
	/** The other languages have their names too. */
	let named = $state(false);
	let dialog = $state<HTMLDialogElement>();
	const selected = $derived(language.pending ?? language.current);

	async function show() {
		open = true;
		await tick();
		if (!dialog) return;
		dialog.showModal();
		dialog.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
		// A phone takes a moment to find its fonts for ten scripts. The menu opens first, in its final size.
		requestAnimationFrame(() => setTimeout(() => (named = true)));
	}

	function choose(locale: Locale) {
		dialog?.close();
		void prefs.selectLanguage(locale);
	}

	function move(event: KeyboardEvent, index: number) {
		const buttons = dialog?.querySelectorAll<HTMLButtonElement>('[aria-pressed]');
		if (!buttons) return;
		const last = buttons.length - 1;
		const columns = buttons[0]?.offsetTop === buttons[1]?.offsetTop ? 2 : 1;
		const rtl = document.dir === 'rtl';
		if (event.key === 'Home') index = 0;
		else if (event.key === 'End') index = last;
		else if (event.key === 'ArrowDown')
			index = index + columns > last ? index % columns : index + columns;
		else if (event.key === 'ArrowUp')
			index = index < columns ? last - ((last - index) % columns) : index - columns;
		else if (event.key === (rtl ? 'ArrowLeft' : 'ArrowRight'))
			index = index === last ? 0 : index + 1;
		else if (event.key === (rtl ? 'ArrowRight' : 'ArrowLeft'))
			index = index === 0 ? last : index - 1;
		else return;
		event.preventDefault();
		buttons[index]?.focus();
	}
</script>

<button
	type="button"
	class="picker"
	aria-haspopup="dialog"
	title={tr('Interface language')}
	onclick={show}
>
	<Icon name="languages" />
	<span class="visually-hidden">{tr('Interface language')}: </span>
	<bdi lang={selected}>{languages[selected]}</bdi>
</button>
<span class="visually-hidden" role="status">
	{language.pending ? tr('Changing language…') : ''}
</span>

{#if open}
	<dialog
		bind:this={dialog}
		aria-labelledby="language-title"
		onclose={() => (open = false)}
		onclick={(e) => e.target === dialog && dialog?.close()}
	>
		<div class="panel">
			<div class="heading">
				<h2 id="language-title">{tr('Interface language')}</h2>
				<button type="button" aria-label={tr('Close')} onclick={() => dialog?.close()}>
					<Icon name="x" />
				</button>
			</div>
			<div class="choices">
				{#each locales as locale, index (locale)}
					<button
						type="button"
						lang={locale}
						aria-pressed={locale === selected}
						onclick={() => choose(locale)}
						onkeydown={(event) => move(event, index)}
					>
						{#if named || locale === selected}
							<bdi dir={direction(locale)}>{languages[locale]}</bdi>
						{/if}
						{#if locale === selected}<Icon name="check" size={18} />{/if}
					</button>
				{/each}
			</div>
		</div>
	</dialog>
{/if}

<style>
	button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border: 0;
		border-radius: var(--r-btn);
		background: transparent;
		cursor: pointer;
		min-width: 44px;
		min-height: 44px;
	}
	button:hover {
		color: var(--text);
		background: var(--tile);
	}
	.picker {
		flex: none;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	@media (width < 1240px) {
		.picker bdi {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
	dialog {
		padding: 0;
		border: 1px solid var(--line);
		border-radius: var(--r-sheet);
		background: var(--surface);
		color: var(--text);
		width: min(480px, 94vw);
		max-height: 85dvh;
		overflow: hidden;
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 55%);
	}
	.panel {
		display: flex;
		flex-direction: column;
		max-height: 84dvh;
		padding: var(--s-3);
	}
	.heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		padding-inline-start: var(--s-3);
		margin-bottom: var(--s-2);
	}
	h2 {
		font-size: var(--fs-20);
	}
	.choices {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 5px;
		gap: var(--s-1);
	}
	.choices button {
		/* Showing the language list mustn't fetch fonts for unselected scripts. */
		font-family: system-ui, sans-serif;
		justify-content: space-between;
		padding-inline: var(--s-3);
		text-align: start;
	}
	[aria-pressed='true'] {
		background: var(--primary-soft);
		color: var(--accent);
		font-weight: 600;
	}
</style>
