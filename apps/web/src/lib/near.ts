import type { Attachment } from 'svelte/attachments';

/** Says when something is on the screen or close to it, and when it's gone again. */
export function near(told: (near: boolean) => void): Attachment {
	return (node) => {
		const watcher = new IntersectionObserver((entries) => told(entries.at(-1)!.isIntersecting), {
			rootMargin: '300px'
		});
		watcher.observe(node);
		return () => watcher.disconnect();
	};
}
