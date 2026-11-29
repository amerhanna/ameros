---
name: regenerate-project-docs
description: Regenerate PROJECT_STRUCTURE.md and README.md with a semver Doc Version, Last Updated timestamp, and strict Architecture Hash. Use when the user asks to refresh project docs, update architecture summaries, or determine whether docs are stale.
---

# Regenerate Project Docs

## Purpose

Keep `PROJECT_STRUCTURE.md` and `README.md` current and verifiable by attaching a semver `Doc Version`, a human-readable `Last Updated` timestamp, and a strict `Architecture Hash` computed from the architectural codebase.

## Workflow

1. Check staleness and compute the current `Architecture Hash`:
   - Run `pnpm docs:check` (from `scripts/check-docs.js`).
   - Note the `Current Architecture Hash: sha256:<16-hex>` line in the output.
2. Read both docs:
   - `PROJECT_STRUCTURE.md`
   - `README.md`
3. Update both docs with the metadata block near the top:
   - `**Doc Version:**` — bump semver (`MAJOR.MINOR.PATCH`)
   - `**Last Updated:**` — current date, time, and timezone offset (e.g. `YYYY-MM-DD HH:mm (+02:00)`)
   - `**Architecture Hash:**` — exact `` `sha256:<16-hex>` `` from `pnpm docs:check`
4. Regenerate content:
   - Refresh directory/component descriptions in `PROJECT_STRUCTURE.md`
   - Refresh setup/feature notes in `README.md`
5. Verify:
   - Run `pnpm docs:check` and confirm both docs report `UP TO DATE` and exit `0`.
6. Keep wording concise and factual; preserve existing useful sections where still correct.

## Output Shape

At the top of each doc, include:

```md
> **Doc Version:** <semver>
> **Last Updated:** <YYYY-MM-DD HH:mm (+TZ)>
> **Architecture Hash:** `<sha256:...>`
```

In `PROJECT_STRUCTURE.md`, also include a `## Documentation Versioning` section explaining `Doc Version`, `Last Updated`, `Architecture Hash`, and `pnpm docs:check`.
