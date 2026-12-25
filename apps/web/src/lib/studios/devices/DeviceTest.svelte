<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';
	import { DeviceList } from './access.svelte.js';
	import Camera from './Camera.svelte';
	import Microphone from './Microphone.svelte';
	import Speakers from './Speakers.svelte';

	const devices = new DeviceList();
	/** The chosen speakers also play back the microphone test. */
	let sink = $state('');
</script>

<Workspace>
	<div class="tests">
		<Microphone {devices} {sink} />
		<Camera {devices} />
		<Speakers {devices} bind:sink />
	</div>
	<p class="hint">
		{tr(
			'Sound and pictures stay on this page. Nothing is saved or sent, and leaving the page turns everything off.'
		)}
	</p>
</Workspace>

<style>
	.tests {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	@media (min-width: 900px) {
		.tests {
			grid-template: auto 1fr / repeat(2, minmax(0, 1fr));
		}
		/* The camera's picture is the tallest: it stands beside the other two. */
		.tests > :global(:nth-child(2)) {
			grid-area: 1 / 2 / span 2;
		}
	}
</style>
