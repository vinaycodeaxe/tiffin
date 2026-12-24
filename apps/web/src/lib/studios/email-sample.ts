/** A made-up email that has a bit of everything: a picture inside it, a remote one, a misleading link and two files. */
import type { TFile } from '@tiffin/core';
import { makeFile } from '@tiffin/tools/lib/util';

const base64 = (text: string) =>
	btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/.{76}/g, '$&\r\n');

const MAP = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140" viewBox="0 0 320 140"><rect width="320" height="140" rx="12" fill="#dff0c8"/><path d="M0 100Q90 60 170 90T320 60V140H0Z" fill="#8fbf6a"/><path d="M20 40H300M150 0V140" stroke="#fff" stroke-width="10"/><circle cx="150" cy="40" r="12" fill="#d1495b"/><text x="172" y="30" font-family="sans-serif" font-size="16" fill="#22331a">Meet here</text></svg>`;

const HTML = `<html><head><style>body{color:#fff}</style></head><body>
<div style="display:none">A line only the inbox preview shows</div>
<p>Hello everyone,</p>
<p>The picnic is on <b>Saturday at 11:00</b>. Please bring:</p>
<ul><li>Something to share</li><li>A water bottle</li><li>धूप से बचने के लिए टोपी</li></ul>
<p><img src="cid:map@example.com" alt="Map with a red dot at the north gate"></p>
<p>The menu is at <a href="https://menus.example.net/picnic?from=mail">www.example.com/menu</a>.</p>
<p>See you there,<br>Meera</p>
<img src="https://tracker.example.net/open.gif?id=42" width="1" height="1">
</body></html>`;

const LIST = 'Item,Who brings it\r\nLemon rice,Meera\r\nFruit,Imran\r\nPlates,Asha\r\n';

const lines = [
	'From: "Meera Rao" <meera@example.com>',
	'To: Picnic group <picnic@example.com>',
	'Cc: "Asha Kulkarni" <asha@example.com>',
	`Subject: =?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode('Picnic on Saturday 🧺')))}?=`,
	'Date: Thu, 12 Mar 2026 18:20:00 +0530',
	'Message-ID: <picnic-2026@example.com>',
	'MIME-Version: 1.0',
	'Content-Type: multipart/mixed; boundary="outer"',
	'',
	'--outer',
	'Content-Type: multipart/related; boundary="inner"',
	'',
	'--inner',
	'Content-Type: text/html; charset=utf-8',
	'Content-Transfer-Encoding: base64',
	'',
	base64(HTML),
	'--inner',
	'Content-Type: image/svg+xml; name="map.svg"',
	'Content-Transfer-Encoding: base64',
	'Content-ID: <map@example.com>',
	'Content-Disposition: inline; filename="map.svg"',
	'',
	base64(MAP),
	'--inner--',
	'--outer',
	'Content-Type: text/csv; name="who-brings-what.csv"',
	'Content-Transfer-Encoding: base64',
	'Content-Disposition: attachment; filename="who-brings-what.csv"',
	'',
	base64(LIST),
	'--outer',
	'Content-Type: text/html; name="photos.html"',
	'Content-Transfer-Encoding: base64',
	'Content-Disposition: attachment; filename="photos.html"',
	'',
	base64('<p>A web page saved as a file.</p>'),
	'--outer--',
	''
];

export const emailSample = (): TFile =>
	makeFile('picnic.eml', 'message/rfc822', lines.join('\r\n'));
