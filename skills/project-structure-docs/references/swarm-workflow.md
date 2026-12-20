# Swarm workflow and handoff journal

Read this when more than one agent works on the same goal, or when a feature has to survive a context reset or a switch between a single agent and a swarm. The single-agent flow in `SKILL.md` is unchanged; this adds a record of intent and a way to keep agents consistent.

## The problem this solves

`stamp` hashes the whole watched tree at the moment it runs. With several agents, whoever stamps first records a hash that includes everyone else's half-finished edits, so `check` passes while the doc lacks their changes. Several agents also rewriting `PROJECT_STRUCTURE.md` at once means last-writer-wins. The fix is to separate **recording** (many agents, never touching the docs) from **integration** (one owner, once, on a settled tree).

## Ownership rules

1. **The coordinator, or the lone agent in a non-swarm workflow, is the only one who edits** `PROJECT_STRUCTURE.md`, `README.md`, `docs/`, `CHANGELOG.md` and `ROADMAP.md`, and the only one who runs `stamp` and `close`.
2. **Each agent owns exactly one file**: `.project-docs/swarm/deltas/<agent>.md`. It is append-only and written only through `delta add`. A cross-agent entry is a validation error.
3. **Every contract has one owner**, set by the coordinator with `delta assign` (or the agent that writes its `plan`). **You only adapt what you own.** A consumer adapts its own code to the owner's current revision, or files a `request`. Never edit someone else's artifact to match your reading of it: two agents doing that to each other is the infinite loop.
4. **Disagreement is escalated, never fixed by editing.** Use `request` (to the owner), `objection` or `question` (to the coordinator). The coordinator's `decision` is final and only the coordinator reopens it.
5. **Revision cap (default 3).** A contract may be corrected at most 3 times per decision window. A fourth needs a coordinator `decision`. At 3 churn events (corrections, requests, objections) the aggregate flags `NEEDS DECISION`. The cap is a ceiling, not a target.

## Entry kinds

| kind | use it for |
| --- | --- |
| `plan` | The planned action and its expected output: the contract. With `--contract NAME` it creates `NAME@r1`. |
| `result` | What actually happened. Pin what you built against with `--consumes name@rN`. |
| `correction` | The owner changes its own contract. Bumps the revision automatically. List `--affects` agents. |
| `request` | A consumer asks the owner to change a contract. |
| `objection` / `question` | Disagreement or a blocking question, addressed to the coordinator. |
| `decision` | Coordinator only. Closes entries (`--closes agent#n`), can `--freeze` a contract. |
| `note` | Intent, dead ends, "don't retry X because Y": anything a fresh agent can't see in the diff. |
| `checkpoint` | A state snapshot for resuming: in progress, next steps, open questions. |

## Writing good entries: structure the envelope, not the prose

The header lines (kind, contract, consumes, affects, paths, docs, bump) are for machines. **The body is free prose and is the point**: write what you did or plan and why, as you would in a good commit message. A body is required; its length and style are not checked. The motivation behind a change is the one thing other agents cannot recover from the code.

```bash
python scripts/project_docs.py delta add --agent db-agent --kind plan --contract orders \
  --paths src/db --bump minor --docs "Core Concepts: data model" --body-file /tmp/delta-body.txt

python scripts/project_docs.py delta add --agent db-agent --kind correction --contract orders \
  --affects api-agent ui-agent --body-file - <<'EOF'
Address moves to order_items: items in the same order can ship to different addresses.
Found while modelling split shipments. orders keeps name and phone.
EOF
```

For multi-line bodies, prefer `--body-file <path>` or `stdin` (heredoc/pipe) over multi-line quoted shell strings, which break easily across shells (especially PowerShell and cmd.exe).

Use `--paths` on plans, results and corrections so `validate` can cross-check your claims against the files that really changed. Use `--docs` to name the doc sections your change affects.

## Roles and procedures

### Coordinator
1. Plan from `ROADMAP.md`: pick a milestone, split it into tasks, name contracts and path ownership.
2. `delta init --mode swarm --coordinator NAME --milestone M` then `delta assign AGENT --paths ... --contracts ... --task "..." --as NAME` for each agent. Brief every agent with its task, its contracts and the rules above.
3. While agents work, answer open items: `delta status`, then `delta add --kind decision --closes ... --body "..."`. Freeze contracts that keep churning. If an agent departs or hands off mid-unit, a coordinator `decision` with `--closes <agent>#<n>` clears its `in_progress` plan so `delta close` is not blocked.
4. When agents are done: `delta validate` (must be clean), then `delta merge-plan` for the integration input (changed files, uncovered changes, overlapping claims, affected doc sections, suggested bump).
5. Read the full bodies with `delta aggregate`, **verify every claim against the final code**, then update `PROJECT_STRUCTURE.md`, `README.md`, `docs/`, `CHANGELOG.md` (fold the deltas' *why* into the version entry) and `ROADMAP.md` (mark the milestone done, plan the next).
6. `stamp --as NAME --bump <suggested or your judgement>`, `check`, then `delta close --as NAME`. Close refuses while docs are stale, items are open, or consumers are behind.

A coordinator may integrate at intermediate milestones instead of only at the end: stamp when a slice lands and the tree is quiet; later agents then start from a current doc.

### Swarm agent
1. Start: `delta aggregate --agent ME` (or `resume` for the compact view). This reads the live deltas of every sibling, so you know their contracts and changes without a stale file.
2. Per unit of work: `plan` before you start (contract + expected output), `result` when done. Add `correction` (own contract), `request` or `question` as needed.
3. Before touching anything that consumes a contract, and before declaring done, run `delta aggregate --agent ME --new` to see only what you have not seen.
4. Finish gate: `delta validate --agent ME --finish` must pass: no consumed contract has moved past your pin, no plan without a result, no unanswered request addressed to you. If a consumed contract moved, adapt your own code, then record a `result` with `--consumes name@rN` at the new revision.
5. **Never edit the docs and never run `stamp`.** A STALE `check` is expected during a swarm and is not a trigger to regenerate.

### Lone agent (journal mode)
The delta is a cheap handoff log so a stopped session, a context reset or a switch to a swarm does not lose intent.
- Read once per conversation: `delta resume --agent ME` (a no-op printing `No active delta session.` with exit `0` when no session exists). Do not re-read mid-session: no siblings means nothing changes under you.
- Append at checkpoints, not per edit: a `plan` at the start of each unit, a `result` at the end, a `note` for decisions and dead ends, a `checkpoint` (in progress / next / open questions) when you stop.
- You are your own coordinator: you update the docs and `stamp`. Close the journal with `delta close` when the milestone ends.
- Switching to a swarm: `delta init --mode swarm --coordinator NAME`. Your file becomes one agent's file and nothing is lost. Switching back works the same way after `close`.

## How the pieces prevent desync and loops

- **Per-agent files** mean no concurrent writes to one file and clean git merges across worktrees.
- **Pins** (`--consumes name@rN`) replace "when did B read A's delta?": the pin states what B built against, and `aggregate` computes who is behind. The finish gate and `close` turn drift into an error, not a surprise.
- **One owner per contract** removes the symmetry that causes ping-pong. The only upstream path is request, then owner or coordinator decision, then a capped revision, then consumers adapt.
- **`aggregate --agent`** records what each agent has seen (`.project-docs/swarm/sync/`), so `--new` shows exactly the unseen entries.
- **Uncovered-change detection** compares the base snapshot taken at `delta init` with the current tree and flags changed files no delta claims, so a forgotten log is caught.

## Shared deltas directory for git worktrees

When agents run in separate git worktrees, point every worktree at the same swarm directory using any of these (in order of precedence):

1. `--deltas-dir <path>` CLI flag on `scan`, `check`, `stamp`, and all `delta` subcommands.
2. `PROJECT_DOCS_DELTAS_DIR` environment variable.
3. `"deltas_dir": "../shared-swarm"` in `.project-docs.json` (relative paths resolve against `--root`).

## Honest limits

- Coordinator and agent identity (`--as`, `--agent`) is **coordination discipline, not cryptographic access control** — the script trusts the declared name to catch accidental mistakes, not malicious spoofing.
- In one shared working tree, edits cannot be attributed to an agent: attribution is by the `--paths` claims. Separate git worktrees (one branch per agent) give real attribution; per-agent delta files merge without conflicts there.
- Timestamps order entries across agents and are advisory (clock skew across machines). Contract revisions have a single writer (the owner) so they never depend on it.
- The mechanism guarantees visibility and termination, not that a contract is right. The coordinator remains the arbiter.
- Compaction is in the view (`resume` / `--compact` shows older entries as one line); delta files themselves are never rewritten.
- `pending_entries` only counts doc-relevant kinds (`plan`, `result`, `correction`); `note`, `checkpoint`, `question`, and `decision` entries will not make `check` fail or block `delta close` after a stamp.

## Command cheat sheet

```
delta init [--mode solo|swarm] [--coordinator N] [--milestone M] [--cap 3] [--deltas-dir DIR]
delta assign AGENT [--paths ..] [--contracts ..] [--task ".."] --as COORD [--deltas-dir DIR]
delta add --agent A --kind K [--contract C] [--to X] [--consumes C@rN ..] [--affects A ..]
          [--paths ..] [--closes A#n ..] [--docs ..] [--bump patch|minor|major]
          [--freeze|--unfreeze] (--body ".." | --body-file F | stdin) [--deltas-dir DIR]
delta aggregate [--agent A] [--new] [--compact] [--last N] [--json] [--no-record] [--deltas-dir DIR]
delta resume [--agent A] [--deltas-dir DIR]  # no-op when no session is active
delta status [--deltas-dir DIR]              # contracts, open items, drift, units in progress
delta validate [--agent A] [--finish] [--strict] [--deltas-dir DIR]
delta merge-plan [--deltas-dir DIR]          # JSON input for the coordinator
delta close --as COORD [--force] [--deltas-dir DIR]
stamp --as COORD [--deltas-dir DIR] ...      # required while a swarm session is active
```
