// Applies display preferences before first paint (no flash). External file so CSP stays strict.
(function () {
	var p = {};
	try {
		p = JSON.parse(localStorage.getItem('tiffin:prefs') || '{}') || {};
	} catch (e) {
		/* private mode or blocked storage: follow the device */
	}
	var d = document.documentElement;
	var theme = p.theme;
	if (theme !== 'dark' && theme !== 'light')
		theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
	d.dataset.theme = theme;
	document.querySelector('meta[name="theme-color"]').content =
		theme === 'dark' ? '#0E0F12' : '#F7F8FA';
	if (p.calm === true) d.dataset.calm = 'true';
	if (p.hyperlegible === true) d.dataset.font = 'hyper';
})();
