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

- Strict CSP on every response (`connect-src 'self'`, no third-party origins) plus a page-level hash CSP with `require-trusted-types-for 'script'`.
- Cross-origin isolation (COOP/COEP) and no `iframe` embedding (`frame-ancestors 'none'`).
- Production (Azure Static Web Apps) sends these headers with every response, from `staticwebapp.config.json` generated out of `apps/web/security.config.js`. On hosts that can't send headers, the page-level CSP applies from the first visit and the service worker adds the missing headers (all but COOP/COEP) to the pages it serves from then on.
- Recipe share links live in the URL fragment, which browsers never send to servers; secret parameters are stripped before encoding.
- No accounts, cookies, analytics or server-side storage.
