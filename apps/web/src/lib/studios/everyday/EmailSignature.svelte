<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import {
		blankSignature,
		GMAIL_LIMIT,
		makeSignature,
		MAX_LINKS,
		sampleSignature,
		SIGNATURE_FONTS,
		type SignatureLink,
		type SignaturePart
	} from '@tiffin/tools/lib/email-signature';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Rows from '../business/Rows.svelte';
	import { evaluate } from '../data/desk';
	import Desk from '../maths/Desk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let details = $state(blankSignature());
	let copied = $state(false);
	const made = $derived(evaluate(() => makeSignature(details)));
	const started = $derived(!!details.name.trim() || !!details.logo.trim());

	$effect(() => {
		void made;
		copied = false;
	});

	/** Older browsers can only put formatted text on the clipboard while a copy event runs. */
	function copyEvent(html: string, text: string): boolean {
		const fill = (e: ClipboardEvent) => {
			e.preventDefault();
			e.stopImmediatePropagation();
			e.clipboardData?.setData('text/html', html);
			e.clipboardData?.setData('text/plain', text);
		};
		document.addEventListener('copy', fill, { capture: true, once: true });
		try {
			return document.execCommand('copy');
		} finally {
			document.removeEventListener('copy', fill, { capture: true });
		}
	}
	async function copy() {
		const { html, text } = made.result!;
		try {
			await navigator.clipboard.write([
				new ClipboardItem({
					'text/html': new Blob([html], { type: 'text/html' }),
					'text/plain': new Blob([text], { type: 'text/plain' })
				})
			]);
			copied = true;
		} catch {
			copied = copyEvent(html, text);
			if (!copied)
				toasts.show({
					kind: 'error',
					title: "Couldn't copy",
					body: 'Your browser blocked clipboard access — select the text and copy it manually.'
				});
		}
	}
</script>

{#snippet draw(part: SignaturePart)}
	{#if typeof part === 'string'}{part}{:else}
		<!-- Links only look like links here. A stray tap would leave the page and lose what was typed. -->
		{@const link = part.tag === 'a'}
		<svelte:element
			this={link ? 'span' : part.tag}
			{...link ? { style: part.attrs.style } : part.attrs}
		>
			{#each part.inside as inner, i (i)}{@render draw(inner)}{/each}
		</svelte:element>
	{/if}
{/snippet}

<Desk
	{takeFiles}
	title={tr('Your details')}
	output={tr('Your signature')}
	onreset={() => (details = blankSignature())}
>
	<label>
		{tr('Name')}
		<input class="input" autocomplete="name" maxlength="120" bind:value={details.name} />
	</label>
	<div class="fields">
		<label>
			{tr('Job title')}
			<input
				class="input"
				autocomplete="organization-title"
				maxlength="120"
				bind:value={details.role}
			/>
		</label>
		<label>
			{tr('Company')}
			<input
				class="input"
				autocomplete="organization"
				maxlength="120"
				bind:value={details.company}
			/>
		</label>
		<label>
			{tr('Phone')}
			<input
				class="input"
				type="tel"
				dir="ltr"
				autocomplete="tel"
				maxlength="120"
				bind:value={details.phone}
			/>
		</label>
		<label>
			{tr('Email')}
			<input
				class="input"
				type="text"
				inputmode="email"
				dir="ltr"
				autocomplete="email"
				autocapitalize="off"
				spellcheck="false"
				maxlength="120"
				bind:value={details.email}
			/>
		</label>
	</div>
	<label>
		{tr('Website')}
		<input
			class="input"
			inputmode="url"
			dir="ltr"
			autocomplete="url"
			autocapitalize="off"
			spellcheck="false"
			maxlength="500"
			placeholder="example.com"
			bind:value={details.website}
		/>
	</label>
	<label>
		{tr('Address')}
		<textarea
			class="input"
			dir="auto"
			rows="2"
			autocomplete="street-address"
			maxlength="500"
			bind:value={details.address}></textarea>
	</label>
	<div class="links">
		<Rows
			bind:items={details.links}
			label={tr('Link')}
			min={0}
			max={MAX_LINKS}
			create={() => ({ label: '', url: '' })}
		>
			{#snippet children(item: SignatureLink)}
				<div class="fields">
					<label>
						{tr('Text to show')}
						<input class="input" maxlength="60" placeholder="LinkedIn" bind:value={item.label} />
					</label>
					<label>
						{tr('Web address')}
						<input
							class="input"
							inputmode="url"
							dir="ltr"
							autocapitalize="off"
							autocomplete="off"
							spellcheck="false"
							maxlength="1000"
							bind:value={item.url}
						/>
					</label>
				</div>
			{/snippet}
		</Rows>
	</div>
	<label>
		{tr('Closing note')}
		<textarea class="input" dir="auto" rows="2" maxlength="500" bind:value={details.note}
		></textarea>
	</label>
	<label>
		{tr('Logo web address (optional)')}
		<input
			class="input"
			inputmode="url"
			dir="ltr"
			autocapitalize="off"
			autocomplete="off"
			spellcheck="false"
			maxlength="1000"
			placeholder="https://example.com/logo.png"
			aria-describedby="logo-help"
			bind:value={details.logo}
		/>
	</label>
	<p class="hint muted" id="logo-help">
		{tr(
			'Email apps load a logo from a website, and Tiffin doesn’t host pictures. Put yours on your own site first, then paste its address. This page never loads it, so the preview shows a box.'
		)}
	</p>
	<div class="fields">
		{#if details.logo.trim()}
			<label>
				{tr('Logo width in pixels')}
				<input
					class="input"
					type="number"
					min="16"
					max="400"
					step="1"
					bind:value={() => details.logoWidth, (v) => (details.logoWidth = v ?? 0)}
				/>
			</label>
		{/if}
		<label>
			{tr('Font')}
			<select class="input" bind:value={details.font}>
				{#each Object.keys(SIGNATURE_FONTS) as font (font)}<option>{font}</option>{/each}
			</select>
		</label>
		<label>
			{tr('Accent colour')}
			<input class="input colour" type="color" bind:value={details.accent} />
		</label>
	</div>
	{#if details.logo.trim()}
		<Segmented
			label={tr('Logo position')}
			bind:value={details.layout}
			options={[
				{ value: 'side', label: 'Beside the text' },
				{ value: 'stacked', label: 'Above the text' }
			]}
		/>
	{/if}
	{#snippet actions()}
		<Button icon="wand-sparkles" onclick={() => (details = sampleSignature())}>
			{tr('Try example')}
		</Button>
	{/snippet}
	{#snippet results()}
		{#if made.result}
			{@const { html, preview, text, readable } = made.result}
			<!-- Emails are white by default. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="paper" role="region" aria-label={tr('Preview')} tabindex="0">
				{@render draw(preview)}
			</div>
			{#if !readable}
				<p role="alert">{tr('This colour is hard to read on white. Choose a darker one.')}</p>
			{/if}
			{#if html.length > GMAIL_LIMIT}
				<p role="alert">
					{tr('This has {count} characters of HTML. Gmail accepts up to {limit}, so shorten it.', {
						count: html.length,
						limit: GMAIL_LIMIT
					})}
				</p>
			{/if}
			<div class="actions">
				<Button variant="primary" icon={copied ? 'check' : 'copy'} onclick={copy}>
					{copied ? tr('Copied') : tr('Copy signature')}
				</Button>
				<CopyButton text={html} size="md" label={tr('Copy HTML')} />
				<CopyButton {text} size="md" variant="ghost" label={tr('Copy plain text')} />
			</div>
			<p class="visually-hidden" aria-live="polite">
				{copied ? tr('Copied to clipboard') : ''}
			</p>
			<h3>{tr('Add it to your email')}</h3>
			<ol class="hint">
				<li>{tr('Choose Copy signature.')}</li>
				<li>
					{tr(
						'Open the signature settings in Gmail, Outlook or Apple Mail, and paste. In Apple Mail, turn off “Always match my default message font” first.'
					)}
				</li>
				<li>
					{tr(
						'Links don’t open in this preview. Send yourself a test, and try them on a phone and a computer.'
					)}
				</li>
			</ol>
			<details>
				<summary>{tr('HTML code')}</summary>
				<textarea
					class="input mono"
					dir="ltr"
					rows="8"
					readonly
					spellcheck="false"
					aria-label={tr('HTML code')}
					value={html}></textarea>
			</details>
		{:else if started}
			<p role="alert">{tr(made.error)}</p>
		{:else}
			<p>{tr('Enter your name to see the signature, or try the example.')}</p>
		{/if}
	{/snippet}
</Desk>

<style>
	.paper {
		padding: var(--s-4);
		overflow-x: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: #fff;
	}
	textarea.input:not(.mono) {
		font-family: var(--font-ui);
		font-size: var(--fs-16);
	}
	.links :global(legend) {
		padding: 0 var(--s-1);
		font-weight: 650;
	}
	.links {
		display: grid;
		gap: var(--s-3);
	}
	.links :global(fieldset) {
		display: grid;
		gap: var(--s-3);
		min-width: 0;
		margin: 0;
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.colour {
		padding: 4px;
		min-height: 44px;
	}
	ol {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding-inline-start: 1.3em;
	}
</style>
