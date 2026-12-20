#!/usr/bin/env python3
"""project_docs.py - deterministic helpers for project-structure documentation.

Standard library only (Python 3.8+). Commands:

  scan   Print a JSON inventory of the project (tree, manifests, scripts,
         dependencies, existing docs/agent files, suggested watch paths).
  hash   Print the current Architecture Hash.
  check  Compare the recorded hash in each doc with the live hash (exit 0/1).
  stamp  Write Doc Version / Last Updated / Architecture Hash into each doc.
  delta  Multi-agent / handoff support (see `delta --help`): per-agent append-only
         delta logs, a live aggregate view, contract revision pins, validation,
         a merge plan for the coordinator, and session close.

Config (optional) lives in <root>/.project-docs.json:
  {"watch": ["src", "package.json"], "docs": ["PROJECT_STRUCTURE.md"],
   "exclude": ["*.lock"], "changelog": "CHANGELOG.md", "roadmap": "ROADMAP.md",
   "deltas_dir": "../shared-swarm", "swarm": {"cap": 3, "solo_delta": true}}

The hash covers the canonical sorted watch/exclude config plus the sorted
relative paths and contents of every tracked or non-ignored file under the
watched paths. Text files are hashed with CRLF normalised to LF, so Windows
(autocrlf) and Linux checkouts agree. Docs, lockfiles, the config file, and
.project-docs/ are never hashed.
"""
import argparse
import datetime
import fnmatch
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile

CONFIG_NAME = ".project-docs.json"
STAMP_MANIFEST = os.path.join(".project-docs", "stamp-manifest.json")
DEFAULT_DOCS = ["PROJECT_STRUCTURE.md"]
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build",
             ".next", ".nuxt", "target", "out", ".idea", ".vscode", "coverage",
             ".turbo", ".cache", ".gradle", "vendor", ".pytest_cache", ".mypy_cache"}
LOCKFILES = {"pnpm-lock.yaml", "package-lock.json", "yarn.lock", "poetry.lock", "Cargo.lock",
             "Pipfile.lock", "uv.lock", "go.sum", "composer.lock", "Gemfile.lock", "bun.lockb"}
MANIFESTS = ["package.json", "pyproject.toml", "requirements.txt", "setup.py", "Cargo.toml",
             "go.mod", "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile", "composer.json",
             "Makefile", "Dockerfile", "docker-compose.yml", "docker-compose.yaml", "deno.json",
             "CMakeLists.txt", "mix.exs", "pubspec.yaml"]
AGENT_FILES = ["AGENTS.md", "agents.md", "Agents.md", "CLAUDE.md", "GEMINI.md", ".cursorrules",
               ".github/copilot-instructions.md", ".windsurfrules"]
SOURCE_EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".go", ".rs", ".java", ".kt",
              ".rb", ".php", ".cs", ".cpp", ".cc", ".c", ".h", ".hpp", ".swift", ".scala", ".vue",
              ".svelte", ".dart", ".ex", ".exs", ".lua", ".sh", ".sql", ".css", ".scss", ".html"}

RE_VERSION = re.compile(r"^>\s*\*\*Doc Version:\*\*\s*(.+)$", re.M)
RE_UPDATED = re.compile(r"^>\s*\*\*Last Updated:\*\*\s*(.+)$", re.M)
RE_HASH = re.compile(r"^>\s*\*\*Architecture Hash:\*\*\s*`?([^`\r\n]+)`?\s*$", re.M)


def norm(p):
    return p.replace("\\", "/")


def atomic_write_text(path, text, newline=""):
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", suffix=".tmp", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline=newline) as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def atomic_write_json(path, data, indent=None):
    atomic_write_text(path, json.dumps(data, indent=indent), newline="\n")


def canonical_watch_config(watch, exclude):
    return sorted(set(clean_path(w) for w in watch)), sorted(set(exclude))


def load_config(root):
    path = os.path.join(root, CONFIG_NAME)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return {}


def git_files(root, watch):
    try:
        out = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard",
                              "--"] + watch, cwd=root, capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    return [p.decode("utf-8", "surrogateescape") for p in out.split(b"\0") if p]


def walk_files(root, watch):
    found = []
    for w in watch:
        base = os.path.join(root, w)
        if os.path.isfile(base):
            found.append(norm(w))
        elif os.path.isdir(base):
            for d, dirs, files in os.walk(base):
                dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS)
                for fn in files:
                    found.append(norm(os.path.relpath(os.path.join(d, fn), root)))
    return found


def watched_files(root, watch, docs, exclude):
    files = git_files(root, watch)
    if files is None:
        files = walk_files(root, watch)
    skip = {norm(d) for d in docs} | {CONFIG_NAME}
    keep = []
    for f in files:
        f = norm(f)
        if f in skip or os.path.basename(f) in LOCKFILES or f.startswith(".project-docs/"):
            continue
        if any(part in SKIP_DIRS for part in f.split("/")[:-1]):
            continue
        if any(fnmatch.fnmatch(f, pat) for pat in exclude):
            continue
        if os.path.isfile(os.path.join(root, f)):
            keep.append(f)
    return sorted(set(keep), key=lambda s: s.encode("utf-8", "surrogateescape"))


def hash_and_manifest(root, watch, docs, exclude):
    canon_watch, canon_exclude = canonical_watch_config(watch, exclude)
    files = watched_files(root, watch, docs, exclude)
    h = hashlib.sha256()
    h.update(b"config\0")
    h.update(json.dumps({"watch": canon_watch, "exclude": canon_exclude},
                        separators=(",", ":"), sort_keys=True).encode("utf-8"))
    h.update(b"\0")
    digests = {}
    for rel in files:
        with open(os.path.join(root, rel), "rb") as f:
            data = f.read()
        if b"\0" not in data[:8192]:  # text file: ignore CRLF vs LF
            data = data.replace(b"\r\n", b"\n")
        digests[rel] = hashlib.sha256(data).hexdigest()[:16]
        h.update(rel.encode("utf-8", "surrogateescape"))
        h.update(b"\0")
        h.update(data)
        h.update(b"\0")
    return "sha256:" + h.hexdigest()[:16], len(files), digests


def architecture_hash(root, watch, docs, exclude):
    h, n, _ = hash_and_manifest(root, watch, docs, exclude)
    return h, n


def load_stamp_manifest(root):
    path = os.path.join(root, STAMP_MANIFEST)
    if not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def save_stamp_manifest(root, live_hash, watch, exclude, file_digests):
    canon_watch, canon_exclude = canonical_watch_config(watch, exclude)
    manifest = {
        "hash": live_hash,
        "watch": canon_watch,
        "exclude": canon_exclude,
        "files": file_digests,
    }
    atomic_write_json(os.path.join(root, STAMP_MANIFEST), manifest, indent=2)


def read_meta(path):
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        text = f.read()
    def g(r):
        m = r.search(text)
        return m.group(1).strip() if m else None
    return {"version": g(RE_VERSION), "updated": g(RE_UPDATED), "hash": g(RE_HASH)}


def settings(args, return_explicit=False):
    root = os.path.abspath(args.root)
    cfg = load_config(root)
    watch = args.watch or cfg.get("watch")
    if not watch:
        sys.exit("No watch paths. Pass --watch <paths...> or create %s with a \"watch\" list "
                 "(run `scan` for suggestions)." % CONFIG_NAME)
    explicit_docs = bool(args.docs or cfg.get("docs"))
    docs = args.docs or cfg.get("docs") or DEFAULT_DOCS
    if return_explicit:
        return root, watch, docs, cfg.get("exclude", []), explicit_docs
    return root, watch, docs, cfg.get("exclude", [])


def cmd_hash(args):
    root, watch, docs, exclude = settings(args)
    h, n = architecture_hash(root, watch, docs, exclude)
    print("%s  (%d watched files)" % (h, n))


def print_stamp_diff(manifest, watch, exclude, cur_files):
    canon_watch, canon_exclude = canonical_watch_config(watch, exclude)
    prev_files = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    prev_watch = manifest.get("watch")
    prev_exclude = manifest.get("exclude")
    watch_changed = prev_watch is not None and sorted(set(clean_path(w) for w in prev_watch)) != canon_watch
    exclude_changed = prev_exclude is not None and sorted(set(prev_exclude)) != canon_exclude
    added = sorted(set(cur_files) - set(prev_files))
    modified = sorted(p for p in cur_files if p in prev_files and cur_files[p] != prev_files[p])
    removed = sorted(set(prev_files) - set(cur_files))
    print("\nChanges since last stamp (%s):" % (manifest.get("hash") or "unknown"))
    if watch_changed:
        print("  config watch changed: %s -> %s" % (prev_watch, canon_watch))
    if exclude_changed:
        print("  config exclude changed: %s -> %s" % (prev_exclude, canon_exclude))
    if added:
        print("  added (%d):" % len(added))
        for p in added:
            print("    + %s" % p)
    if modified:
        print("  modified (%d):" % len(modified))
        for p in modified:
            print("    ~ %s" % p)
    if removed:
        print("  removed (%d):" % len(removed))
        for p in removed:
            print("    - %s" % p)
    if not (watch_changed or exclude_changed or added or modified or removed):
        print("  (no file or config difference from stamp-manifest.json)")


def cmd_check(args):
    root, watch, docs, exclude = settings(args)
    deltas_dir = getattr(args, "deltas_dir", None)
    live, n, cur_files = hash_and_manifest(root, watch, docs, exclude)
    print("Current Architecture Hash: %s (%d watched files)\n" % (live, n))
    ok = True
    any_stale = False
    for d in docs:
        meta = read_meta(os.path.join(root, d))
        if meta is None:
            print("- %s: MISSING" % d)
            ok = False
            continue
        fresh = meta["hash"] == live
        if not fresh:
            any_stale = True
        ok = ok and fresh
        print("- %s: %s" % (d, "UP TO DATE" if fresh else "STALE"))
        print("  Doc Version:   %s\n  Last Updated:  %s\n  Recorded Hash: %s"
              % (meta["version"] or "(missing)", meta["updated"] or "(missing)", meta["hash"] or "(missing)"))
    if any_stale:
        manifest = load_stamp_manifest(root)
        if manifest is not None:
            print_stamp_diff(manifest, watch, exclude, cur_files)
    sess = load_session(root, deltas_dir=deltas_dir)
    if sess:
        pend = pending_entries(root, sess, deltas_dir=deltas_dir)
        if sess.get("mode") == "swarm":
            print("\nSwarm session %s is ACTIVE (coordinator: %s). Docs are expected to lag until the "
                  "coordinator integrates the deltas." % (sess.get("id"), sess.get("coordinator")))
        if pend:
            who = ", ".join("%s(+%d)" % (a, cnt) for a, cnt in sorted(pend.items()))
            if sess.get("mode") == "swarm" and not getattr(args, "ignore_deltas", False):
                print("PENDING DELTAS not yet integrated: %s" % who)
                ok = False
            else:
                print("Note: delta entries recorded since the last stamp: %s" % who)
    print("\nResult: documentation is %s." % ("up to date" if ok else "stale - regenerate it"))
    sys.exit(0 if ok else 1)


def bump(version, kind):
    m = re.match(r"^(\d+)\.(\d+)\.(\d+)$", version or "")
    if not m:
        return "1.0.0"
    major, minor, patch = map(int, m.groups())
    if kind == "major":
        return "%d.0.0" % (major + 1)
    if kind == "minor":
        return "%d.%d.0" % (major, minor + 1)
    return "%d.%d.%d" % (major, minor, patch + 1)


def local_stamp():
    now = datetime.datetime.now().astimezone()
    off = now.strftime("%z")
    return now.strftime("%Y-%m-%d %H:%M") + " (%s:%s)" % (off[:3], off[3:])


def insert_block(text, block):
    """Insert the metadata block after the first H1 and its intro paragraph."""
    lines = text.split("\n")
    i = next((k for k, l in enumerate(lines) if l.startswith("# ")), None)
    if i is None:
        return block + "\n\n" + text
    k = i + 1
    while k < len(lines) and not lines[k].strip():
        k += 1
    while k < len(lines) and lines[k].strip() and not lines[k].startswith("#"):
        k += 1
    tail = [""] if k < len(lines) and lines[k].strip() else []
    lines[k:k] = ["", block] + tail
    return "\n".join(lines)


def cmd_stamp(args):
    root, watch, docs, exclude, explicit_docs = settings(args, return_explicit=True)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = load_session(root, deltas_dir=deltas_dir)
    if sess and sess.get("mode") == "swarm" and getattr(args, "as_name", None) != sess.get("coordinator"):
        sys.exit("Swarm session active: only the coordinator (%s) stamps and edits the docs. "
                 "Agents write deltas instead (`delta add`). If you ARE the coordinator, pass --as %s."
                 % (sess.get("coordinator"), sess.get("coordinator")))
    live, _, file_digests = hash_and_manifest(root, watch, docs, exclude)
    existing = [m["version"] for m in (read_meta(os.path.join(root, d)) for d in docs) if m and m["version"]]
    version = args.version or (bump(existing[0], args.bump) if existing else "1.0.0")
    when = local_stamp()
    block = ("> **Doc Version:** %s\n> **Last Updated:** %s\n> **Architecture Hash:** `%s`"
             % (version, when, live))
    meta_fields = (("Doc Version", RE_VERSION), ("Last Updated", RE_UPDATED), ("Architecture Hash", RE_HASH))
    prepared = []
    for d in docs:
        path = os.path.join(root, d)
        if not os.path.exists(path):
            if explicit_docs:
                print("WARNING: configured doc is missing (skipped): %s" % d, file=sys.stderr)
            else:
                print("skip (missing): %s" % d)
            continue
        with open(path, encoding="utf-8", newline="") as f:
            text = f.read()
        nl = "\r\n" if "\r\n" in text else "\n"
        text = text.replace("\r\n", "\n")
        found_meta = [name for name, pat in meta_fields if pat.search(text)]
        if len(found_meta) == 3:
            text = RE_VERSION.sub(lambda m: "> **Doc Version:** " + version, text, 1)
            text = RE_UPDATED.sub(lambda m: "> **Last Updated:** " + when, text, 1)
            text = RE_HASH.sub(lambda m: "> **Architecture Hash:** `%s`" % live, text, 1)
        elif found_meta:
            missing = [name for name, _ in meta_fields if name not in found_meta]
            sys.exit(
                "%s has a partial metadata block (found: %s; missing: %s). "
                "Restore all 3 lines or remove the partial block before running `stamp`."
                % (d, ", ".join(found_meta), ", ".join(missing))
            )
        else:
            text = insert_block(text, block)
        prepared.append((d, path, text.replace("\n", nl)))
    for d, path, out_text in prepared:
        atomic_write_text(path, out_text, newline="")
        print("stamped %s -> %s | %s | %s" % (d, version, when, live))
    if prepared:
        save_stamp_manifest(root, live, watch, exclude, file_digests)
    if sess:
        _, _, vec = load_all(root, deltas_dir=deltas_dir)
        sess["integrated"] = dict(vec)
        save_session(root, sess, deltas_dir=deltas_dir)
        print("recorded integration watermark for the delta session")


def tree(root, depth):
    out = []

    def rec(d, level):
        try:
            names = sorted(os.listdir(d), key=str.lower)
        except OSError:
            return
        for n in names:
            p = os.path.join(d, n)
            if os.path.isdir(p):
                if n in SKIP_DIRS or n.startswith(".") and n not in (".github", ".cursor", ".claude"):
                    continue
                out.append("%s%s/" % ("  " * level, n))
                if level + 1 < depth:
                    rec(p, level + 1)
            elif level < depth:
                out.append("%s%s" % ("  " * level, n))
    rec(root, 0)
    return out


def package_json_info(root):
    p = os.path.join(root, "package.json")
    if not os.path.exists(p):
        return None
    try:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
    except ValueError:
        return {"error": "package.json is not valid JSON"}
    return {"name": d.get("name"), "version": d.get("version"), "scripts": d.get("scripts", {}),
            "dependencies": d.get("dependencies", {}), "devDependencies": d.get("devDependencies", {}),
            "engines": d.get("engines"), "packageManager": d.get("packageManager"), "workspaces": d.get("workspaces")}


def other_deps(root):
    deps = {}
    p = os.path.join(root, "requirements.txt")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            deps["requirements.txt"] = [re.split(r"[<>=~! ;\[]", l.strip())[0] for l in f
                                        if l.strip() and not l.startswith(("#", "-"))]
    p = os.path.join(root, "pyproject.toml")
    if os.path.exists(p):
        deps["pyproject.toml"] = "present - read it for [project].dependencies / tool sections"
    p = os.path.join(root, "go.mod")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            deps["go.mod"] = re.findall(r"^\s*(?:require\s+)?([\w./\-]+\.[\w./\-]+)\s+v[\w.\-+]+", f.read(), re.M)
    p = os.path.join(root, "Cargo.toml")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            txt = f.read()
        sec = re.search(r"\[dependencies\](.*?)(?:\n\[|\Z)", txt, re.S)
        deps["Cargo.toml"] = re.findall(r"^([\w\-]+)\s*=", sec.group(1), re.M) if sec else []
    return deps


def cmd_scan(args):
    root = os.path.abspath(args.root)
    cfg = load_config(root)
    deltas_dir = getattr(args, "deltas_dir", None)
    ext_count, dir_src = {}, {}
    files = git_files(root, ["."])
    if files is None:
        files = walk_files(root, ["."])
    for f in files:
        f = norm(f)
        if any(part in SKIP_DIRS for part in f.split("/")[:-1]):
            continue
        e = os.path.splitext(f)[1].lower()
        if e in SOURCE_EXT:
            ext_count[e] = ext_count.get(e, 0) + 1
            top = f.split("/")[0] if "/" in f else "."
            dir_src[top] = dir_src.get(top, 0) + 1
    suggested = sorted(d for d in dir_src if d != ".")
    suggested += [m for m in MANIFESTS if os.path.exists(os.path.join(root, m)) and m not in ("Makefile", "Dockerfile")]
    root_src = sorted(norm(f) for f in files if "/" not in norm(f) and os.path.splitext(f)[1].lower() in SOURCE_EXT)
    for rf in root_src:
        if rf not in suggested:
            suggested.append(rf)
    entry_names = ("main", "index", "app", "server", "cli", "manage", "__main__")
    entries = [f for f in files if os.path.splitext(os.path.basename(f))[0].lower() in entry_names
               and os.path.splitext(f)[1].lower() in SOURCE_EXT and norm(f).count("/") <= 2]
    docs = cfg.get("docs") or DEFAULT_DOCS
    note = ("Source dirs plus manifests. Drop tests/fixtures/generated dirs if they churn. "
            "Never include doc files or lockfiles.")
    if root_src:
        note += " Root-level source files detected and included: %s." % ", ".join(root_src)
    info = {
        "root": root,
        "name": os.path.basename(root),
        "is_git_repo": os.path.isdir(os.path.join(root, ".git")),
        "languages_by_file_count": dict(sorted(ext_count.items(), key=lambda kv: -kv[1])),
        "manifests": [m for m in MANIFESTS if os.path.exists(os.path.join(root, m))],
        "package_json": package_json_info(root),
        "other_dependencies": other_deps(root),
        "suggested_watch": suggested,
        "suggested_watch_note": note,
        "likely_entry_points": sorted(entries)[:15],
        "existing_config": cfg or None,
        "existing_docs": {d: read_meta(os.path.join(root, d)) for d in docs if os.path.exists(os.path.join(root, d))},
        "agent_files": [a for a in AGENT_FILES if os.path.exists(os.path.join(root, a))],
        "existing_doc_check_scripts": [f for f in files if re.search(r"(check|verify).*docs|docs.*(check|verify)", f, re.I)],
        "existing_skills_dirs": [d for d in (".agents/skills", "skills", ".claude/skills", ".cursor/skills", ".github/skills")
                                 if os.path.isdir(os.path.join(root, d))],
        "delta_session": session_summary(root, deltas_dir=deltas_dir),
        "tree": tree(root, args.depth),
    }
    print(json.dumps(info, indent=2))


# ---------------------------------------------------------------------------
# Deltas: per-agent append-only logs, a live aggregate, contracts and pins.
#
# Layout (never hashed, safe to gitignore or commit):
#   .project-docs/swarm/session.json   mode, coordinator, cap, ownership map, integration watermark
#   .project-docs/swarm/base.json      Architecture Hash + per-file digests at session start
#   .project-docs/swarm/deltas/<agent>.md   ONE file per agent, written only by that agent
#   .project-docs/swarm/sync/<agent>.json   what that agent last saw via `delta aggregate --agent`
#   .project-docs/swarm/archive/<session>/  closed sessions
# ---------------------------------------------------------------------------
SWARM_DIR = os.path.join(".project-docs", "swarm")
KINDS = ("plan", "result", "correction", "request", "objection", "question",
         "decision", "note", "checkpoint")
DOC_RELEVANT_KINDS = ("plan", "result", "correction")
AGENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
RE_ENTRY = re.compile(r"^## \[([A-Za-z0-9._-]+)#(\d+)\] (\w+) \| (\S+)\s*$")
FIELD_RE = re.compile(r"^([a-z]+):[ \t]*(.*)$")
FIELDS = ("contract", "supersedes", "consumes", "affects", "to", "paths", "closes",
          "bump", "docs", "freeze", "unfreeze")
REF_RE = re.compile(r"^([A-Za-z0-9._-]+)(?:@r(\d+))?$")
BUMP_ORDER = {"patch": 0, "minor": 1, "major": 2}
DEFAULT_CAP = 3


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds")


def resolve_deltas_dir(root, deltas_dir=None):
    val = deltas_dir or os.environ.get("PROJECT_DOCS_DELTAS_DIR") or load_config(root).get("deltas_dir")
    if val:
        return os.path.abspath(os.path.join(root, val))
    return os.path.join(root, SWARM_DIR)


def swarm_paths(root, deltas_dir=None):
    base = resolve_deltas_dir(root, deltas_dir=deltas_dir)
    return {"base": base, "session": os.path.join(base, "session.json"),
            "manifest": os.path.join(base, "base.json"), "deltas": os.path.join(base, "deltas"),
            "sync": os.path.join(base, "sync"), "archive": os.path.join(base, "archive")}


def load_session(root, deltas_dir=None):
    p = swarm_paths(root, deltas_dir=deltas_dir)["session"]
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def save_session(root, sess, deltas_dir=None):
    p = swarm_paths(root, deltas_dir=deltas_dir)["session"]
    atomic_write_json(p, sess, indent=2)


def csv(s):
    return [x.strip() for x in (s or "").split(",") if x.strip()]


def parse_ref(s):
    m = REF_RE.match((s or "").strip())
    if not m:
        return None
    return m.group(1), (int(m.group(2)) if m.group(2) else None)


def one_line(text, n=200):
    t = " ".join((text or "").split())
    return t if len(t) <= n else t[: n - 3] + "..."


def clean_path(p):
    s = re.sub(r"^(?:\./)+", "", norm(p.strip())).rstrip("/")
    return s or "."


def under(path, prefix):
    p, q = path.strip("/"), prefix.strip("/")
    return q in ("", ".") or p == q or p.startswith(q + "/")


# ---- parsing ---------------------------------------------------------------

def parse_entries(text):
    entries, cur = [], None
    for line in text.replace("\r\n", "\n").split("\n"):
        m = RE_ENTRY.match(line)
        if m:
            if cur:
                entries.append(cur)
            cur = {"agent": m.group(1), "n": int(m.group(2)), "kind": m.group(3), "ts": m.group(4),
                   "fields": {}, "body_lines": [], "in_fields": True}
            continue
        if cur is None:
            continue
        if cur["in_fields"]:
            fm = FIELD_RE.match(line)
            if fm and fm.group(1) in FIELDS:
                cur["fields"][fm.group(1)] = fm.group(2).strip()
                continue
            cur["in_fields"] = False
            if not line.strip():
                continue
        cur["body_lines"].append(line)
    if cur:
        entries.append(cur)
    for e in entries:
        e["body"] = "\n".join(e.pop("body_lines")).strip()
        e.pop("in_fields")
        e["id"] = "%s#%d" % (e["agent"], e["n"])
    return entries


def load_all(root, deltas_dir=None):
    """Return (entries sorted by time, file problems, {agent: last entry number})."""
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    entries, problems = [], []
    if os.path.isdir(sp["deltas"]):
        for fn in sorted(os.listdir(sp["deltas"])):
            if not fn.endswith(".md"):
                continue
            stem = fn[:-3]
            with open(os.path.join(sp["deltas"], fn), encoding="utf-8", newline="") as f:
                text = f.read()
            for lineno, line in enumerate(text.replace("\r\n", "\n").split("\n"), 1):
                if line.startswith("## [") and not RE_ENTRY.match(line):
                    problems.append({
                        "agent": stem,
                        "entry": None,
                        "msg": "%s:%d: malformed entry header: %s" % (fn, lineno, line.strip()),
                    })
            parsed = parse_entries(text)
            for e in parsed:
                if e["agent"] != stem:
                    problems.append({"agent": e["agent"], "entry": e["id"],
                                     "msg": "entry %s sits in %s.md: agents may only write their own file" % (e["id"], stem)})
                entries.append(e)
    entries.sort(key=lambda e: (e["ts"], e["agent"], e["n"]))
    vec = {}
    for e in entries:
        vec[e["agent"]] = max(vec.get(e["agent"], 0), e["n"])
    return entries, problems, vec


def aggregate_hash(root, deltas_dir=None):
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    h = hashlib.sha256()
    if os.path.isdir(sp["deltas"]):
        for fn in sorted(os.listdir(sp["deltas"])):
            if fn.endswith(".md"):
                with open(os.path.join(sp["deltas"], fn), "rb") as f:
                    h.update(fn.encode() + b"\0" + f.read().replace(b"\r\n", b"\n") + b"\0")
    return "agg:" + h.hexdigest()[:12]


def pending_entries(root, sess, deltas_dir=None):
    entries, _, _ = load_all(root, deltas_dir=deltas_dir)
    done = sess.get("integrated", {})
    counts = {}
    for e in entries:
        if e["kind"] in DOC_RELEVANT_KINDS and e["n"] > done.get(e["agent"], 0):
            counts[e["agent"]] = counts.get(e["agent"], 0) + 1
    return counts


def session_summary(root, deltas_dir=None):
    sess = load_session(root, deltas_dir=deltas_dir)
    if not sess:
        return None
    _, _, vec = load_all(root, deltas_dir=deltas_dir)
    return {"id": sess.get("id"), "mode": sess.get("mode"), "coordinator": sess.get("coordinator"),
            "agents_with_deltas": sorted(vec), "pending": pending_entries(root, sess, deltas_dir=deltas_dir)}


# ---- state -----------------------------------------------------------------

def assigned_owner(sess, name):
    for a, c in (sess.get("agents") or {}).items():
        if name in c.get("contracts", []):
            return a
    return None


def path_owner(sess, path):
    best, blen = None, -1
    for a, c in (sess.get("agents") or {}).items():
        for pre in c.get("paths", []):
            if under(path, pre) and len(pre.strip("/")) > blen:
                best, blen = a, len(pre.strip("/"))
    return best


def can_close(agent, target, sess, contracts):
    if sess.get("mode") != "swarm" or agent == sess.get("coordinator") or target["agent"] == agent:
        return True
    to = target["fields"].get("to")
    if to:
        return to == agent
    cref = parse_ref(target["fields"].get("contract", ""))
    return bool(cref and contracts.get(cref[0], {}).get("owner") == agent)


def item_target(e, contracts, sess):
    to = e["fields"].get("to")
    if to:
        return to
    cref = parse_ref(e["fields"].get("contract", ""))
    if e["kind"] == "request" and cref and cref[0] in contracts:
        return contracts[cref[0]]["owner"]
    return sess.get("coordinator")


def build_state(sess, entries, cap):
    swarm = sess.get("mode") == "swarm"
    contracts, open_items, closed, closed_plans, pins, expected, problems = {}, {}, set(), set(), {}, {}, []
    by_id = {e["id"]: e for e in entries}
    last_unit, checkpoints = {}, {}

    def problem(e, msg):
        problems.append({"agent": e["agent"], "entry": e["id"], "msg": "%s: %s" % (e["id"], msg)})

    for e in entries:
        f, k, a = e["fields"], e["kind"], e["agent"]
        if k not in KINDS:
            problem(e, "unknown kind '%s'" % k)
            continue
        if not e["body"]:
            problem(e, "empty body: say what you did or plan and, above all, why")
        cref = parse_ref(f.get("contract", "")) if f.get("contract") else None
        name = cref[0] if cref else None

        if k in ("plan", "result", "correction"):
            last_unit[a] = e
        if k == "checkpoint":
            checkpoints[a] = e

        if k == "plan" and name:
            if name in contracts:
                problem(e, "plan on existing contract '%s' (owner %s): use a correction or a request"
                        % (name, contracts[name]["owner"]))
            else:
                owner = assigned_owner(sess, name) or a
                if swarm and owner != a:
                    problem(e, "contract '%s' is assigned to %s, not %s" % (name, owner, a))
                contracts[name] = {"owner": owner, "rev": 1, "status": "active", "revs": [(1, e["id"])],
                                   "corrections": 0, "events": 0}
                if cref[1] not in (None, 1):
                    problem(e, "a plan must declare %s@r1" % name)
        elif k == "correction" and name:
            c = contracts.get(name)
            if not c:
                problem(e, "correction on unknown contract '%s'" % name)
            else:
                if swarm and a != c["owner"]:
                    problem(e, "only the owner (%s) may correct contract '%s': file a request" % (c["owner"], name))
                if swarm and c["status"] == "frozen":
                    problem(e, "contract '%s' is frozen by a coordinator decision" % name)
                c["corrections"] += 1
                c["events"] += 1
                if swarm and cap and c["corrections"] > cap:
                    problem(e, "contract '%s' exceeded the revision cap (%d) without a coordinator decision" % (name, cap))
                if cref[1] != c["rev"] + 1:
                    problem(e, "revision jump on '%s': expected r%d, found %s"
                            % (name, c["rev"] + 1, ("r%d" % cref[1]) if cref[1] else "no revision"))
                c["rev"] = cref[1] or c["rev"] + 1
                c["revs"].append((c["rev"], e["id"]))
        elif k in ("request", "objection") and name in contracts:
            contracts[name]["events"] += 1

        if k in ("plan", "correction") and name in contracts:
            for x in csv(f.get("affects")):
                if x != a and (x, name) not in expected:
                    expected[(x, name)] = e["id"]
        if k in ("request", "objection", "question"):
            open_items[e["id"]] = e

        for cid in csv(f.get("closes")):
            t = by_id.get(cid)
            if not t:
                problem(e, "closes unknown entry '%s'" % cid)
            elif not can_close(a, t, sess, contracts):
                problem(e, "may not close %s (only the coordinator or the addressee can)" % cid)
            else:
                closed.add(cid)

        if k == "decision":
            is_coord = not swarm or a == sess.get("coordinator")
            if not is_coord:
                problem(e, "only the coordinator (%s) may record a decision" % sess.get("coordinator"))
            else:
                for cid in csv(f.get("closes")):
                    t = by_id.get(cid)
                    if t and t["kind"] == "plan":
                        closed_plans.add(cid)
            if name in contracts:
                contracts[name]["events"] = 0
                contracts[name]["corrections"] = 0
                if "freeze" in f:
                    contracts[name]["status"] = "frozen"
                if "unfreeze" in f:
                    contracts[name]["status"] = "active"

        for ref in csv(f.get("consumes")):
            r = parse_ref(ref)
            if not r or r[1] is None:
                problem(e, "pin '%s' must look like contract@rN" % ref)
            elif r[0] not in contracts:
                problem(e, "pin on unknown contract '%s'" % r[0])
            elif r[1] > contracts[r[0]]["rev"]:
                problem(e, "pin %s@r%d is ahead of the current revision r%d" % (r[0], r[1], contracts[r[0]]["rev"]))
            else:
                pins[(a, r[0])] = r[1]

    drift = []
    for (agent, name) in sorted(set(pins) | set(expected)):
        c = contracts.get(name)
        if not c or agent == c["owner"]:
            continue
        pin = pins.get((agent, name))
        if pin is None or pin < c["rev"]:
            drift.append({"agent": agent, "contract": name, "pinned": pin, "current": c["rev"],
                          "changed_in": c["revs"][-1][1]})

    flags = {}
    for n, c in contracts.items():
        fl = []
        if c["status"] == "frozen":
            fl.append("FROZEN by decision")
        if cap and c["events"] >= cap:
            fl.append("NEEDS DECISION (churn %d/%d)" % (c["events"], cap))
        if cap and c["corrections"] >= cap:
            fl.append("AT CAP: no more corrections without a decision")
        flags[n] = fl

    in_progress = {a: e for a, e in last_unit.items() if e["kind"] == "plan" and e["id"] not in closed_plans}
    return {"contracts": contracts, "open": [e for i, e in open_items.items() if i not in closed],
            "drift": drift, "pins": pins, "problems": problems, "flags": flags,
            "in_progress": in_progress, "checkpoints": checkpoints, "by_id": by_id}


# ---- change tracking ------------------------------------------------------

def file_digest(root, rel):
    with open(os.path.join(root, rel), "rb") as f:
        data = f.read()
    if b"\0" not in data[:8192]:
        data = data.replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()[:16]


def try_settings(root):
    cfg = load_config(root)
    if not cfg.get("watch"):
        return None
    return cfg["watch"], cfg.get("docs") or DEFAULT_DOCS, cfg.get("exclude", [])


def snapshot(root, st):
    watch, docs, exclude = st
    return {rel: file_digest(root, rel) for rel in watched_files(root, watch, docs, exclude)}


def changes_since_base(root, deltas_dir=None):
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    st = try_settings(root)
    if not st or not os.path.exists(sp["manifest"]):
        return None
    with open(sp["manifest"], encoding="utf-8") as f:
        base = json.load(f).get("files", {})
    cur = snapshot(root, st)
    return {"added": sorted(set(cur) - set(base)), "removed": sorted(set(base) - set(cur)),
            "modified": sorted(p for p in cur if p in base and cur[p] != base[p])}


def claims(entries):
    out = []
    for e in entries:
        if e["kind"] in ("plan", "result", "correction"):
            for p in csv(e["fields"].get("paths")):
                out.append((e["agent"], clean_path(p), e["id"]))
    return out


def overlapping_claims(cl):
    seen, out = set(), []
    for i, (a1, p1, id1) in enumerate(cl):
        for a2, p2, id2 in cl[i + 1:]:
            if a1 != a2 and (under(p1, p2) or under(p2, p1)):
                key = tuple(sorted([(a1, p1), (a2, p2)]))
                if key not in seen:
                    seen.add(key)
                    out.append({"paths": [p1, p2], "agents": [a1, a2], "entries": [id1, id2]})
    return out


# ---- validation -------------------------------------------------------------

def validate_all(root, sess, entries, file_problems, st, agent=None, finish=False, strict=False, deltas_dir=None):
    errors, warnings = [], []
    swarm = sess.get("mode") == "swarm"
    for p in file_problems + st["problems"]:
        if agent and p["agent"] != agent:
            continue
        errors.append(p["msg"])
    per_agent = {}
    for e in entries:
        per_agent.setdefault(e["agent"], []).append(e["n"])
    for a, ns in per_agent.items():
        if sorted(ns) != list(range(1, len(ns) + 1)) and (not agent or a == agent):
            warnings.append("%s: entry numbers are not contiguous (%s)" % (a, sorted(ns)))
    cl = claims(entries)
    if swarm:
        for a, p, eid in cl:
            owner = path_owner(sess, p)
            if owner and owner != a and a != sess.get("coordinator") and (not agent or a == agent):
                errors.append("%s claims %s, which is owned by %s: file a request instead" % (eid, p, owner))
    for ov in overlapping_claims(cl):
        if not agent or agent in ov["agents"]:
            warnings.append("overlapping path claims %s <-> %s (%s): coordinator must reconcile"
                            % (ov["paths"][0], ov["paths"][1], " vs ".join(ov["agents"])))
    ch = changes_since_base(root, deltas_dir=deltas_dir)
    if ch is not None and not agent:
        covered = [p for _, p, _ in cl]
        unc = [p for p in ch["added"] + ch["modified"] + ch["removed"] if not any(under(p, c) for c in covered)]
        if unc:
            msg = "%d changed file(s) since the session base are not claimed by any delta (e.g. %s)" % (len(unc), ", ".join(unc[:3]))
            (errors if strict else warnings).append(msg)
    if not agent:
        for d in st["drift"]:
            errors.append("drift: %s consumes %s@%s but the current revision is r%d (changed in %s)"
                          % (d["agent"], d["contract"], ("r%d" % d["pinned"]) if d["pinned"] else "(no pin)", d["current"], d["changed_in"]))
        for a, e in sorted(st["in_progress"].items()):
            errors.append("%s has an unfinished unit (%s): a plan with no result" % (a, e["id"]))
    if finish and agent:
        if agent in st["in_progress"]:
            errors.append("%s: a unit is still in progress (%s): record a result or correction first"
                          % (agent, st["in_progress"][agent]["id"]))
        for d in st["drift"]:
            if d["agent"] == agent:
                errors.append("%s consumes %s@%s but the current revision is r%d (changed in %s): adapt, "
                              "then record a result with --consumes %s@r%d"
                              % (agent, d["contract"], ("r%d" % d["pinned"]) if d["pinned"] else "(no pin)",
                                 d["current"], d["changed_in"], d["contract"], d["current"]))
        for e in st["open"]:
            if item_target(e, st["contracts"], sess) == agent and e["agent"] != agent:
                errors.append("%s: unanswered %s from %s: answer it (use --closes %s)" % (agent, e["kind"], e["id"], e["id"]))
    return errors, warnings


# ---- rendering ---------------------------------------------------------------

def fmt_entry(e, full=True, new=False):
    mark = "  (NEW)" if new else ""
    if not full:
        c = e["fields"].get("contract")
        return "- [%s] %s%s | %s | %s" % (e["id"], e["kind"], (" " + c) if c else "", e["ts"][:19], one_line(e["body"]))
    lines = ["## [%s] %s | %s%s" % (e["id"], e["kind"], e["ts"], mark)]
    for k in FIELDS:
        if k in e["fields"]:
            lines.append("%s: %s" % (k, e["fields"][k]))
    lines += ["", e["body"], ""]
    return "\n".join(lines)


def render(root, sess, entries, st, mode, you=None, new_only=None, last=5, deltas_dir=None):
    cap = sess.get("cap", DEFAULT_CAP)
    out = ["# Delta aggregate", "",
           "Session: %s | mode: %s | coordinator: %s | revision cap: %s"
           % (sess.get("id"), sess.get("mode"), sess.get("coordinator") or "(solo)", cap),
           "Generated: %s | %s%s" % (now_iso(), aggregate_hash(root, deltas_dir=deltas_dir), (" | you: %s" % you) if you else ""),
           "This is a live snapshot taken now. It can be stale a moment later, so rely on contract pins "
           "(`--consumes name@rN`) and `delta validate --finish`, not on having read it recently.", ""]
    agents = sess.get("agents") or {}
    if agents:
        out.append("## Assignments")
        for a, c in sorted(agents.items()):
            out.append("- %s: %s | paths: %s | contracts: %s" % (
                a, c.get("task") or "(no task text)", ", ".join(c.get("paths", [])) or "-",
                ", ".join(c.get("contracts", [])) or "-"))
        out.append("")
    out.append("## Contracts")
    if st["contracts"]:
        out += ["| contract | owner | rev | status | corrections | flags |", "|---|---|---|---|---|---|"]
        for n, c in sorted(st["contracts"].items()):
            out.append("| %s | %s | r%d | %s | %d/%s | %s |" % (
                n, c["owner"], c["rev"], c["status"], c["corrections"], cap, "; ".join(st["flags"][n]) or "-"))
    else:
        out.append("(none yet)")
    out += ["", "## Open items needing an answer or a decision"]
    if st["open"]:
        for e in st["open"]:
            out.append("- %s %s -> %s: %s" % (e["id"], e["kind"], item_target(e, st["contracts"], sess), one_line(e["body"], 160)))
    else:
        out.append("(none)")
    out += ["", "## Drift (consumers behind the owner's current revision)"]
    if st["drift"]:
        for d in st["drift"]:
            out.append("- %s: %s pinned %s, current r%d (changed in %s)" % (
                d["agent"], d["contract"], ("r%d" % d["pinned"]) if d["pinned"] else "never", d["current"], d["changed_in"]))
    else:
        out.append("(none)")
    if st["in_progress"]:
        out += ["", "## In progress (a plan with no result yet)"]
        for a, e in sorted(st["in_progress"].items()):
            out.append("- %s: %s: %s" % (a, e["id"], one_line(e["body"], 160)))
    if mode in ("compact",) and st["checkpoints"]:
        out += ["", "## Latest checkpoint per agent"]
        for a, e in sorted(st["checkpoints"].items()):
            out += ["### %s (%s)" % (e["id"], e["ts"][:19]), e["body"], ""]
    if mode == "none":
        return "\n".join(out)
    if new_only is not None:
        shown = [e for e in entries if e["agent"] != you and e["n"] > new_only.get(e["agent"], 0)]
        out += ["", "## Entries you have not seen (%d)" % len(shown), ""]
        out += [fmt_entry(e, True, True) for e in shown] or ["(nothing new since your last sync)"]
    elif mode == "compact":
        older, tail = (entries[:-last], entries[-last:]) if last else (entries, [])
        out += ["", "## Earlier entries (one line each; the body is in the agent's own file)"]
        out += [fmt_entry(e, False) for e in older] or ["(none)"]
        out += ["", "## Latest %d entries in full" % len(tail), ""]
        out += [fmt_entry(e, True) for e in tail]
    else:
        out += ["", "## All entries (chronological by timestamp; ordering across agents is advisory)", ""]
        out += [fmt_entry(e, True) for e in entries] or ["(no entries yet)"]
    return "\n".join(out)


# ---- commands ----------------------------------------------------------------

def need_session(root, deltas_dir=None):
    sess = load_session(root, deltas_dir=deltas_dir)
    if not sess:
        sys.exit("No delta session. Start one with `delta init` (or just `delta add`, which starts a solo journal).")
    return sess


def init_session(root, mode, coordinator, cap, milestone, deltas_dir=None):
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    cfg = load_config(root)
    for d in (sp["deltas"], sp["sync"]):
        os.makedirs(d, exist_ok=True)
    st = try_settings(root)
    base = None
    if st:
        h, _, digests = hash_and_manifest(root, st[0], st[1], st[2])
        base = {"hash": h, "files": digests}
        atomic_write_json(sp["manifest"], base)
    cfg_cap = (cfg.get("swarm") or {}).get("cap")
    eff_cap = cap if cap is not None else (cfg_cap if cfg_cap is not None else DEFAULT_CAP)
    sess = {"id": datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ") + ("-" + milestone if milestone else ""),
            "mode": mode, "coordinator": coordinator, "milestone": milestone,
            "cap": eff_cap,
            "created": now_iso(), "base_hash": base["hash"] if base else None, "agents": {}, "integrated": {}}
    save_session(root, sess, deltas_dir=deltas_dir)
    return sess, base


def cmd_delta_init(args):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = load_session(root, deltas_dir=deltas_dir)
    if sess:
        changed = []
        if args.mode and args.mode != sess["mode"]:
            if args.mode == "swarm" and not (args.coordinator or sess.get("coordinator")):
                sys.exit("swarm mode needs --coordinator NAME")
            sess["mode"] = args.mode
            changed.append("mode -> %s" % args.mode)
        if args.coordinator and args.coordinator != sess.get("coordinator"):
            sess["coordinator"] = args.coordinator
            changed.append("coordinator -> %s" % args.coordinator)
        if args.cap is not None and args.cap != sess.get("cap"):
            sess["cap"] = args.cap
            changed.append("cap -> %d" % args.cap)
        if changed:
            save_session(root, sess, deltas_dir=deltas_dir)
            print("Session %s updated (%s). Existing deltas and the base snapshot are kept." % (sess["id"], "; ".join(changed)))
        else:
            print("Session %s already active (mode: %s). Nothing to do." % (sess["id"], sess["mode"]))
        return
    mode = args.mode or "solo"
    if mode == "swarm" and not args.coordinator:
        sys.exit("swarm mode needs --coordinator NAME")
    sess, base = init_session(root, mode, args.coordinator, args.cap, args.milestone, deltas_dir=deltas_dir)
    print("Started %s session %s (cap %d)." % (mode, sess["id"], sess["cap"]))
    print("Base snapshot: %s" % ("%s (%d files)" % (base["hash"], len(base["files"])) if base else
                                 "skipped (no watch list in .project-docs.json yet; undocumented-change checks are off)"))
    if mode == "swarm":
        print("Next: `delta assign AGENT --paths ... --contracts ... --task ... --as %s` for each agent." % sess["coordinator"])


def cmd_delta_assign(args):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = need_session(root, deltas_dir=deltas_dir)
    if sess["mode"] != "swarm":
        sys.exit("assign is for swarm sessions: run `delta init --mode swarm --coordinator NAME` first.")
    if args.as_name != sess["coordinator"]:
        sys.exit("only the coordinator (%s) assigns work. Pass --as %s." % (sess["coordinator"], sess["coordinator"]))
    if not AGENT_RE.match(args.agent):
        sys.exit("agent names may use letters, digits, '.', '_' and '-'")
    a = sess["agents"].setdefault(args.agent, {"paths": [], "contracts": [], "task": ""})
    for c in args.contracts or []:
        other = assigned_owner(sess, c)
        if other and other != args.agent:
            sys.exit("contract '%s' is already assigned to %s" % (c, other))
        if c not in a["contracts"]:
            a["contracts"].append(c)
    for p in args.paths or []:
        p = clean_path(p)
        for o, cfg in sess["agents"].items():
            if o != args.agent and p in [clean_path(x) for x in cfg.get("paths", [])]:
                sys.exit("path '%s' is already owned by %s" % (p, o))
        if p not in a["paths"]:
            a["paths"].append(p)
    if args.task:
        a["task"] = args.task
    save_session(root, sess, deltas_dir=deltas_dir)
    print("%s: task=%s | paths=%s | contracts=%s" % (args.agent, a["task"] or "-", ", ".join(a["paths"]) or "-",
                                                    ", ".join(a["contracts"]) or "-"))


def read_body(args):
    if args.body_file:
        if args.body_file == "-":
            return sys.stdin.read().strip()
        with open(args.body_file, encoding="utf-8") as f:
            return f.read().strip()
    if args.body is not None:
        return args.body.strip()
    if not sys.stdin.isatty():
        return sys.stdin.read().strip()
    return ""


def cmd_delta_add(args):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    agent, kind = args.agent, args.kind
    if not AGENT_RE.match(agent):
        sys.exit("agent names may use letters, digits, '.', '_' and '-'")
    sess = load_session(root, deltas_dir=deltas_dir)
    if sess is None:
        sess, _ = init_session(root, "solo", None, None, None, deltas_dir=deltas_dir)
        print("(started a solo journal session %s)" % sess["id"])
    swarm = sess["mode"] == "swarm"
    cap = sess.get("cap", DEFAULT_CAP)
    body = read_body(args)
    if not body:
        sys.exit("A body is required: say what you did or plan and, above all, WHY (--body, --body-file or stdin).")
    entries, fprobs, vec = load_all(root, deltas_dir=deltas_dir)
    st = build_state(sess, entries, cap)
    if not swarm and any(a != agent for a in vec):
        print("warning: more than one agent is writing deltas but the session is solo. "
              "Run `delta init --mode swarm --coordinator NAME` to enable ownership and contract rules.", file=sys.stderr)
    fields = {}
    name = args.contract
    cur = st["contracts"].get(name) if name else None
    if kind == "plan" and name:
        if cur:
            sys.exit("contract '%s' exists (owner %s, r%d): use --kind correction if you own it, otherwise --kind request."
                     % (name, cur["owner"], cur["rev"]))
        owner = assigned_owner(sess, name) or agent
        if swarm and owner != agent:
            sys.exit("contract '%s' is assigned to %s: only the owner writes its plan." % (name, owner))
        fields["contract"] = "%s@r1" % name
    elif kind == "correction":
        if not name:
            sys.exit("--contract is required for a correction")
        if not cur:
            sys.exit("unknown contract '%s'" % name)
        if swarm and cur["owner"] != agent:
            sys.exit("only the owner (%s) may correct '%s'. File a request: --kind request --contract %s --to %s"
                     % (cur["owner"], name, name, cur["owner"]))
        if swarm and cur["status"] == "frozen":
            sys.exit("contract '%s' is frozen by a coordinator decision. Ask via --kind question." % name)
        if swarm and cap and cur["corrections"] >= cap:
            sys.exit("contract '%s' has reached the revision cap (%d). Do not edit it again: file --kind question to "
                     "the coordinator and wait for a decision." % (name, cap))
        fields["contract"] = "%s@r%d" % (name, cur["rev"] + 1)
        fields["supersedes"] = "%s@r%d" % (name, cur["rev"])
    elif kind in ("request", "objection"):
        if not name or not cur:
            sys.exit("--contract naming an existing contract is required for a %s" % kind)
        fields["contract"] = name
        if swarm and kind == "request" and cur["owner"] == agent:
            sys.exit("you own '%s': make the change with --kind correction." % name)
        fields["to"] = args.to or (cur["owner"] if kind == "request" else sess.get("coordinator") or "")
    elif kind == "question":
        if name:
            fields["contract"] = name
        fields["to"] = args.to or sess.get("coordinator") or "user"
    elif kind == "decision":
        if swarm and agent != sess.get("coordinator"):
            sys.exit("only the coordinator (%s) records decisions." % sess.get("coordinator"))
        if name:
            if not cur:
                sys.exit("unknown contract '%s'" % name)
            fields["contract"] = name
        if args.freeze:
            fields["freeze"] = "yes"
        if args.unfreeze:
            fields["unfreeze"] = "yes"
    elif name:
        fields["contract"] = name
    for ref in args.consumes or []:
        r = parse_ref(ref)
        if not r or r[1] is None:
            sys.exit("--consumes needs an explicit revision, e.g. orders@r2 (you pin what you actually built against)")
        c = st["contracts"].get(r[0])
        if not c:
            sys.exit("unknown contract '%s' in --consumes" % r[0])
        if r[1] > c["rev"]:
            sys.exit("%s@r%d is ahead of the current revision r%d" % (r[0], r[1], c["rev"]))
    if args.consumes:
        fields["consumes"] = ", ".join(args.consumes)
    if args.affects:
        fields["affects"] = ", ".join(args.affects)
    if args.paths:
        fields["paths"] = ", ".join(clean_path(p) for p in args.paths)
    if args.docs:
        fields["docs"] = "; ".join(args.docs)
    if args.bump:
        fields["bump"] = args.bump
    for cid in args.closes or []:
        t = st["by_id"].get(cid)
        if not t:
            sys.exit("--closes: unknown entry '%s'" % cid)
        if not can_close(agent, t, sess, st["contracts"]):
            sys.exit("--closes %s: only the coordinator or the addressee can close it." % cid)
    if args.closes:
        fields["closes"] = ", ".join(args.closes)
    if swarm and kind in ("plan", "result", "correction") and agent != sess.get("coordinator"):
        for p in csv(fields.get("paths")):
            o = path_owner(sess, p)
            if o and o != agent:
                sys.exit("path %s is owned by %s: file a request instead of claiming it." % (p, o))
    n = vec.get(agent, 0) + 1
    lines = ["## [%s#%d] %s | %s" % (agent, n, kind, now_iso())]
    for k in FIELDS:
        if k in fields:
            lines.append("%s: %s" % (k, fields[k]))
    text = "\n".join(lines) + "\n\n" + body + "\n\n"
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    os.makedirs(sp["deltas"], exist_ok=True)
    path = os.path.join(sp["deltas"], agent + ".md")
    new = not os.path.exists(path)
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        if new:
            f.write("# Delta log: %s\n\n<!-- Append-only and owned by %s: only this agent writes here. "
                    "Use `project_docs.py delta add`. -->\n\n" % (agent, agent))
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    print("Wrote [%s#%d] %s%s" % (agent, n, kind, (" " + fields["contract"]) if "contract" in fields else ""))
    if kind == "correction":
        if not args.affects:
            print("tip: add --affects <agents> so consumers see the drift and must adapt.")
        if swarm and cap:
            left = cap - (cur["corrections"] + 1)
            if left <= 0:
                print("note: '%s' is now at its revision cap; further changes need a coordinator decision." % name)
    if kind == "plan" and not args.paths:
        print("tip: --paths lets validate cross-check your changes against the files you actually touch.")


def cmd_delta_view(args, mode):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = need_session(root, deltas_dir=deltas_dir)
    entries, fprobs, vec = load_all(root, deltas_dir=deltas_dir)
    st = build_state(sess, entries, sess.get("cap", DEFAULT_CAP))
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    you = getattr(args, "agent", None)
    seen = None
    if getattr(args, "new", False):
        if not you:
            sys.exit("--new needs --agent NAME")
        p = os.path.join(sp["sync"], you + ".json")
        if os.path.exists(p):
            with open(p, encoding="utf-8") as f:
                seen = json.load(f).get("seen", {})
        else:
            seen = {}
    if getattr(args, "json", False):
        shown_entries = (
            [e for e in entries if e["agent"] != you and e["n"] > seen.get(e["agent"], 0)]
            if seen is not None
            else entries
        )
        data = {"session": sess, "aggregate_hash": aggregate_hash(root, deltas_dir=deltas_dir),
                "contracts": {n: dict(c, revs=[list(r) for r in c["revs"]], flags=st["flags"][n]) for n, c in st["contracts"].items()},
                "open": [e["id"] for e in st["open"]], "drift": st["drift"], "problems": st["problems"] + fprobs,
                "entries": shown_entries, "vector": vec}
        print(json.dumps(data, indent=2))
    else:
        print(render(root, sess, entries, st, mode, you=you, new_only=seen, last=getattr(args, "last", 5),
                     deltas_dir=deltas_dir))
    if you and mode != "none" and not getattr(args, "no_record", False):
        os.makedirs(sp["sync"], exist_ok=True)
        atomic_write_json(os.path.join(sp["sync"], you + ".json"),
                          {"seen": vec, "at": now_iso(), "hash": aggregate_hash(root, deltas_dir=deltas_dir)})


def cmd_delta_validate(args):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = need_session(root, deltas_dir=deltas_dir)
    entries, fprobs, vec = load_all(root, deltas_dir=deltas_dir)
    st = build_state(sess, entries, sess.get("cap", DEFAULT_CAP))
    errors, warnings = validate_all(root, sess, entries, fprobs, st, agent=args.agent, finish=args.finish,
                                    strict=args.strict, deltas_dir=deltas_dir)
    for w in warnings:
        print("WARN  " + w)
    for e in errors:
        print("ERROR " + e)
    print("\n%d error(s), %d warning(s)%s." % (len(errors), len(warnings), " for %s" % args.agent if args.agent else ""))
    sys.exit(1 if errors else 0)


def cmd_delta_merge_plan(args):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = need_session(root, deltas_dir=deltas_dir)
    entries, fprobs, vec = load_all(root, deltas_dir=deltas_dir)
    st = build_state(sess, entries, sess.get("cap", DEFAULT_CAP))
    errors, warnings = validate_all(root, sess, entries, fprobs, st, deltas_dir=deltas_dir)
    ch = changes_since_base(root, deltas_dir=deltas_dir)
    cl = claims(entries)
    bump_level = "patch"
    docs_aff, per_agent = {}, {}
    for e in entries:
        b = e["fields"].get("bump")
        if b in BUMP_ORDER and BUMP_ORDER[b] > BUMP_ORDER[bump_level]:
            bump_level = b
        for sec in [x.strip() for x in e["fields"].get("docs", "").split(";") if x.strip()]:
            docs_aff.setdefault(sec, []).append(e["id"])
        per_agent.setdefault(e["agent"], []).append(
            {"id": e["id"], "kind": e["kind"], "contract": e["fields"].get("contract"),
             "paths": csv(e["fields"].get("paths")), "summary": one_line(e["body"], 240)})
    unc = []
    if ch is not None:
        unc = [p for p in ch["added"] + ch["modified"] + ch["removed"] if not any(under(p, c) for _, c, _ in cl)]
    plan = {
        "session": {k: sess.get(k) for k in ("id", "mode", "coordinator", "milestone", "base_hash", "cap")},
        "aggregate_hash": aggregate_hash(root, deltas_dir=deltas_dir),
        "assignments": sess.get("agents"),
        "contracts": {n: {"owner": c["owner"], "rev": c["rev"], "status": c["status"], "flags": st["flags"][n]}
                      for n, c in st["contracts"].items()},
        "open_items": [{"id": e["id"], "kind": e["kind"], "to": item_target(e, st["contracts"], sess),
                        "summary": one_line(e["body"], 200)} for e in st["open"]],
        "drift": st["drift"],
        "docs_affected": docs_aff,
        "agents": per_agent,
        "changed_since_base": ch,
        "uncovered_changes": unc,
        "overlapping_claims": overlapping_claims(cl),
        "suggested_bump": bump_level,
        "validation": {"errors": errors, "warnings": warnings},
        "next_steps": [
            "Resolve open_items, drift, overlapping_claims and validation errors (record decisions with `delta add --kind decision`).",
            "Investigate uncovered_changes in the code: an agent forgot to log them.",
            "Read the full bodies (`delta aggregate`) for the WHY, then verify claims against the final code.",
            "Update PROJECT_STRUCTURE.md, README.md, docs/, CHANGELOG.md and ROADMAP.md; then `stamp --as COORDINATOR --bump %s` and `check`." % bump_level,
            "`delta close --as COORDINATOR` archives the session."],
    }
    print(json.dumps(plan, indent=2))


def cmd_delta_close(args):
    root = os.path.abspath(args.root)
    deltas_dir = getattr(args, "deltas_dir", None)
    sess = need_session(root, deltas_dir=deltas_dir)
    if sess["mode"] == "swarm" and args.as_name != sess["coordinator"]:
        sys.exit("only the coordinator (%s) closes a swarm session. Pass --as %s." % (sess["coordinator"], sess["coordinator"]))
    entries, fprobs, vec = load_all(root, deltas_dir=deltas_dir)
    st = build_state(sess, entries, sess.get("cap", DEFAULT_CAP))
    errors, warnings = validate_all(root, sess, entries, fprobs, st, deltas_dir=deltas_dir)
    blockers = []
    if errors:
        blockers.append("%d validation error(s): run `delta validate`" % len(errors))
    if st["open"]:
        blockers.append("%d open request/objection/question item(s)" % len(st["open"]))
    pend = pending_entries(root, sess, deltas_dir=deltas_dir)
    if pend:
        blockers.append("entries not yet integrated (%s): update the docs, then run `stamp`"
                        % ", ".join("%s(+%d)" % kv for kv in sorted(pend.items())))
    s = try_settings(root)
    if s:
        live, _ = architecture_hash(root, *s)
        for d in s[1]:
            meta = read_meta(os.path.join(root, d))
            if meta is not None and meta["hash"] != live:
                blockers.append("%s is stale against the code: run `stamp` and `check`" % d)
    if blockers and not args.force:
        print("Cannot close the session:")
        for b in blockers:
            print("  - " + b)
        print("Fix these or pass --force.")
        sys.exit(1)
    sp = swarm_paths(root, deltas_dir=deltas_dir)
    dest = os.path.join(sp["archive"], sess["id"])
    os.makedirs(dest, exist_ok=True)
    for key in ("deltas", "sync", "session", "manifest"):
        if os.path.exists(sp[key]):
            os.replace(sp[key], os.path.join(dest, os.path.basename(sp[key])))
    try:
        shown_dest = os.path.relpath(dest, root)
    except ValueError:
        shown_dest = dest
    print("Archived session %s to %s" % (sess["id"], shown_dest))
    cfg = load_config(root)
    for key in ("changelog", "roadmap"):
        path = cfg.get(key) or {"changelog": "CHANGELOG.md", "roadmap": "ROADMAP.md"}[key]
        full = os.path.join(root, path)
        if os.path.exists(full):
            created = sess.get("created", "")
            mt = datetime.datetime.fromtimestamp(os.path.getmtime(full), datetime.timezone.utc).isoformat()
            if created and mt < created:
                print("reminder: %s was not modified during this session: fold the deltas' WHY into it." % path)


def cmd_delta(args):
    c = args.dcmd
    if c == "init":
        cmd_delta_init(args)
    elif c == "assign":
        cmd_delta_assign(args)
    elif c == "add":
        cmd_delta_add(args)
    elif c == "aggregate":
        cmd_delta_view(args, "compact" if args.compact else "full")
    elif c == "resume":
        root = os.path.abspath(args.root)
        if not load_session(root, deltas_dir=getattr(args, "deltas_dir", None)):
            print("No active delta session.")
            return
        args.compact = True
        cmd_delta_view(args, "compact")
    elif c == "status":
        cmd_delta_view(args, "none")
    elif c == "validate":
        cmd_delta_validate(args)
    elif c == "merge-plan":
        cmd_delta_merge_plan(args)
    elif c == "close":
        cmd_delta_close(args)


def add_delta_parser(sub):
    d = sub.add_parser("delta", help="per-agent delta logs for swarms and session handoff",
                       formatter_class=argparse.RawDescriptionHelpFormatter,
                       description="Per-agent append-only delta logs. Each agent writes ONLY its own file; the "
                                   "coordinator (or lone agent) alone edits PROJECT_STRUCTURE.md and stamps.")
    ds = d.add_subparsers(dest="dcmd", required=True)

    def mk(name, help_):
        p = ds.add_parser(name, help=help_)
        p.add_argument("--root", default=".")
        p.add_argument("--deltas-dir", help="override swarm/delta directory (also via PROJECT_DOCS_DELTAS_DIR or config)")
        return p

    p = mk("init", "start (or upgrade) a session: solo journal or swarm")
    p.add_argument("--mode", choices=["solo", "swarm"])
    p.add_argument("--coordinator")
    p.add_argument("--milestone")
    p.add_argument("--cap", type=int, help="max corrections per contract before a coordinator decision (default 3)")
    p = mk("assign", "coordinator: record an agent's task, owned paths and contracts")
    p.add_argument("agent")
    p.add_argument("--paths", nargs="+")
    p.add_argument("--contracts", nargs="+")
    p.add_argument("--task")
    p.add_argument("--as", dest="as_name", help="coordinator name")
    p = mk("add", "append an entry to your own delta file")
    p.add_argument("--agent", required=True)
    p.add_argument("--kind", required=True, choices=KINDS)
    p.add_argument("--contract")
    p.add_argument("--to")
    p.add_argument("--consumes", nargs="+", metavar="CONTRACT@rN")
    p.add_argument("--affects", nargs="+", metavar="AGENT")
    p.add_argument("--paths", nargs="+")
    p.add_argument("--closes", nargs="+", metavar="AGENT#N")
    p.add_argument("--docs", nargs="+", metavar="SECTION")
    p.add_argument("--bump", choices=list(BUMP_ORDER))
    p.add_argument("--freeze", action="store_true")
    p.add_argument("--unfreeze", action="store_true")
    p.add_argument("--body")
    p.add_argument("--body-file")
    for name, help_ in (("aggregate", "live combined view of every agent's deltas (full by default)"),
                        ("resume", "compact view for starting or resuming a session"),
                        ("status", "dashboard only: contracts, open items, drift, in-progress units")):
        p = mk(name, help_)
        p.add_argument("--agent", help="who is reading; records what you have seen (not for status)")
        if name != "status":
            p.add_argument("--new", action="store_true", help="only entries you have not seen (needs --agent)")
            p.add_argument("--last", type=int, default=5, help="entries shown in full in compact view")
            p.add_argument("--no-record", action="store_true")
            p.add_argument("--json", action="store_true")
        if name == "aggregate":
            p.add_argument("--compact", action="store_true")
    p = mk("validate", "check format, ownership, contract rules, caps and drift (exit 1 on errors)")
    p.add_argument("--agent")
    p.add_argument("--finish", action="store_true", help="finish gate for --agent: no drift, no open unit, no unanswered requests")
    p.add_argument("--strict", action="store_true", help="treat unclaimed changes as errors")
    p = mk("merge-plan", "coordinator: JSON input for integrating the deltas into the docs")
    p = mk("close", "coordinator: archive the session once docs are integrated and stamped")
    p.add_argument("--as", dest="as_name", help="coordinator name")
    p.add_argument("--force", action="store_true")
    d.set_defaults(fn=cmd_delta)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn in (("scan", cmd_scan), ("hash", cmd_hash), ("check", cmd_check), ("stamp", cmd_stamp)):
        sp = sub.add_parser(name)
        sp.add_argument("--root", default=".")
        sp.add_argument("--deltas-dir", help="override swarm/delta directory (also via PROJECT_DOCS_DELTAS_DIR or config)")
        if name == "scan":
            sp.add_argument("--depth", type=int, default=3)
        else:
            sp.add_argument("--watch", nargs="+", help="paths to fingerprint (overrides config)")
            sp.add_argument("--docs", nargs="+", help="doc files carrying the metadata block")
        if name == "stamp":
            sp.add_argument("--bump", choices=["major", "minor", "patch"], default="patch")
            sp.add_argument("--version", help="set an explicit version instead of bumping")
            sp.add_argument("--as", dest="as_name", help="coordinator name (required during a swarm session)")
        if name == "check":
            sp.add_argument("--ignore-deltas", action="store_true", help="do not treat pending swarm deltas as stale")
        sp.set_defaults(fn=fn)
    add_delta_parser(sub)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
