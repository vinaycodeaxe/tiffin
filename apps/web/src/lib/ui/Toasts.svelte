<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Icon from './Icon.svelte';

	const ICON = {
		info: 'info',
		success: 'circle-check',
		error: 'triangle-exclamation-point',
		celebrate: 'sparkles'
	} as const;
</script>

<div class="toasts" role="region" aria-label={tr('Notifications')} aria-live="polite">
	{#each toasts.items as t (t.id)}
		<div class="toast {t.kind}" role={t.kind === 'error' ? 'alert' : 'status'}>
			<span class="ic"><Icon name={ICON[t.kind]} size={18} /></span>
			<div class="body">
				<strong>{tr(t.title)}</strong>
				{#if t.body}<p>{tr(t.body)}</p>{/if}
			</div>
			{#if t.action}
				<button class="act" type="button" onclick={() => (t.action!.run(), toasts.dismiss(t.id))}>
					{tr(t.action.label)}
				</button>
			{/if}
			<button
				class="x"
				type="button"
				aria-label={tr('Dismiss')}
				onclick={() => toasts.dismiss(t.id)}
			>
				<Icon name="x" size={16} />
			</button>
		</div>
	{/each}
</div>

<style>
	.toasts {
		position: fixed;
		z-index: 60;
		inset-inline-end: 16px;
		bottom: calc(16px + env(safe-area-inset-bottom));
		display: grid;
		gap: 8px;
		width: min(380px, calc(100vw - 32px));
	}
	/* On the other side than the main button of a tool (RunPanel), and too narrow to reach a result's Download button. */
	@media (width >= 960px) {
		:global(body:has(aside > .run)) .toasts {
			inset-inline: 16px auto;
			width: min(380px, 30vw);
		}
	}
	.toast {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 12px 12px 12px 14px;
		border-radius: 14px;
		background: var(--glass);
		backdrop-filter: blur(16px) saturate(140%);
		border: 1px solid var(--line);
		box-shadow: var(--shadow-2);
		animation: in 260ms var(--ease-spring) both;
	}
	@keyframes in {
		from {
			opacity: 0;
			transform: translateY(var(--from, 10px)) scale(0.98);
		}
	}
	/* Under the header: at the bottom are the tabs and the main button or a result's Download button. */
	@media (width < 960px) {
		.toasts {
			--from: -10px;
			top: calc(var(--header-h) + 8px);
			bottom: auto;
		}
		/* Below the offer to update, which has the same place. */
		:global(body:has(.update[role='status'])) .toasts {
			top: calc(var(--header-h) + 72px);
		}
	}
	.ic {
		margin-top: 1px;
		color: var(--muted);
	}
	.success .ic {
		color: var(--success);
	}
	.error .ic {
		color: var(--danger);
	}
	.celebrate .ic {
		color: var(--accent);
	}
	.body {
		flex: 1;
		min-width: 0;
		font-size: var(--fs-14);
	}
	.body p {
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.act,
	.x {
		border: 0;
		background: none;
		color: var(--muted);
		cursor: pointer;
		border-radius: 8px;
		min-height: 32px;
		padding: 0 8px;
	}
	.act {
		color: var(--accent);
		font-weight: 600;
	}
	.x:hover {
		color: var(--text);
		background: var(--tile);
	}
</style>
