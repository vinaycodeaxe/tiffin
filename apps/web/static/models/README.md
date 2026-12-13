# AI models

Model files are not committed. Download and verify them with:

```sh
pnpm --filter web models
```

Each file's size and SHA-256 are pinned in `packages/tools/src/ai/packs.json`. In production these paths are served from Cloudflare R2 by `worker/index.ts`.
