<script lang="ts">
	import { phrase, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		readToolSettings,
		removeToolSettings,
		saveToolSettings,
		type SafeSettings,
		type SettingsTool
	} from '#lib/stores/tool-settings.js';
	import Button from './Button.svelte';

	let {
		tool,
		label,
		values,
		onrestore
	}: {
		tool: SettingsTool;
		label: string;
		values: SafeSettings;
		onrestore: (saved: SafeSettings) => void;
	} = $props();

	let saved = $state(false);
	let status = $state('');
	let error = $state<UiMessage>('');

	onMount(() => {
		let previous;
		try {
			previous = readToolSettings(tool);
		} catch {
			error = 'Could not read saved settings. You can still use this tool.';
			return;
		}
		if (previous) {
			onrestore(previous);
			saved = true;
			status = 'Saved settings applied.';
		}
	});

	function update(remove: boolean) {
		status = '';
		try {
			if (remove) removeToolSettings(tool);
			else saveToolSettings(tool, values);
			saved = !remove;
			error = '';
			status = remove ? 'Saved settings removed.' : 'Settings saved on this device.';
		} catch {
			error = phrase('Could not {value} settings. Check your browser storage settings.', {
				value: remove ? phrase('remove') : phrase('save')
			});
		}
	}
</script>

<div class="settings no-print">
	<span class="muted">
		{tr('Save {label} only on this device. No files or content.', { label })}
	</span>
	<Button size="sm" onclick={() => update(false)}>
		{tr('{value} settings', { value: saved ? tr('Update') : tr('Save') })}
	</Button>
	{#if saved || error}
		<Button size="sm" variant="ghost" onclick={() => update(true)}>
			{tr('Remove saved settings')}
		</Button>
	{/if}
	<span role="status">{tr(status)}</span>
	{#if error}<span role="alert">{tr(error)}</span>{/if}
</div>

<style>
	.settings {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
</style>
