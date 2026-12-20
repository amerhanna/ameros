# Agent file snippet

Append this block to the project's agent instruction file (`AGENTS.md`, `agents.md`, `CLAUDE.md`, …) **only if the marker `<!-- project-docs:regen -->` is not already present**. Replace the `<…>` placeholders with real values. Keep the markers — they make the edit idempotent.

````markdown
<!-- project-docs:regen -->
## Project documentation

- **Before starting any task**, read `PROJECT_STRUCTURE.md` for the architecture, then run `<check command>` to see whether it is current.
- **If the check reports STALE**, inspect the **changed files list** printed by `check` first (from `.project-docs/stamp-manifest.json`). Only regenerate the docs if the changes are structural (modules, dependencies, scripts, entry points, or architectural boundaries); otherwise review the changes and re-stamp as a `patch` (`<stamp command> --bump patch`).
- Regeneration means: re-investigate the changed areas, update `PROJECT_STRUCTURE.md` (and `README.md` or `docs/` only when facts those files actually cover changed), then run `<stamp command>` and confirm `<check command>` exits `0`. Never edit the Doc Version / Last Updated / Architecture Hash lines by hand.
- Watched paths (changing these or `.project-docs.json` `watch`/`exclude` makes the docs stale): `<watch paths>`.
<!-- /project-docs:regen -->
````

## Swarm / handoff block (second, independent snippet)

Append this **after** the block above **only when the user opts into swarm/journal mode or `.project-docs/swarm/` exists**, and only if the marker `<!-- project-docs:swarm -->` is not already present. Do not add it to single-agent repos by default. It overrides the regeneration rule above whenever a swarm session is active.

````markdown
<!-- project-docs:swarm -->
## Multi-agent work and session handoff

- **Start of every session:** run `python <path>/project_docs.py delta resume --agent <your-name>` once. It is a no-op (`No active delta session.`, exit `0`) when no session is active; otherwise it prints the live state of all deltas (contracts, open items, drift, your last checkpoint). Do not re-read it repeatedly.
- **If a swarm session is active** (`.project-docs/swarm/session.json` has `"mode": "swarm"`) and you are **not** the coordinator: do **not** regenerate or edit `PROJECT_STRUCTURE.md`, `README.md`, `docs/`, `CHANGELOG.md` or `ROADMAP.md`, and never run `stamp`. A STALE `check` is expected and is not a trigger. Record your work with `delta add` instead (`plan` before a unit, `result` after, `correction` / `request` / `question` / `note` as needed). Write the **why**, not just the what.
- You only adapt what you own. If a contract you consume moved, adapt your own code and record a `result` with `--consumes name@rN`. If you disagree, file a `request` or `question`; never edit another agent's artifact to match your reading of it.
- **Before declaring done:** `delta validate --agent <your-name> --finish` must pass.
- **If you are the coordinator or the only agent:** you own the docs. Integrate with `delta merge-plan`, update the docs, `stamp --as <coordinator>`, `check`, then `delta close`. A lone agent keeps a lightweight journal (`plan` / `result` / `note` / `checkpoint`) so a stopped session or a context reset loses nothing.
<!-- /project-docs:swarm -->
````

## Global instruction snippet (opt-in only)

Append this to an agent's global instruction file (`~/.gemini/config/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, etc.) **only when the user explicitly opts into global installation** and the marker `<!-- project-docs:global -->` is not already present.

````markdown
<!-- project-docs:global -->
## Project Structure Documentation

- **Before starting a task in a repository**, check if `PROJECT_STRUCTURE.md` exists; if it does, read it for the architecture and run the project's doc check command (e.g. `npm run docs:check`, `python scripts/project_docs.py check`, or the configured skill script if `.project-docs.json` is present).
- **When docs are stale**, inspect the changed files list printed by `check` first: regenerate if structural changes occurred (following the `project-structure-docs` skill), or re-stamp as a `patch` after reviewing non-structural changes.
- If the repository's own `AGENTS.md` defines a `<!-- project-docs:regen -->` block with project-specific watched paths, check/stamp commands, or `docs/` targets, follow those instructions alongside the skill.
<!-- /project-docs:global -->
````

## If the file already says "read PROJECT_STRUCTURE.md first"

Keep that sentence and add only the missing parts (regeneration trigger, stamp/check commands, watched paths) inside the markers, so the instructions don't contradict each other.
