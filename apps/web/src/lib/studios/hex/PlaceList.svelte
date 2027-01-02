<script lang="ts">
	/** A list of places in the file that can be a hundred thousand long. Only the ones on screen are drawn. */
	interface Item {
		place: string;
		text: string;
		/** What kind it is, in a word. */
		tag?: string;
	}
	interface Props {
		label: string;
		count: number;
		item: (index: number) => Item;
		/** Shows it in the file. */
		onpick: (index: number) => void;
		current?: number;
	}
	let { label, count, item, onpick, current = $bindable(-1) }: Props = $props();

	const ROW = 40;
	const SPARE = 6;
	const id = $props.id();
	let list: HTMLDivElement;
	let top = $state(0);
	let view = $state(0);
	const first = $derived(Math.max(0, Math.floor(top / ROW) - SPARE));
	const shown = $derived(
		Math.max(0, Math.min(count, Math.ceil((top + view) / ROW) + SPARE) - first)
	);

	function pick(index: number) {
		current = Math.max(0, Math.min(index, count - 1));
		const at = current * ROW;
		if (at < list.scrollTop) list.scrollTop = at;
		else if (at + ROW > list.scrollTop + view) list.scrollTop = at + ROW - view;
		onpick(current);
	}
	function onkeydown(event: KeyboardEvent) {
		const page = Math.max(1, Math.floor(view / ROW) - 1);
		const to = {
			ArrowDown: current + 1,
			ArrowUp: current - 1,
			PageDown: current + page,
			PageUp: current - page,
			Home: 0,
			End: count - 1,
			Enter: current
		}[event.key];
		if (to === undefined || !count) return;
		event.preventDefault();
		pick(to);
	}
	$effect(() => {
		// Whatever moved the current one, it's on screen.
		const at = current * ROW;
		if (!list || current < 0 || (at >= list.scrollTop && at + ROW <= list.scrollTop + view)) return;
		list.scrollTop = Math.max(0, at - view / 2);
	});
</script>

<div
	class="list"
	role="listbox"
	aria-label={label}
	aria-activedescendant={current >= first && current < first + shown
		? `${id}-${current}`
		: undefined}
	tabindex="0"
	bind:this={list}
	bind:clientHeight={view}
	onscroll={() => (top = list.scrollTop)}
	{onkeydown}
>
	<div class="all" role="presentation" style:height="{count * ROW}px">
		{#each { length: shown } as _, i (first + i)}
			{@const index = first + i}
			{@const { place, text, tag } = item(index)}
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div
				class="item"
				id="{id}-{index}"
				role="option"
				tabindex="-1"
				aria-selected={index === current}
				aria-setsize={count}
				aria-posinset={index + 1}
				style:top="{index * ROW}px"
				onclick={() => pick(index)}
			>
				<code class="place">{place}</code>
				<bdi class="text">{text}</bdi>
				{#if tag}<span class="tag muted">{tag}</span>{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	.list {
		max-height: var(--list, 380px);
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		overscroll-behavior: contain;
	}
	.all {
		position: relative;
	}
	.item {
		position: absolute;
		inset-inline: 0;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		height: 40px;
		padding-inline: var(--s-3);
		border-bottom: 1px solid var(--line);
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.item:hover {
		background: var(--tile);
	}
	.item[aria-selected='true'] {
		background: var(--primary-soft);
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.place {
		flex: none;
		color: var(--muted);
	}
	.text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: pre;
		font-family: var(--font-mono);
		font-size: 0.92em;
	}
	.tag {
		flex: none;
		font-size: var(--fs-12);
	}
</style>
