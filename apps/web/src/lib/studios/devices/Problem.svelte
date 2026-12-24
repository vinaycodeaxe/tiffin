<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { UiMessage } from '@tiffin/core';

	let { message, blocked }: { message: UiMessage; blocked: boolean } = $props();
</script>

<p role="alert">{tr(message)}</p>
{#if blocked}
	<details open>
		<summary>{tr('How to allow access')}</summary>
		<ul>
			<li>
				{tr(
					'Chrome, Edge and similar: select the icon beside the address, turn on the microphone or camera, then reload this page.'
				)}
			</li>
			<li>
				{tr('Firefox: select the permission icon beside the address and remove the block.')}
			</li>
			<li>
				{tr('Safari on a Mac: open the settings for this website in the Safari menu.')}
			</li>
			<li>
				{tr('iPhone or iPad: open the page menu in the address bar, then Website Settings.')}
			</li>
			<li>
				{tr(
					'Still blocked? Check that your browser may use them in the privacy settings of your computer or phone.'
				)}
			</li>
		</ul>
	</details>
{/if}

<style>
	summary {
		min-height: 44px;
		align-content: center;
		cursor: pointer;
		font-weight: 600;
	}
	ul {
		margin: 0;
		padding-inline-start: 1.2em;
		display: grid;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
</style>
