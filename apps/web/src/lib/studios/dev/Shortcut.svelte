<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';

	let combination = $state('');

	function clear() {
		combination = '';
	}

	function show(event: KeyboardEvent) {
		if (
			event.currentTarget !== document.activeElement ||
			event.repeat ||
			event.isComposing ||
			event.key === 'Tab'
		)
			return;
		const modifiers = [
			event.ctrlKey && 'Control',
			event.altKey && 'Alt',
			event.shiftKey && 'Shift',
			event.metaKey && 'Meta'
		].filter(Boolean);
		const key = event.key === ' ' ? 'Space' : event.key;
		if (!modifiers.includes(key)) modifiers.push(/^[a-z]$/.test(key) ? key.toUpperCase() : key);
		combination = modifiers.join(' + ');
	}
</script>

<svelte:window onblur={clear} />

<Workspace>
	<section class="card panel" aria-label={tr('Shortcut pad')}>
		<h2>{tr('Hold a shortcut')}</h2>
		<p class="hint" id="shortcut-help">
			{tr(
				'Click or tab to the button, then hold a combination such as Shift and J. Release a key or move focus to clear it. Tab leaves the button. There is no history.'
			)}
		</p>
		<button
			type="button"
			aria-describedby="shortcut-help"
			onclick={(e) => e.currentTarget.focus()}
			onkeydown={show}
			onkeyup={clear}
			onblur={clear}
		>
			{tr('Focus to preview shortcuts')}
		</button>
		<div class="stage" role="status"><kbd>{combination || tr('No keys held')}</kbd></div>
		<p class="hint">
			{tr(
				'Use a physical keyboard. Browser, system and site shortcuts still work and may take focus. Some key combinations never reach a web page.'
			)}
		</p>
	</section>
</Workspace>

<style>
	button {
		min-height: 56px;
		border: 1px dashed var(--line-strong);
		border-radius: var(--r-btn);
		background: var(--tile);
		font-weight: 600;
		cursor: pointer;
	}
	button:focus {
		background: var(--primary-soft);
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	kbd {
		font-size: var(--fs-20);
		overflow-wrap: anywhere;
		text-align: center;
	}
</style>
