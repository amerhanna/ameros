---
name: project-structure-docs
description: Generate, regenerate and verify a PROJECT_STRUCTURE.md (architecture map for humans and AI agents) for ANY codebase, stamped with a semver Doc Version, a Last Updated timestamp and a content-based Architecture Hash so staleness can be detected deterministically. Also wires docs regeneration into the project's agent instruction file (AGENTS.md / agents.md / CLAUDE.md). Use this whenever the user asks to document a project's structure or architecture, create or refresh PROJECT_STRUCTURE.md, update project docs or README after code changes, check whether docs are stale, make a repo easier for AI agents to navigate, or set up an "agent.md"/"AGENTS.md". Also use it when several agents (a swarm) work on one goal, when a feature is handed between sessions or after a context reset, or for planning and logging work with a CHANGELOG/ROADMAP (per-agent delta logs, contracts, coordinator-owned merge) — even if they never mention hashes or skills.
---

# Project Structure Docs

Produces and maintains one authoritative architecture document per repository, plus a **source freshness fingerprint** that detects watched file or config changes since the last stamp. The fingerprint is not proof of accuracy — every claim still has to be verified against the code. Works for any language or framework.

The document exists so a coding agent (or a new teammate) can understand the layout, boundaries and conventions **without re-reading the whole repo**. A wrong doc is worse than no doc, so every claim must be verified against code.

## Bundled files

- `scripts/project_docs.py` — stdlib-only Python 3 tool: `scan`, `hash`, `check`, `stamp`, and `delta` (init, assign, add, aggregate, resume, status, validate, merge-plan, close). Run `python scripts/project_docs.py --help`.
- `references/document-template.md` — section skeleton and writing rules for `PROJECT_STRUCTURE.md`. Read it before writing.
- `references/agent-file-snippet.md` — the idempotent blocks that go into the agent instruction file (regeneration block and swarm/handoff block).
- `references/swarm-workflow.md` — **read when more than one agent works on the goal, or for session handoff**: ownership rules, delta entry kinds, contracts and revision pins, coordinator / agent / lone-agent procedures.
- `references/changelog-roadmap-templates.md` — CHANGELOG.md and ROADMAP.md skeletons and how the coordinator folds deltas into them.

## Workflow

Work from the repository root. Paths below assume this skill sits at `<skill>/`; if the user has not installed the script in the project yet, run it from the skill folder with `--root <repo>`.

### 1. Orient
1. Read the existing `PROJECT_STRUCTURE.md`, `README.md`, any relevant specification docs in `docs/` (if a `docs/` folder exists), the agent file (see step 8) and `.project-docs.json` if they exist. Treat existing prose as **hypotheses to verify, not facts** — docs rot, and old claims (storage backends, renamed folders, removed libraries) are the usual casualties.
2. Run `python <skill>/scripts/project_docs.py scan --root .`. It prints JSON: file tree, languages, manifests, npm scripts / dependencies, likely entry points, suggested watch paths, existing doc metadata, agent files, and any existing doc-check script.

### 2. Choose what the hash watches
The **watch list** is the set of paths whose changes make the docs stale: source directories and dependency manifests. Exclude docs, lockfiles, build output, vendored code, and anything that churns without changing architecture.

- If `.project-docs.json` exists, keep its `watch` list unless it is clearly wrong (a directory was renamed or added).
- Otherwise start from `suggested_watch` in the scan, trim noise, and write the file:
  ```json
  {"watch": ["src", "package.json"], "docs": ["PROJECT_STRUCTURE.md"]}
  ```
  `PROJECT_STRUCTURE.md` is the default stamped doc. Adding `README.md` to `docs` is opt-in (only include it if the user wants it stamped).
- If the project **already has** a doc-check script that reads the same `> **Architecture Hash:**` line (scan lists candidates under `existing_doc_check_scripts`), do not run two incompatible checkers side by side: either use the existing checker's own stamp mechanism (never hand-editing metadata lines) or replace it with `project_docs.py`.

### 3. Investigate before writing
For each top-level area, **open the files that define it** (entry point, registry/router, main module, config), not just the directory names. Confirm with the code:
- what each module/app/package is for, in one sentence you could defend;
- the real dependencies that matter (`import` statements beat the manifest — manifests list phantom or unused packages);
- boundaries and rules (lint restrictions, layering, "don't import X from Y"), data/storage layout, build/run/test/deploy commands, how to add a new feature of the project's main kind;
- generated or gitignored files that the doc should say are generated.

Use your judgement about depth: a 20-file repo needs a page; a monorepo needs a page per package linked from a root index.

### 4. Write `PROJECT_STRUCTURE.md`
Follow `references/document-template.md`. Key rules:
- Use **relative links** (`[lib/](lib)`), never absolute machine paths or `file:///` URLs — they break for everyone else.
- Describe what things *are and why*, not file listings that the tree already shows.
- Keep it scannable (aim for under ~300 lines); link out for deep detail.
- Do not hand-write the metadata block values — step 5 does it.

If a `README.md` exists, update it **only when the change alters facts it actually covers** (stack/"Built with", setup commands, or link to the structure doc). Preserve setup instructions and tone. Stamping `README.md` is opt-in via `"docs"` in `.project-docs.json`.

If a `docs/` directory exists, update only the documentation files whose covered facts actually changed (for example architecture, RBAC/permissions, workflow/state machine, database/seed, or UI specifications), preserving their existing structure and tone.

### 5. Stamp and verify
```bash
python <skill>/scripts/project_docs.py stamp --bump minor   # or patch / major / --version X.Y.Z
python <skill>/scripts/project_docs.py check                # must exit 0
```
Choose the bump honestly: **patch** = wording/clarifications, **minor** = modules, dependencies or commands added/removed, **major** = restructured layout or document format. First run creates version `1.0.0` and inserts the block under the H1 intro. `stamp` also rewrites the same block in every other doc listed in `docs`.

During a swarm session `stamp` refuses to run unless you pass `--as <coordinator>`: only the coordinator stamps, once, on a settled tree (see *Swarm mode and handoff journal*).

### 6. Make staleness checkable by everyone
Unless a checker already exists, copy `scripts/project_docs.py` into the project (e.g. `scripts/project_docs.py`) and add a one-line alias in the project's native style so people and CI can run it:
- npm/pnpm: `"docs:check": "python scripts/project_docs.py check"`
- Make: `docs-check:` target running the same command
- otherwise: mention the command in the agent file snippet.
Offer (do not force) a CI step or pre-commit hook that runs the check.

### 7. Distribute the skill (optional)
1. **In-repo copy (optional / offered)**:
   - Check whether the repository already contains `project-structure-docs/SKILL.md` in any skills directory (`existing_skills_dirs` from `scan`, including `.agents/skills/`, `skills/`, `.claude/skills/`, `.github/skills/`, `.cursor/skills/`).
   - If missing, offer to copy the full `project-structure-docs/` directory (`SKILL.md`, `scripts/`, `references/`) into the project's existing skills directory or `.agents/skills/project-structure-docs/`.
2. **Global installation (strictly opt-in)**:
   - **Never** auto-write to `~/.claude`, `~/.gemini`, `~/.codex`, `~/.copilot`, `~/.agents`, or Cursor's user AppData/config directories unless the user explicitly asks for global installation.
   - If the user explicitly asks to install globally, copy the full `project-structure-docs/` folder to the requested agent's global skills directory and add the `<!-- project-docs:global -->` snippet from `references/agent-file-snippet.md` to that agent's global instruction file:
     - **Cross-agent standard**: `~/.agents/skills/project-structure-docs/`
     - **Antigravity**: `~/.gemini/config/skills/project-structure-docs/` + `~/.gemini/config/AGENTS.md`
     - **Claude Code**: `~/.claude/skills/project-structure-docs/` + `~/.claude/CLAUDE.md`
     - **GitHub Copilot**: `~/.copilot/skills/project-structure-docs/` (or `~/.agents/skills/project-structure-docs/`)
     - **Codex**: `~/.codex/skills/project-structure-docs/` + `~/.codex/AGENTS.md`
     - **Gemini CLI**: `~/.gemini/skills/project-structure-docs/` + `~/.gemini/GEMINI.md`
     - **Cursor**: `%APPDATA%\Cursor\User\skills\project-structure-docs\` (Windows), `~/Library/Application Support/Cursor/User/skills/project-structure-docs/` (macOS), or `~/.config/cursor/User/skills/project-structure-docs/` (Linux)

### 8. Wire regeneration (and optional swarm/handoff) into the agent file
1. Find the project's agent instruction file: `AGENTS.md`, `agents.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md` (scan reports `agent_files`). Preserve the existing file's name and casing. If several exist, update `AGENTS.md`/`agents.md` and, if the others are separate files rather than pointers, add the snippet there too.
2. If none exists, create `AGENTS.md`.
3. **Regeneration block (`<!-- project-docs:regen -->`)**: if the marker is missing, append it from `references/agent-file-snippet.md`, filling in the real check command, the project-local skill path (from step 7, or wherever the skill lives), and the watched paths. If the file already says "read PROJECT_STRUCTURE.md first", extend that wording rather than contradicting it. Never delete the user's existing instructions.
4. **Swarm/handoff block (`<!-- project-docs:swarm -->`)**: append it **only when** the user opts into swarm/journal mode or `.project-docs/swarm/` already exists. Do not add it to single-agent repos by default.

### 9. Report
Summarize in a few lines: files created or changed (including `PROJECT_STRUCTURE.md`, `README.md`, any updated `docs/` files, and any project/global skill copies), new doc version, what changed in the architecture description (modules/dependencies added, removed, or corrected), the exact check command, and anything you could not verify.

## Swarm mode and handoff journal

When several agents work on one goal (or work spans sessions/context resets), separate **recording** from **integration** so concurrent edits never overwrite the docs or record a false-fresh hash:

- Only the coordinator (or lone agent) edits `PROJECT_STRUCTURE.md`, `README.md`, `docs/`, `CHANGELOG.md`, `ROADMAP.md`, stamps, and closes the session.
- Each agent owns one append-only delta file under `.project-docs/swarm/deltas/<agent>.md` (or the shared `deltas_dir` for git worktrees), written via `delta add` with contract pins (`--consumes name@rN`).
- Read `references/swarm-workflow.md` as the **single source of truth** for ownership rules, entry kinds, coordinator/agent/solo procedures, and honest limits. Templates for `CHANGELOG.md` and `ROADMAP.md` are in `references/changelog-roadmap-templates.md`.

## Ground rules
- Verify, don't guess. If a purpose is unclear after reading the code, say "purpose unclear" in your report rather than inventing one.
- Never edit the three metadata lines by hand; always use `stamp`. Editing docs alone never makes them stale (docs are excluded from the hash).
- The hash is a source freshness fingerprint covering canonical `watch`/`exclude` config and watched files (with CRLF normalized to LF). A mismatch means watched files or config changed; verify accuracy against code before re-stamping.
- In a swarm, agents never edit the docs and never stamp; only the coordinator does, on a settled tree. `check` reports pending doc-relevant deltas (`plan`, `result`, `correction`) as stale during a swarm.
- Do not commit or push unless asked.
