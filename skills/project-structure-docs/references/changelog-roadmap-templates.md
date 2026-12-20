# CHANGELOG.md and ROADMAP.md templates

The roadmap plans the future, the changelog records what shipped, and the deltas are the working log between them. **The coordinator (or lone agent) is the only writer of both files.** Paths can be changed with `"changelog"` and `"roadmap"` in `.project-docs.json`.

Two version streams exist and should not be confused: the **project version** (roadmap milestones, changelog entries) and the **Doc Version** stamped on `PROJECT_STRUCTURE.md`. The Doc Version bump describes how the *document* changed; it need not match the project version.

## Flow

1. **Plan**: a roadmap milestone lists goals, the contracts it needs and which tasks can run in parallel. The coordinator turns it into `delta assign` calls and agents' `plan` entries.
2. **Execute**: agents log in their deltas (`plan` / `result` / `correction` ...).
3. **Close**: the coordinator folds the deltas into a changelog entry for the version, keeping the *why* from the deltas, marks the milestone done and plans the next one, then stamps and closes.

## ROADMAP.md

````markdown
# Roadmap

## Next: v1.3.0 - <milestone name>
**Goal:** <one or two sentences>
**Contracts:** `orders` (db-agent), `orders-api` (api-agent)
**Tasks:**
- [ ] <task> (owner: <agent>, paths: `src/db`)
- [ ] <task>
**Risks / open questions:** <...>

## Later
- v1.4.0 - <theme>
- Ideas: <unscheduled items>

## Done
- v1.2.0 - <milestone> (see CHANGELOG.md)
````

## CHANGELOG.md

Newest first, one entry per released version. Write the *why*, not just the *what*: pull it from the deltas' bodies (plans, corrections, decisions, notes).

````markdown
# Changelog

## [1.3.0] - 2026-12-20
### Added
- Orders table and `POST /orders` endpoint. Checkout needs one record per order.
### Changed
- Delivery address lives on `order_items`, not `orders`: items in one order can ship to different addresses (db-agent correction, r2).
### Fixed
- <bug>: <cause in one sentence>.
### Decisions
- Delivery notes deferred to v1.4.0: out of scope for this milestone (coordinator decision).
### Notes
- Dead end worth remembering: batching requests was tried and dropped because <reason>.
````
