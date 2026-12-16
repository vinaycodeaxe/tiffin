/** Browser suites can consume gigabytes from the production site and model host. @param {string} base */
export function qaTarget(base) {
	const host = new URL(base).hostname.toLowerCase().replace(/\.+$/, '');
	if (
		/(^|\.)(tiffin\.tools|filekit\.page|workers\.dev|r2\.dev|azurestaticapps\.net)$/.test(host) &&
		process.env.ALLOW_LIVE_QA !== '1'
	)
		throw new Error(
			`Refusing live QA on ${host}. Serve the build locally with pnpm --filter web serve --mode swa. ` +
				'Use ALLOW_LIVE_QA=1 only for an intentional, narrowly scoped live check.'
		);
	return base.replace(/\/*$/, '/');
}
