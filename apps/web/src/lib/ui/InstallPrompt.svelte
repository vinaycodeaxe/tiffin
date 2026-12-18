<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { install } from '#lib/stores/install.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import TiffinMark from './TiffinMark.svelte';
</script>

{#if install.suggest}
	<aside class="install card" aria-label={tr('Install Tiffin')}>
		<span class="mark"><TiffinMark size={30} /></span>
		<div class="body">
			<strong>
				{tr('Keep Tiffin on your {value}', {
					value: install.platform === 'desktop' ? tr('dock') : tr('home screen')
				})}
			</strong>
			{#if install.platform === 'ios' && !install.canPrompt}
				<p>
					{tr('Tap')}
					<Icon name="share-2" size={14} />
					{tr('Share, then')} <b>{tr('Add to Home Screen')}</b>{tr(
						". Installed, the tools you've used work offline, safe from Safari's 7-day cleanup."
					)}
				</p>
			{:else}
				<p>{tr("One tap, no app store. Opens like an app, and tools you've used work offline.")}</p>
			{/if}
		</div>
		<div class="act">
			{#if install.canPrompt}<Button size="sm" variant="primary" onclick={() => install.prompt()}>
					{tr('Install')}
				</Button>{/if}
			<Button size="sm" variant="ghost" onclick={() => install.dismiss()}>{tr('Not now')}</Button>
		</div>
	</aside>
{/if}

<style>
	.install {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 14px;
		animation: in 300ms var(--ease-spring) both;
	}
	@keyframes in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
	.mark {
		color: var(--text);
	}
	.body {
		flex: 1;
		font-size: var(--fs-14);
	}
	.body p {
		color: var(--muted);
	}
	.body :global(svg) {
		display: inline;
		vertical-align: -2px;
	}
	.act {
		display: flex;
		gap: 4px;
	}
	@media (max-width: 560px) {
		.install {
			flex-wrap: wrap;
		}
		.act {
			width: 100%;
			justify-content: flex-end;
		}
	}
</style>
