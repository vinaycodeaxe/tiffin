# Security policy

Tiffin processes people's private files, so we take security reports seriously.

## Reporting a vulnerability

Please report privately through [GitHub security advisories](https://github.com/vinaycodeaxe/tiffin/security/advisories/new). Do not open a public issue. We aim to acknowledge reports within 3 working days and to fix confirmed issues promptly, crediting you if you wish.

Especially interesting:

- Any way for file contents, names or metadata to leave the device (a bypass of the CSP, service worker or sandboxing).
- DOM XSS or Trusted Types bypasses, including via file names, PDF/SVG content, recipe links (`#r1.…`) or JSON/CSV data.
- Malicious inputs that escape a tool's limits (ZIP bombs, path traversal, decompression or memory exhaustion).
- Integrity problems with self-hosted engines or models (hash pinning, cache poisoning in the service worker).

## Design notes

- Strict CSP on the site (`connect-src 'self'` and only the configured read-only pack origin, `https://packs.tiffin.tools` on Cloudflare) plus a page-level hash CSP with `require-trusted-types-for 'script'`. Model and Office downloads are checked against pinned SHA-256 hashes.
- Cross-origin isolation (COOP/COEP) and no `iframe` embedding (`frame-ancestors 'none'`).
- Workers Static Assets (`_headers`) and the Azure rollback (`staticwebapp.config.json`) use the same `apps/web/security.config.js` policy, with HTTPS only (HSTS). Nothing may be added to pages on their way: after each deployment, CI compares every page on the live site with the build. On hosts that can't send headers, the page-level CSP applies from the first visit and the service worker adds the missing headers (all but COOP/COEP) to the pages it serves from then on.
- The Privacy center links to what independent services find when they test https://tiffin.tools (`apps/web/checks.config.js`). Every week, `weekly.yml` looks the results up again and opens an issue if one is worse than what the site shows. `off: true` takes a result off the site until it's good again.
- Recipe share links live in the URL fragment, which browsers never send to servers; secret parameters are stripped before encoding.
- No accounts, cookies, analytics or server-side storage.
