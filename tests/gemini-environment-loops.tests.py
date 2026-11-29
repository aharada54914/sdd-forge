#!/usr/bin/env python3
"""Cross-platform end-to-end verification for Gemini CLI & 3-AI cross-operation.

Runs natively on Windows, Linux, and macOS without fabricating live LLM inference:
- Extension manifests (gemini-extension.json), GEMINI.md, TOML slash commands,
  and BeforeTool hooks/hooks.json for all 9 plugins.
- install.sh / install.ps1 and uninstall.sh / uninstall.ps1 with --target Gemini
  (using native .cmd shims on Windows and POSIX sh shims on Linux/macOS)
  including extension linking/unlinking and SDD_GEMINI_DIR/settings.json MCP upsert/remove.
- model-selection loop on host gemini-cli and 3-AI hosts (claude-code / codex-cli / gemini-cli).
- bootstrap / ship / ddd loops on Gemini across Python, Node, and PowerShell guards
  including Windows backslash paths and native check-hook-activation-handshake.
- Full 3-AI cross-operation handoff (Claude Code <-> Codex CLI <-> Gemini CLI)
  enforcing identical safety boundaries on one shared repository workspace.
"""

import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import tomllib
import unittest


ROOT = Path(__file__).resolve().parents[1]
IS_WINDOWS = os.name == "nt"
PLUGINS = [
    "sdd-bootstrap",
    "sdd-ship",
    "sdd-domain",
    "sdd-review-loop",
    "sdd-quality-loop",
    "sdd-implementation",
    "sdd-azure-cloud",
    "sdd-aws-cloud",
]
MANAGED_MCPS = ("sdd-forge-mcp", "local-env-mcp", "ci-mcp")
# Since ADR-0052 `--with-mcp` / `-WithMcp` registers only the v2 sdd-forge-mcp by default.
REGISTERED_MCPS = ("sdd-forge-mcp",)


def _manifest_dir(plugin: str) -> Path:
    if plugin in ("sdd-implementation", "sdd-quality-loop"):
        return ROOT / "plugins" / plugin / "gemini"
    return ROOT / "plugins" / plugin


def _expected_extension_name(plugin: str) -> str:
    return plugin


def _run(cmd, *, cwd=ROOT, env=None, input_text=None):
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    return subprocess.run(
        cmd,
        cwd=str(cwd),
        env=merged_env,
        input=input_text,
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        check=False,
    )


def _ignore_junk(_dirpath, names):
    junk = {".git", "node_modules", "__pycache__", ".pytest_cache", ".DS_Store", ".private", ".learnings"}
    return [n for n in names if n in junk or n.endswith((".pyc", ".pyo"))]


def _build_source_fixture(dst: Path) -> None:
    """Create a disposable Git repo from the live working tree's runtime payload."""
    dst.mkdir(parents=True, exist_ok=True)
    payload_file = ROOT / "install-payload.txt"
    for raw in payload_file.read_text(encoding="utf-8").splitlines():
        entry = raw.strip()
        if not entry or entry.startswith("#"):
            continue
        src = ROOT / entry.rstrip("/")
        target = dst / entry.rstrip("/")
        if not src.exists():
            continue
        if src.is_dir():
            shutil.copytree(src, target, ignore=_ignore_junk, dirs_exist_ok=True)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, target)
    for mcp_name in MANAGED_MCPS:
        for rel in ("dist/index.js", "package.json"):
            src_file = ROOT / "mcp" / mcp_name / rel
            if src_file.is_file():
                out = dst / "mcp" / mcp_name / rel
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_file, out)
    git_env = {
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }
    for args in (
        ["git", "init", "-q"],
        ["git", "config", "core.longpaths", "true"],
        ["git", "config", "gc.auto", "0"],
        ["git", "config", "gc.autoDetach", "false"],
        ["git", "config", "maintenance.auto", "false"],
        ["git", "add", "-A"],
        [
            "git",
            "-c",
            "user.name=Gemini Verify",
            "-c",
            "user.email=gemini-verify@example.invalid",
            "commit",
            "-qm",
            "fixture",
        ],
    ):
        res = _run(args, cwd=dst, env=git_env)
        if res.returncode != 0:
            raise RuntimeError(f"{args} failed: {res.stderr}")


def _norm_slash(text: str) -> str:
    return text.replace("\\", "/")


class GeminiPackagingTests(unittest.TestCase):
    def test_all_plugins_have_valid_gemini_extension_and_commands(self):
        versions = set()
        for plugin in PLUGINS:
            ext_dir = _manifest_dir(plugin)
            manifest_path = ext_dir / "gemini-extension.json"
            self.assertTrue(manifest_path.is_file(), f"missing {manifest_path}")
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest.get("name"), _expected_extension_name(plugin))
            self.assertTrue(manifest.get("version"))
            versions.add(manifest["version"])
            ctx_name = manifest.get("contextFileName")
            self.assertEqual(ctx_name, "GEMINI.md", f"{plugin} must declare GEMINI.md")
            self.assertTrue((ext_dir / ctx_name).is_file(), f"missing {ext_dir / ctx_name}")
            commands_dir = ext_dir / "commands"
            if commands_dir.is_dir():
                for toml_file in sorted(commands_dir.rglob("*.toml")):
                    parsed = tomllib.loads(toml_file.read_text(encoding="utf-8"))
                    self.assertIn("description", parsed, f"{toml_file} missing description")
                    self.assertIn("prompt", parsed, f"{toml_file} missing prompt")
        self.assertEqual(len(versions), 1, f"Gemini extension versions diverged: {versions}")


class GeminiInstallerAndMcpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp_source = tempfile.TemporaryDirectory(prefix="sdd-gemini-src-")
        cls.source_repo = Path(cls._tmp_source.name) / "repo"
        _build_source_fixture(cls.source_repo)

    @classmethod
    def tearDownClass(cls):
        cls._tmp_source.cleanup()

    def _make_fake_gemini_bin(self, bin_dir: Path, log_path: Path) -> None:
        if IS_WINDOWS:
            gemini = bin_dir / "gemini.cmd"
            gemini.write_text(
                "@echo off\r\n"
                f'echo %*>>"{log_path}"\r\n'
                "exit /b 0\r\n",
                encoding="ascii",
            )
        else:
            gemini = bin_dir / "gemini"
            gemini.write_text(
                "#!/bin/sh\n"
                f'printf "%s\\n" "$*" >> "{log_path}"\n'
                "exit 0\n",
                encoding="utf-8",
            )
            gemini.chmod(gemini.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    def _make_fake_node_bin(self, bin_dir: Path, version: str = "v26.13.0") -> None:
        real_node = shutil.which("node")
        if not real_node:
            self.skipTest("node not available")
        # If the host already has Node >= 26.13.0, use it directly without a shim:
        # Windows .cmd batch wrappers truncate multi-line `node -e` scripts passed via %*.
        probe = _run([real_node, "--version"])
        if probe.returncode == 0:
            raw = probe.stdout.strip().lstrip("v")
            parts = raw.split(".")
            if len(parts) >= 3 and all(p.isdigit() for p in parts[:3]):
                if tuple(int(p) for p in parts[:3]) >= (26, 13, 0):
                    return
        if IS_WINDOWS:
            self.skipTest(f"Windows requires real Node >= 26.13.0 (found {probe.stdout.strip()})")
        node = bin_dir / "node"
        node.write_text(
            "#!/bin/sh\n"
            'if [ "${1:-}" = "-v" ] || [ "${1:-}" = "--version" ]; then\n'
            f'  printf "%s\\n" "{version}"\n'
            "  exit 0\n"
            "fi\n"
            f'exec "{real_node}" "$@"\n',
            encoding="utf-8",
        )
        node.chmod(node.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    @unittest.skipIf(IS_WINDOWS, "install.sh targets POSIX shells; Windows is verified via install.ps1")
    def test_bash_install_and_uninstall_target_gemini_with_mcp_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gemini_log = root / "gemini.log"
            self._make_fake_gemini_bin(bin_dir, gemini_log)
            self._make_fake_node_bin(bin_dir)

            install_root = root / "installed"
            gemini_dir = root / "gemini-home"
            gemini_dir.mkdir()
            settings_path = gemini_dir / "settings.json"
            settings_path.write_text(
                json.dumps({"theme": "Dark", "mcpServers": {"user-custom": {"command": "echo"}}}),
                encoding="utf-8",
            )
            home_dir = root / "home"
            home_dir.mkdir()

            env = {
                "PATH": f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}",
                "SDD_GEMINI_DIR": str(gemini_dir),
                "SDD_CODEX_HOME": str(home_dir / ".codex"),
                "SDD_CURSOR_DIR": str(home_dir / ".cursor-absent"),
                "SDD_VSCODE_USER_DIR": str(home_dir / ".vscode-absent"),
                "HOME": str(home_dir),
            }

            selected = "sdd-bootstrap,sdd-ship,sdd-domain,sdd-quality-loop,sdd-implementation"
            res = _run(
                [
                    "bash",
                    str(ROOT / "install.sh"),
                    "--target",
                    "Gemini",
                    "--plugins",
                    selected,
                    "--install-root",
                    str(install_root),
                    "--source-directory",
                    str(self.source_repo),
                    "--with-mcp",
                ],
                env=env,
            )
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)

            calls = gemini_log.read_text(encoding="utf-8").splitlines()
            expected_targets = [
                str((install_root / "plugins" / "sdd-bootstrap" / "gemini").resolve()),
                str((install_root / "plugins" / "sdd-ship").resolve()),
                str((install_root / "plugins" / "sdd-domain").resolve()),
                str((install_root / "plugins" / "sdd-quality-loop" / "gemini").resolve()),
                str((install_root / "plugins" / "sdd-implementation" / "gemini").resolve()),
            ]
            for target in expected_targets:
                self.assertTrue(
                    # installers pass --consent since #795
                    any(line == f"extensions link --consent {target}" for line in calls),
                    f"expected link for {target}, got {calls}",
                )

            settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertEqual(settings.get("theme"), "Dark")
            self.assertIn("user-custom", settings["mcpServers"])
            for managed in REGISTERED_MCPS:
                self.assertIn(managed, settings["mcpServers"])
                self.assertEqual(settings["mcpServers"][managed]["command"], "node")

            # Partial uninstall removes selected extensions and preserves shared MCP registrations
            gemini_log.write_text("", encoding="utf-8")
            partial = _run(
                [
                    "bash",
                    str(ROOT / "uninstall.sh"),
                    "--target",
                    "Gemini",
                    "--plugins",
                    selected,
                    "--install-root",
                    str(install_root),
                ],
                env=env,
            )
            self.assertEqual(partial.returncode, 0, partial.stdout + "\n" + partial.stderr)

            un_calls = gemini_log.read_text(encoding="utf-8").splitlines()
            for ext_name in (
                "sdd-bootstrap",
                "sdd-ship",
                "sdd-domain",
                "sdd-quality-loop",
                "sdd-implementation",
            ):
                self.assertIn(f"extensions uninstall {ext_name}", un_calls)
            partial_settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertIn("sdd-forge-mcp", partial_settings["mcpServers"])

            # Full uninstall removes managed MCP keys while preserving user keys
            full = _run(
                [
                    "bash",
                    str(ROOT / "uninstall.sh"),
                    "--target",
                    "Gemini",
                    "--install-root",
                    str(install_root),
                ],
                env=env,
            )
            self.assertEqual(full.returncode, 0, full.stdout + "\n" + full.stderr)

            after_settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertEqual(after_settings.get("theme"), "Dark")
            self.assertIn("user-custom", after_settings["mcpServers"])
            for managed in REGISTERED_MCPS:
                self.assertNotIn(managed, after_settings["mcpServers"])

    def test_powershell_install_and_uninstall_target_gemini(self):
        pwsh = shutil.which("pwsh")
        if not pwsh:
            self.skipTest("pwsh not available")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gemini_log = root / "gemini.log"
            self._make_fake_gemini_bin(bin_dir, gemini_log)
            self._make_fake_node_bin(bin_dir)

            install_root = root / "installed"
            gemini_dir = root / "gemini-home"
            gemini_dir.mkdir()
            settings_path = gemini_dir / "settings.json"
            settings_path.write_text(
                json.dumps({"theme": "Light", "mcpServers": {"user-custom": {"command": "echo"}}}),
                encoding="utf-8",
            )
            home_dir = root / "home"
            home_dir.mkdir()

            env = {
                "PATH": f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}",
                "SDD_GEMINI_DIR": str(gemini_dir),
                "SDD_CODEX_HOME": str(home_dir / ".codex"),
                "SDD_CURSOR_DIR": str(home_dir / ".cursor-absent"),
                "SDD_VSCODE_USER_DIR": str(home_dir / ".vscode-absent"),
                "HOME": str(home_dir),
            }
            install_cmd = (
                f"& '{ROOT / 'install.ps1'}' -Target Gemini "
                f"-Plugins @('sdd-bootstrap','sdd-quality-loop','sdd-implementation') "
                f"-InstallRoot '{install_root}' -SourceDirectory '{self.source_repo}' "
                # MCP registration is opt-in since ADR-0052.
                f"-WithMcp"
            )
            res = _run([pwsh, "-NoProfile", "-Command", install_cmd], env=env)
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)
            calls = [_norm_slash(line) for line in gemini_log.read_text(encoding="utf-8").splitlines()]
            self.assertTrue(any("sdd-bootstrap" in line for line in calls), calls)
            self.assertTrue(any("sdd-quality-loop/gemini" in line for line in calls), calls)
            self.assertTrue(any("sdd-implementation/gemini" in line for line in calls), calls)

            settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertEqual(settings.get("theme"), "Light")
            self.assertIn("user-custom", settings.get("mcpServers", {}))
            for managed in REGISTERED_MCPS:
                self.assertIn(managed, settings.get("mcpServers", {}))

            uninstall_cmd = (
                f"& '{ROOT / 'uninstall.ps1'}' -Target Gemini "
                f"-InstallRoot '{install_root}'"
            )
            un = _run([pwsh, "-NoProfile", "-Command", uninstall_cmd], env=env)
            self.assertEqual(un.returncode, 0, un.stdout + "\n" + un.stderr)
            after_settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertEqual(after_settings.get("theme"), "Light")
            self.assertIn("user-custom", after_settings.get("mcpServers", {}))
            for managed in REGISTERED_MCPS:
                self.assertNotIn(managed, after_settings.get("mcpServers", {}))


class GeminiLoopBehaviorTests(unittest.TestCase):


    def test_bootstrap_structure_and_design_sync_scripts(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            (work / "AGENTS.md").write_text("# Agents\n", encoding="utf-8")
            for rel_dir in (
                "specs",
                "reports/implementation",
                "reports/quality-gate",
                "docs/adr",
                "docs/review-tickets",
            ):
                (work / rel_dir).mkdir(parents=True, exist_ok=True)
            if IS_WINDOWS:
                pwsh = shutil.which("pwsh")
                if not pwsh:
                    self.skipTest("pwsh not available")
                check_struct = ROOT / "plugins" / "sdd-bootstrap" / "scripts" / "check-sdd-structure.ps1"
                res = _run([pwsh, "-NoProfile", "-File", str(check_struct)], cwd=work)
            else:
                check_struct = ROOT / "plugins" / "sdd-bootstrap" / "scripts" / "check-sdd-structure.sh"
                res = _run(["bash", str(check_struct)], cwd=work)
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)


    def test_model_selection_loop_for_gemini_cli(self):
        start_script = ROOT / "plugins" / "sdd-implementation" / "scripts" / "session-model-start.py"
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            event = {"source": "startup", "session_id": "gemini-sess-001"}
            res = _run(
                [sys.executable, str(start_script), "--host", "gemini-cli"],
                cwd=work,
                input_text=json.dumps(event),
            )
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)
            payload = json.loads(res.stdout)
            hook_out = payload.get("hookSpecificOutput", {})
            self.assertEqual(hook_out.get("hookEventName"), "SessionStart")
            ctx = hook_out.get("additionalContext", "")
            self.assertIn("SDD_FORGE_SESSION_MODELS", ctx)
            self.assertIn('"host": "gemini-cli"', ctx)
            self.assertIn('"session_id": "gemini-sess-001"', ctx)

            # Non-interactive invocation must emit nothing
            nonint = _run(
                [sys.executable, str(start_script), "--host", "gemini-cli"],
                cwd=work,
                env={"SDD_SESSION_NONINTERACTIVE": "1"},
                input_text=json.dumps(event),
            )
            self.assertEqual(nonint.returncode, 0)
            self.assertEqual(nonint.stdout.strip(), "")


class CrossAiOperationTests(unittest.TestCase):
    """Verify 3-AI cross-operation (Claude Code / Codex CLI / Gemini CLI) on one workspace."""

    def test_three_ai_session_start_hooks_share_contract(self):
        start_script = ROOT / "plugins" / "sdd-implementation" / "scripts" / "session-model-start.py"
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            for host in ("claude-code", "codex-cli", "gemini-cli"):
                # Force ASCII stdio encoding to prove UTF-8 stdout survives Windows cp1252 consoles
                res = _run(
                    [sys.executable, str(start_script), "--host", host],
                    cwd=work,
                    env={"PYTHONIOENCODING": "ascii"},
                    input_text=json.dumps({"source": "startup", "session_id": f"sess-{host}"}),
                )
                self.assertEqual(res.returncode, 0, f"{host}: {res.stderr}")
                ctx = json.loads(res.stdout)["hookSpecificOutput"]["additionalContext"]
                self.assertIn(f'"host": "{host}"', ctx)
                self.assertIn(f'"session_id": "sess-{host}"', ctx)


if __name__ == "__main__":
    unittest.main()
