"""Automated test suite for project_docs.py (stdlib unittest only)."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

SCRIPT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "scripts", "project_docs.py")
)


def load_module():
    spec = importlib.util.spec_from_file_location("project_docs", SCRIPT_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


pd = load_module()


def run_cli(*args, cwd=None, env=None, input_text=None):
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    return subprocess.run(
        [sys.executable, SCRIPT_PATH] + list(args),
        cwd=cwd,
        env=merged_env,
        input=input_text,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


def write_file(root, rel, content, binary=False, newline="\n"):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if binary:
        with open(path, "wb") as f:
            f.write(content)
    else:
        with open(path, "w", encoding="utf-8", newline=newline) as f:
            f.write(content)
    return path


def make_repo(root, config=None, doc_text="# Demo\n\nIntro line.\n\n## Details\n"):
    write_file(root, "src/app.py", "print('hello')\n")
    write_file(root, "src/util.py", "def add(a, b):\n    return a + b\n")
    if doc_text is not None:
        write_file(root, "PROJECT_STRUCTURE.md", doc_text)
    if config is not None:
        write_file(root, ".project-docs.json", json.dumps(config, indent=2))


class TestProjectDocs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    # 1. hash / stamp / check happy path, CRLF vs LF, binary files
    def test_hash_stamp_check_crlf_and_binary(self):
        make_repo(self.root, config={"watch": ["src"]})

        # Initial hash
        res_h1 = run_cli("hash", "--root", self.root)
        self.assertEqual(res_h1.returncode, 0, res_h1.stderr)
        h1 = res_h1.stdout.split()[0]

        # Convert text file to CRLF: hash must stay identical
        write_file(self.root, "src/app.py", "print('hello')\r\n", newline="")
        res_h2 = run_cli("hash", "--root", self.root)
        self.assertEqual(res_h2.returncode, 0, res_h2.stderr)
        self.assertEqual(res_h2.stdout.split()[0], h1)

        # Add a binary file with embedded NUL + CRLF bytes: must hash cleanly & change on CRLF byte change
        write_file(self.root, "src/blob.bin", b"\x00\x01\r\n\x02", binary=True)
        res_b1 = run_cli("hash", "--root", self.root)
        self.assertEqual(res_b1.returncode, 0, res_b1.stderr)
        hb1 = res_b1.stdout.split()[0]
        self.assertNotEqual(hb1, h1)

        write_file(self.root, "src/blob.bin", b"\x00\x01\n\x02", binary=True)
        res_b2 = run_cli("hash", "--root", self.root)
        self.assertEqual(res_b2.returncode, 0, res_b2.stderr)
        hb2 = res_b2.stdout.split()[0]
        self.assertNotEqual(hb2, hb1)

        # Stamp & check happy path
        res_s = run_cli("stamp", "--root", self.root, "--bump", "minor")
        self.assertEqual(res_s.returncode, 0, res_s.stderr)
        res_c = run_cli("check", "--root", self.root)
        self.assertEqual(res_c.returncode, 0, res_c.stdout + res_c.stderr)
        self.assertIn("UP TO DATE", res_c.stdout)

        # Verify no leftover temp files in root
        leftovers = [n for n in os.listdir(self.root) if n.startswith(".tmp-")]
        self.assertEqual(leftovers, [])

        # Verify manifest saved
        manifest_path = os.path.join(self.root, ".project-docs", "stamp-manifest.json")
        self.assertTrue(os.path.exists(manifest_path))
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertEqual(manifest["hash"], hb2)
        self.assertEqual(manifest["watch"], ["src"])
        self.assertEqual(manifest["exclude"], [])
        self.assertIn("src/app.py", manifest["files"])
        self.assertIn("src/blob.bin", manifest["files"])

    # 2. Config-change invalidation (watch / exclude)
    def test_config_change_invalidates_hash(self):
        write_file(self.root, "src/app.py", "x = 1\n")
        write_file(self.root, "empty_dir/.keep", "")
        make_repo(self.root, config={"watch": ["src"]})
        self.assertEqual(run_cli("stamp", "--root", self.root).returncode, 0)
        self.assertEqual(run_cli("check", "--root", self.root).returncode, 0)

        # Add exclude pattern that matches nothing: hash must still change because config changed
        write_file(self.root, ".project-docs.json", json.dumps({"watch": ["src"], "exclude": ["*.never"]}))
        res = run_cli("check", "--root", self.root)
        self.assertEqual(res.returncode, 1)
        self.assertIn("STALE", res.stdout)
        self.assertIn("config exclude changed", res.stdout)

        # Re-stamp, then add a watch entry (even without changing src files)
        self.assertEqual(run_cli("stamp", "--root", self.root).returncode, 0)
        os.makedirs(os.path.join(self.root, "lib"), exist_ok=True)
        write_file(self.root, ".project-docs.json", json.dumps({"watch": ["src", "lib"], "exclude": ["*.never"]}))
        res2 = run_cli("check", "--root", self.root)
        self.assertEqual(res2.returncode, 1)
        self.assertIn("STALE", res2.stdout)
        self.assertIn("config watch changed", res2.stdout)

        # Changing "src" to "src/" must NOT invalidate the hash
        self.assertEqual(run_cli("stamp", "--root", self.root).returncode, 0)
        write_file(self.root, ".project-docs.json", json.dumps({"watch": ["src/", "./lib/"], "exclude": ["*.never"]}))
        res3 = run_cli("check", "--root", self.root)
        self.assertEqual(res3.returncode, 0, res3.stdout + res3.stderr)

    # 3. Per-file stamp manifest diff output: added, modified, removed
    def test_stamp_manifest_reports_added_modified_removed(self):
        make_repo(self.root, config={"watch": ["src"]})
        self.assertEqual(run_cli("stamp", "--root", self.root).returncode, 0)

        write_file(self.root, "src/new_mod.py", "y = 2\n")
        write_file(self.root, "src/app.py", "print('changed')\n")
        os.remove(os.path.join(self.root, "src/util.py"))

        res = run_cli("check", "--root", self.root)
        self.assertEqual(res.returncode, 1)
        self.assertIn("added (1):", res.stdout)
        self.assertIn("+ src/new_mod.py", res.stdout)
        self.assertIn("modified (1):", res.stdout)
        self.assertIn("~ src/app.py", res.stdout)
        self.assertIn("removed (1):", res.stdout)
        self.assertIn("- src/util.py", res.stdout)

    # 4. DEFAULT_DOCS without README.md exits 0; missing explicitly configured doc fails check & warns stamp
    def test_default_docs_without_readme_and_missing_explicit_doc(self):
        self.assertEqual(pd.DEFAULT_DOCS, ["PROJECT_STRUCTURE.md"])
        make_repo(self.root, config={"watch": ["src"]})
        self.assertFalse(os.path.exists(os.path.join(self.root, "README.md")))
        self.assertEqual(run_cli("stamp", "--root", self.root).returncode, 0)
        res_ok = run_cli("check", "--root", self.root)
        self.assertEqual(res_ok.returncode, 0, res_ok.stdout)

        # Explicitly configure missing README.md
        write_file(
            self.root,
            ".project-docs.json",
            json.dumps({"watch": ["src"], "docs": ["PROJECT_STRUCTURE.md", "README.md"]}),
        )
        res_stamp = run_cli("stamp", "--root", self.root)
        self.assertEqual(res_stamp.returncode, 0)
        self.assertIn("WARNING:", res_stamp.stderr)
        self.assertIn("README.md", res_stamp.stderr)

        res_check = run_cli("check", "--root", self.root)
        self.assertEqual(res_check.returncode, 1)
        self.assertIn("README.md: MISSING", res_check.stdout)

    # 5. SKIP_DIRS applied consistently in git and non-git directories
    def test_skip_dirs_parity_git_and_non_git(self):
        make_repo(self.root, config={"watch": ["src"]})
        write_file(self.root, "src/node_modules/pkg/index.js", "module.exports = 1;\n")
        write_file(self.root, "src/build/out.txt", "artifact\n")

        non_git_files = pd.watched_files(self.root, ["src"], ["PROJECT_STRUCTURE.md"], [])
        self.assertEqual(non_git_files, ["src/app.py", "src/util.py"])

        # Init git repo and force-add files inside SKIP_DIRS
        subprocess.run(["git", "init"], cwd=self.root, check=True, capture_output=True)
        subprocess.run(["git", "add", "-f", "src"], cwd=self.root, check=True, capture_output=True)

        git_files = pd.watched_files(self.root, ["src"], ["PROJECT_STRUCTURE.md"], [])
        self.assertEqual(git_files, non_git_files)

    # 6. scan detects .agents/skills and lists real root source files (no placeholder)
    def test_scan_detects_agents_skills_and_real_root_source_files(self):
        write_file(self.root, "src/main.py", "pass\n")
        write_file(self.root, "cli.py", "pass\n")
        os.makedirs(os.path.join(self.root, ".agents", "skills", "demo"), exist_ok=True)

        res = run_cli("scan", "--root", self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout)
        self.assertIn(".agents/skills", data["existing_skills_dirs"])
        self.assertNotIn("<root-level source files>", data["suggested_watch"])
        self.assertIn("cli.py", data["suggested_watch"])
        self.assertIn("src", data["suggested_watch"])

    # 7. delta resume exits 0 with no session
    def test_delta_resume_no_session_exits_zero(self):
        res = run_cli("delta", "resume", "--root", self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.strip(), "No active delta session.")

    # 8. pending_entries ignores note/checkpoint/question/decision after stamp
    def test_pending_entries_ignores_non_doc_kinds(self):
        make_repo(self.root, config={"watch": ["src"]})
        self.assertEqual(
            run_cli("delta", "init", "--root", self.root, "--mode", "swarm", "--coordinator", "coord").returncode,
            0,
        )
        self.assertEqual(
            run_cli(
                "delta", "add", "--root", self.root, "--agent", "a1", "--kind", "result",
                "--paths", "src", "--body", "Initial work.",
            ).returncode,
            0,
        )
        self.assertEqual(
            run_cli("stamp", "--root", self.root, "--as", "coord").returncode,
            0,
        )
        self.assertEqual(pd.pending_entries(self.root, pd.load_session(self.root)), {})

        # Add note, checkpoint, question, decision (with close)
        for kind, agent in (("note", "a1"), ("checkpoint", "a1"), ("question", "a1"), ("decision", "coord")):
            extra = ["--closes", "a1#4"] if kind == "decision" else []
            r = run_cli(
                "delta", "add", "--root", self.root, "--agent", agent, "--kind", kind,
                "--body", "Non-doc entry %s." % kind, *extra,
            )
            self.assertEqual(r.returncode, 0, r.stderr)

        self.assertEqual(pd.pending_entries(self.root, pd.load_session(self.root)), {})
        chk = run_cli("check", "--root", self.root)
        self.assertEqual(chk.returncode, 0, chk.stdout + chk.stderr)
        close = run_cli("delta", "close", "--root", self.root, "--as", "coord")
        self.assertEqual(close.returncode, 0, close.stdout + close.stderr)

    # 9. Coordinator decision --closes A#1 clears in_progress plan and allows delta close
    def test_coordinator_decision_closes_in_progress_plan(self):
        make_repo(self.root, config={"watch": ["src"]})
        self.assertEqual(
            run_cli("delta", "init", "--root", self.root, "--mode", "swarm", "--coordinator", "coord").returncode,
            0,
        )
        self.assertEqual(
            run_cli(
                "delta", "add", "--root", self.root, "--agent", "A", "--kind", "plan",
                "--paths", "src/app.py", "--body", "Start refactor.",
            ).returncode,
            0,
        )
        # Stamp docs so only the unfinished plan blocks close
        self.assertEqual(run_cli("stamp", "--root", self.root, "--as", "coord").returncode, 0)
        blocked = run_cli("delta", "close", "--root", self.root, "--as", "coord")
        self.assertEqual(blocked.returncode, 1)
        self.assertIn("validation error", blocked.stdout)

        # Coordinator closes A#1 (handed off / departed agent)
        r_dec = run_cli(
            "delta", "add", "--root", self.root, "--agent", "coord", "--kind", "decision",
            "--closes", "A#1", "--body", "Agent A departed; work handed off and complete.",
        )
        self.assertEqual(r_dec.returncode, 0, r_dec.stderr)
        r_val = run_cli("delta", "validate", "--root", self.root)
        self.assertEqual(r_val.returncode, 0, r_val.stdout + r_val.stderr)
        r_close = run_cli("delta", "close", "--root", self.root, "--as", "coord")
        self.assertEqual(r_close.returncode, 0, r_close.stdout + r_close.stderr)

    # 10. aggregate --new --json, cap = 0, clean_path trailing slash, malformed ## [ headers
    def test_aggregate_new_json_filters_entries(self):
        self.assertEqual(
            run_cli("delta", "init", "--root", self.root, "--mode", "swarm", "--coordinator", "coord").returncode,
            0,
        )
        self.assertEqual(
            run_cli("delta", "add", "--root", self.root, "--agent", "a1", "--kind", "note", "--body", "first").returncode,
            0,
        )
        # Sync agent b1 (sees a1#1)
        r1 = run_cli("delta", "aggregate", "--root", self.root, "--agent", "b1", "--json")
        self.assertEqual(r1.returncode, 0, r1.stderr)
        self.assertEqual(len(json.loads(r1.stdout)["entries"]), 1)

        # Add a1#2 and b1#1 (own entry should be excluded by --new)
        self.assertEqual(
            run_cli("delta", "add", "--root", self.root, "--agent", "a1", "--kind", "note", "--body", "second").returncode,
            0,
        )
        self.assertEqual(
            run_cli("delta", "add", "--root", self.root, "--agent", "b1", "--kind", "note", "--body", "own").returncode,
            0,
        )
        r2 = run_cli("delta", "aggregate", "--root", self.root, "--agent", "b1", "--new", "--json")
        self.assertEqual(r2.returncode, 0, r2.stderr)
        ids = [e["id"] for e in json.loads(r2.stdout)["entries"]]
        self.assertEqual(ids, ["a1#2"])

    def test_cap_zero_disables_revision_cap(self):
        r_init = run_cli(
            "delta", "init", "--root", self.root, "--mode", "swarm", "--coordinator", "coord", "--cap", "0",
        )
        self.assertEqual(r_init.returncode, 0, r_init.stderr)
        self.assertEqual(pd.load_session(self.root)["cap"], 0)

        self.assertEqual(
            run_cli(
                "delta", "add", "--root", self.root, "--agent", "a1", "--kind", "plan",
                "--contract", "api", "--body", "Initial contract.",
            ).returncode,
            0,
        )
        for i in range(1, 5):
            r = run_cli(
                "delta", "add", "--root", self.root, "--agent", "a1", "--kind", "correction",
                "--contract", "api", "--body", "Revision %d." % (i + 1),
            )
            self.assertEqual(r.returncode, 0, r.stderr)
        r_val = run_cli("delta", "validate", "--root", self.root)
        self.assertEqual(r_val.returncode, 0, r_val.stdout + r_val.stderr)

    def test_clean_path_strips_trailing_slash(self):
        self.assertEqual(pd.clean_path("src/"), "src")
        self.assertEqual(pd.clean_path("./src///"), "src")
        self.assertEqual(pd.clean_path("src\\api\\"), "src/api")
        self.assertEqual(pd.clean_path("./"), ".")

        self.assertEqual(
            run_cli("delta", "init", "--root", self.root, "--mode", "swarm", "--coordinator", "coord").returncode,
            0,
        )
        self.assertEqual(
            run_cli("delta", "assign", "a1", "--paths", "src/", "--as", "coord", "--root", self.root).returncode,
            0,
        )
        r_dup = run_cli("delta", "assign", "a2", "--paths", "src", "--as", "coord", "--root", self.root)
        self.assertNotEqual(r_dup.returncode, 0)
        self.assertIn("already owned by a1", r_dup.stderr)

    def test_malformed_entry_header_flagged_alongside_valid_entry(self):
        self.assertEqual(run_cli("delta", "init", "--root", self.root).returncode, 0)
        self.assertEqual(
            run_cli("delta", "add", "--root", self.root, "--agent", "a1", "--kind", "note", "--body", "Valid.").returncode,
            0,
        )
        delta_file = os.path.join(self.root, ".project-docs", "swarm", "deltas", "a1.md")
        with open(delta_file, "a", encoding="utf-8") as f:
            f.write("## [a1#2] bad-header-no-timestamp\n\nOops.\n\n")

        entries, probs, _ = pd.load_all(self.root)
        self.assertEqual(len(entries), 1)
        self.assertTrue(any("malformed entry header" in p["msg"] for p in probs), probs)

    # Extra: partial metadata block & shared deltas_dir
    def test_stamp_fails_on_partial_metadata_block(self):
        make_repo(
            self.root,
            config={"watch": ["src"]},
            doc_text="# Demo\n\n> **Doc Version:** 1.0.0\n> **Last Updated:** 2026-01-01 00:00 (+00:00)\n\nBody.\n",
        )
        res = run_cli("stamp", "--root", self.root)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("partial metadata block", res.stderr)

    def test_shared_deltas_dir_via_config_env_and_cli(self):
        with tempfile.TemporaryDirectory() as shared:
            wt1 = os.path.join(self.root, "wt1")
            wt2 = os.path.join(self.root, "wt2")
            make_repo(wt1, config={"watch": ["src"], "deltas_dir": shared})
            make_repo(wt2, config={"watch": ["src"]})

            self.assertEqual(
                run_cli("delta", "init", "--root", wt1, "--mode", "swarm", "--coordinator", "coord").returncode,
                0,
            )
            self.assertEqual(
                run_cli("delta", "add", "--root", wt1, "--agent", "a1", "--kind", "note", "--body", "From wt1.").returncode,
                0,
            )
            # wt2 sees wt1's session via env var
            r_env = run_cli(
                "delta", "resume", "--root", wt2, env={"PROJECT_DOCS_DELTAS_DIR": shared}
            )
            self.assertEqual(r_env.returncode, 0, r_env.stderr)
            self.assertIn("From wt1.", r_env.stdout)

            # wt2 sees wt1's session via CLI flag
            r_cli = run_cli("delta", "resume", "--root", wt2, "--deltas-dir", shared)
            self.assertEqual(r_cli.returncode, 0, r_cli.stderr)
            self.assertIn("From wt1.", r_cli.stdout)

    def test_delta_add_body_file_dash_reads_stdin(self):
        self.assertEqual(run_cli("delta", "init", "--root", self.root).returncode, 0)
        r = run_cli(
            "delta", "add", "--root", self.root, "--agent", "a1", "--kind", "note",
            "--body-file", "-", input_text="Line one.\nLine two.\n",
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        entries, probs, _ = pd.load_all(self.root)
        self.assertEqual(probs, [])
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["body"], "Line one.\nLine two.")


if __name__ == "__main__":
    unittest.main()
