# AI models

Model files are not committed. Download and verify them with:

```sh
pnpm --filter web models
```

Each published file's size and SHA-256 are pinned in `packages/tools/src/ai/packs.json`. Production downloads models and Office chunks directly from `https://packs.tiffin.tools/` (R2 Standard behind Cloudflare's cache). Standard packs, and optional ones that have it, use `onPackHost`; other optional packs use the path below `models/`. Engines such as OCR stay on the site.
