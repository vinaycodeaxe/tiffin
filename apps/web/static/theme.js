// Applies saved display preferences before first paint (no flash). External file so CSP stays strict.
(function () {
	try {
		var p = JSON.parse(localStorage.getItem('tiffin:prefs') || '{}');
		var d = document.documentElement;
		var theme = p.theme === 'light' || p.theme === 'system' ? p.theme : 'dark';
		if (theme === 'system') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
		d.dataset.theme = theme;
		document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#0E0F12' : '#F7F8FA';
		if (p.calm === true) d.dataset.calm = 'true';
		if (p.hyperlegible === true) d.dataset.font = 'hyper';
	} catch (e) {
		/* private mode or blocked storage: defaults apply */
	}
})();
