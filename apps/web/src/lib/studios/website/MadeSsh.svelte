<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { copyTo, place, type MadeSsh } from '@tiffin/tools/security/ssh/use';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Code from './Code.svelte';
	import MadeFiles from './MadeFiles.svelte';

	let { made, onback, onclear }: { made: MadeSsh; onback: () => void; onclear: () => void } =
		$props();

	let system = $state<'unix' | 'windows'>('unix');
	onMount(() => {
		if (/win/i.test(navigator.platform)) system = 'windows';
	});
</script>

<div class="stack">
	<section class="card panel" aria-labelledby="files-h">
		<div class="row between">
			<h2 id="files-h">{tr('Your new files')}</h2>
			<div class="row">
				<Button size="sm" icon="chevron-left" onclick={onback}>{tr('Change the details')}</Button>
				<Button size="sm" variant="ghost" icon="trash" onclick={onclear}>{tr('Clear')}</Button>
			</div>
		</div>
		<MadeFiles files={made.files} />
		<div class="open">
			<h3>{tr('Public key')}</h3>
			<Code text={made.publicLine} name={tr('Public key')} />
		</div>
		<dl>
			<dt>{tr('Fingerprint of {name}', { name: made.file })}</dt>
			<dd><code dir="ltr">{made.prints.sha256}</code></dd>
			<dd><code dir="ltr">{made.prints.md5}</code></dd>
		</dl>
	</section>

	<section class="card panel" aria-labelledby="steps-h">
		<div class="row between">
			<h2 id="steps-h">{tr('Next steps')}</h2>
			<Segmented
				label={tr('Your computer')}
				bind:value={system}
				options={[
					{ value: 'unix', label: 'Mac or Linux' },
					{ value: 'windows', label: 'Windows' }
				]}
			/>
		</div>
		<ol>
			<li>
				<h3>{tr('Put both files where SSH looks for them')}</h3>
				<Code text={place(made.file, system === 'windows')} name=".ssh" />
				<p class="hint">
					{tr(
						'If you already have a file named {name}, it stays. Then give the new ones another name.',
						{ name: made.file }
					)}
				</p>
			</li>
			<li>
				<h3>{tr('Give the public key to the server')}</h3>
				<p>
					{tr(
						'On GitHub, GitLab and similar sites, open the settings of your account, then SSH keys, and paste the public key. For a server of your own:'
					)}
				</p>
				<Code text={copyTo(made.file, system === 'windows')} name="authorized_keys" />
			</li>
		</ol>
	</section>

	<section class="card panel">
		<details>
			<summary>{tr('The same with ssh-keygen')}</summary>
			<p class="hint">
				{tr('It makes the key on your computer, so that you don’t have to move the files.')}
			</p>
			<Code text={made.command} name="ssh-keygen" />
		</details>
	</section>
</div>

<style>
	.stack,
	.open {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	.open {
		gap: var(--s-2);
	}
	dl,
	dd {
		margin: 0;
	}
	dt {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd {
		overflow-wrap: anywhere;
	}
	ol {
		display: grid;
		gap: var(--s-6);
		margin: 0;
		padding: 0;
		list-style: none;
		counter-reset: step;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		counter-increment: step;
	}
	h3 {
		font-size: var(--fs-16);
	}
	li h3::before {
		content: counter(step) '. ';
	}
	summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
	details p {
		margin-bottom: var(--s-2);
	}
</style>
