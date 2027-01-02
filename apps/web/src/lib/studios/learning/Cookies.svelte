<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { plainSigns } from '@tiffin/tools/security/lab/page';
	import { readToken, withClaims } from '@tiffin/tools/security/lab/token';

	/** The cookies in the made-up browser, which belong to its visitor. A token shows what's in it. */
	let { cookies = $bindable() }: { cookies: Record<string, string> } = $props();
	const quiet = { autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off' } as const;
	/** A new object each time: that's how the browser window hears of it. */
	const change = (name: string, value: string) => (cookies = { ...cookies, [name]: value });
</script>

<p class="hint">{tr('What you change here counts from the next page you open.')}</p>
{#each Object.entries(cookies) as [name, value] (name)}
	{@const token = name === 'token' ? readToken(value) : null}
	<div class="cookie">
		<label>
			<code lang="en">{name}</code>
			<input
				class="input"
				{...quiet}
				spellcheck="false"
				maxlength="2000"
				bind:value={() => value, (next: string) => change(name, plainSigns(next))}
			/>
		</label>
		{#if token}
			<dl>
				<div>
					<dt>1</dt>
					<dd><code>{token.head}</code></dd>
				</div>
				<div>
					<dt>2</dt>
					<dd>
						<textarea
							class="input"
							rows="3"
							aria-label={tr('Second part of the token')}
							{...quiet}
							spellcheck="false"
							maxlength="1000"
							bind:value={
								() => token.claims,
								(next: string) => change(name, withClaims(value, plainSigns(next)))
							}></textarea>
					</dd>
				</div>
				<div>
					<dt>3</dt>
					<dd>
						<span class="hint">{tr('Digital signature')}</span>
						<code>{token.signature}</code>
					</dd>
				</div>
			</dl>
		{/if}
	</div>
{:else}
	<p>{tr('No cookies')}</p>
{/each}

<style>
	.cookie {
		display: grid;
		gap: var(--s-3);
	}
	label {
		display: grid;
		grid-template-columns: minmax(56px, auto) minmax(0, 1fr);
		align-items: center;
		gap: var(--s-3);
	}
	code {
		overflow-wrap: anywhere;
	}
	.input {
		width: 100%;
		font-family: var(--font-mono);
	}
	dl {
		display: grid;
		gap: var(--s-2);
		margin: 0;
	}
	dl > div {
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr);
		gap: var(--s-2);
		align-items: start;
	}
	dt {
		width: 24px;
		border-radius: 999px;
		background: var(--tile);
		text-align: center;
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
	}
</style>
