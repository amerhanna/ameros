# PROJECT_STRUCTURE.md template

Fill every section that applies; delete sections that don't. Replace the placeholders. The metadata block is inserted by `stamp` — leave a plain H1 and a one-paragraph summary, and it will be placed right after.

````markdown
# <Project Name> Project Structure

<2–3 sentences: what the project is, the main technologies, and the shape of the system (web app, library, CLI, service, monorepo…).>

## Documentation Versioning

This document carries a content-based fingerprint so staleness can be verified without relying on commit hashes.

- **Doc Version** — semantic version of this document, bumped on every regeneration.
- **Last Updated** — local date, time and UTC offset of the last regeneration.
- **Architecture Hash** — `sha256:<16 hex>` over the sorted paths and contents of all tracked, non-ignored files in: `<watch paths>`.
- **Staleness check** — run `<check command>`; it exits `0` when the watched files and config match the last stamped fingerprint and `1` when they are stale.

## Tech Stack & Commands

| Concern | Choice |
| --- | --- |
| Language / runtime | … (versions from manifests/engines) |
| Framework | … |
| Package manager | … |
| Install / dev / build / test / lint | `…` |
| Deploy | … (Dockerfile, CI, hosting) |

## Directory Overview

- [**`dir/`**](dir): one sentence on its responsibility.
    - `sub/` or `file.ext`: what it is and why it matters (only notable items).
- …
- Root files worth knowing: `…` (config, Dockerfile, scripts, agent file).

Mark generated or gitignored paths as such and say what generates them.

## Core Concepts

One short subsection per architectural idea a newcomer must grasp (e.g. request lifecycle, module boundaries, state management, data layer, plugin/registry system, boot sequence). Name the files that implement each, and state the **rules** (what may import what, where data lives, which API to use instead of the low-level one).

## Conventions & Boundaries

Lint/layering rules, naming conventions, testing approach, error-handling style — only what is actually enforced or consistently followed.

## Extending the Project

Numbered recipe for the most common change ("add an endpoint / command / page / app / package"), naming the exact files to touch and the registration steps. Add a second recipe for the next most common change.

## Maintaining These Docs

Regenerate with the `project-structure-docs` skill (`<path to skill>`) when architecture changes, update `README.md` or `docs/` only when facts those files actually cover changed, and verify with `<check command>`. When several agents work in parallel, only the coordinator edits this file; agents record their changes as deltas first (see `references/swarm-workflow.md`).

---
*This document is intended for AI agents and new contributors to quickly understand the architecture.*
````

## Writing rules

1. **Verify each claim in code.** Cite the file that proves it in the doc where useful (`registry.ts`), not line numbers.
2. **Purpose over inventory.** One crisp sentence per module beats a pasted file list.
3. **Relative links only.**
4. **State boundaries explicitly** — they are what stop agents from making wrong-layer changes.
5. **Say what is generated, deprecated or experimental.**
6. **Keep it stable.** Avoid facts that change weekly (test counts, line counts, exact dependency versions unless they matter).
7. **Monorepos:** root document = package index + shared tooling; each package gets its own section or `PROJECT_STRUCTURE.md` linked from the root (stamp each with its own `.project-docs.json` if you want separate hashes).
