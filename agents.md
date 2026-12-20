# Instructions for Coding Agents

Whenever you are initialized, start a new session, or begin a new task in this codebase, you **must** read [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md) first, and run `pnpm docs:check` to verify whether it is up to date with the current codebase.

Reading this file will give you a comprehensive overview of:
- The system architecture and technologies used.
- The project's folder layout and file structure.
- Coding guidelines and conventions (e.g., registry usage, UI patterns, styling rules).

This ensures you have the necessary context to complete your tasks correctly and efficiently without needing to read multiple files to refamiliarize yourself with the workspace layout.

<!-- project-docs:regen -->
## Project documentation

- **Before starting any task**, read `PROJECT_STRUCTURE.md` for the architecture, then run `pnpm docs:check` to see whether it is current.
- **If the check reports STALE**, inspect the **changed files list** printed by `check` first (from `.project-docs/stamp-manifest.json`). Only regenerate the docs if the changes are structural (modules, dependencies, scripts, entry points, or architectural boundaries); otherwise review the changes and re-stamp as a `patch` (`python scripts/project_docs.py stamp --bump patch`).
- Regeneration means: follow `skills/project-structure-docs/SKILL.md` to re-investigate the changed areas, update `PROJECT_STRUCTURE.md` (and `README.md` only when facts it covers changed), then run `python scripts/project_docs.py stamp --bump <patch|minor|major>` and confirm `pnpm docs:check` exits `0`. Never edit the Doc Version / Last Updated / Architecture Hash lines by hand.
- Watched paths (changing these or `.project-docs.json` `watch`/`exclude` makes the docs stale): `Applications`, `app`, `components`, `hooks`, `lib`, `scripts/generate-vfs-defaults.js`, `styles`, `types`, `package.json`, `Dockerfile`, `empty.js`, `eslint.config.mjs`, `next.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts`, `tsconfig.json`.
<!-- /project-docs:regen -->
