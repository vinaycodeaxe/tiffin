// An incomplete number can collapse the preview above the field. Check focus after layout.
export function revealField({ target }: Event) {
	if (!(target instanceof HTMLInputElement) || target.type !== 'number') return;
	requestAnimationFrame(() => {
		if (document.activeElement === target)
			target.closest('label')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
	});
}
