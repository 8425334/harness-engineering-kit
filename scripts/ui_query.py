"""Read-only repository and OpenSpec queries for a local HEK client."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path

import layout
from check_phase import PHASES, check
from onboard import child_git_roots, installed_version_path, is_git_root, load_receipt
from openspec_common import openspec_environment, openspec_executable
from versioning import read_version
from workspace_guard import git_toplevel


GOVERNANCE_DOCUMENTS = {
    "governance.json": "Register this repository-local change with HEK.",
    "requirement-reflection.json": "Record and validate the current requirement reflection.",
    "context-impact.json": "Record the affected paths and context updates.",
    "context-pack.md": "Document the repository context for this change.",
    "impact-analysis.md": "Document the impact on existing behavior and callers.",
    "design.md": "Complete and validate the change design.",
    "approval.json": "Obtain explicit approval of the current design and record it with approve_design.py.",
    "execution-evidence.json": "Record actual task runs and integration checks.",
    "review-evidence.json": "Run verification and record the reviewed files, commands and Fitness report.",
    "sync-evidence.json": "Snapshot and sync canonical specs through OpenSpec, then record the results.",
    "archive-evidence.json": "Record the archive details after the prerequisite checks pass.",
}


def repository_file(root: Path, relative: str) -> Path | None:
    path = root / relative
    try:
        return path if path.resolve(strict=True) == path and path.is_file() else None
    except (OSError, RuntimeError):
        return None


def receipts(root: Path) -> dict:
    items = []
    for key in ("onboarding_receipt", "repair_receipt", "uninstall_receipt"):
        relative = layout.relative(key)
        item = {"path": relative, "status": "missing", "data": None}
        try:
            path = repository_file(root, relative)
            if path is not None:
                value = json.loads(path.read_text(encoding="utf-8")) if path.stat().st_size <= 8 * 1024 * 1024 else None
                if not isinstance(value, dict):
                    raise ValueError("Receipt must be a JSON object within the size limit.")
                item.update(status="available", data={key: value[key] for key in (
                    "mode", "status", "results", "check", "verification", "confirmed_at", "generated_at", "errors",
                ) if key in value})
        except (OSError, ValueError):
            item["status"] = "unreadable"
        items.append(item)
    return {"receipts": items}


def repository_list(root: Path, additional_roots: list[Path]) -> dict:
    if not root.is_dir():
        raise ValueError(f"Repository directory does not exist: {root}")
    enclosing = root if is_git_root(root) else git_toplevel(root)
    roots = [enclosing] if enclosing is not None else child_git_roots(root)
    roots = list(dict.fromkeys(repo.resolve() for repo in [*roots, *additional_roots] if is_git_root(repo)))
    projects = []
    for repo in roots:
        receipt = load_receipt(repo) or {}
        version = read_version(installed_version_path(repo))
        projects.append({
            "path": str(repo),
            "project_version": version,
            "installed": version is not None or bool(receipt),
            "onboarding_check": receipt.get("check", {"status": "unknown", "failures": []}),
            "identity_exists": (repo / layout.identity_rel()).is_file(),
        })
    return {"directory": str(root), "projects": projects}


def openspec(root: Path, *arguments: str) -> dict:
    result = subprocess.run(
        [openspec_executable(), *arguments, "--json"], cwd=root, env=openspec_environment(),
        capture_output=True, encoding="utf-8", errors="replace", timeout=30, check=False,
    )
    if result.returncode:
        raise ValueError(result.stderr.strip() or result.stdout.strip() or "OpenSpec query failed")
    data = json.loads(result.stdout)
    if not isinstance(data, dict):
        raise ValueError("OpenSpec returned an unexpected JSON response")
    return data


def change_status(root: Path, change_id: str, phase: str) -> dict:
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,62}", change_id):
        raise ValueError("A valid --change is required")
    change_dir = root / "openspec/changes" / change_id
    if not change_dir.is_dir() or change_dir.resolve() != change_dir:
        raise ValueError("The OpenSpec change must be in the selected repository")
    status = openspec(root, "status", "--change", change_id)
    if Path(str(status.get("changeRoot", ""))).resolve() != change_dir:
        raise ValueError("OpenSpec resolved the change outside the selected repository")
    inventory = openspec(root, "list")
    status["taskProgress"] = next((entry for entry in inventory.get("changes", []) if entry.get("name") == change_id), None)
    findings = check(change_dir, phase)
    directory = change_dir.relative_to(root).as_posix()
    files = list(GOVERNANCE_DOCUMENTS)
    evidence_dir = change_dir / "evidence"
    if evidence_dir.is_dir() and evidence_dir.resolve() == evidence_dir:
        files.extend(f"evidence/{item.name}" for item in sorted(evidence_dir.iterdir()) if item.is_file())
    evidence = [{"path": f"{directory}/{name}", "present": repository_file(root, f"{directory}/{name}") is not None}
                for name in files]
    remedies = []
    for finding in findings:
        artifact = next((name for name in GOVERNANCE_DOCUMENTS if name in finding), None)
        remedies.append({
            "finding": finding,
            "path": f"{directory}/{artifact}" if artifact else None,
            "action": GOVERNANCE_DOCUMENTS[artifact] if artifact else "Address the reported finding and rerun the selected HEK gate.",
        })
    return {"openspec": status, "gate": {"phase": phase, "status": "blocked" if findings else "pass", "errors": findings},
            "evidence": evidence, "remedies": remedies}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("projects", "changes", "change", "receipts"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--additional-root", type=Path, action="append", default=[])
    parser.add_argument("--change", default="")
    parser.add_argument("--phase", choices=PHASES, default="ARCHIVE")
    args = parser.parse_args()
    root = args.root.resolve()
    try:
        if args.operation == "projects":
            payload = repository_list(root, args.additional_root)
        elif args.operation == "receipts" and is_git_root(root):
            payload = receipts(root)
        elif not is_git_root(root) or not (root / "openspec").is_dir() or (root / "openspec").resolve().parent != root:
            raise ValueError("Select a Git repository with a repository-local openspec directory")
        elif args.operation == "changes":
            payload = openspec(root, "list")
            if Path(str(payload.get("root", {}).get("path", ""))).resolve() != root:
                raise ValueError("OpenSpec resolved a different repository")
        else:
            payload = change_status(root, args.change, args.phase)
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        print(json.dumps({"errors": [str(exc)], "error_code": "query.failed"}, ensure_ascii=False))
        return 2
    print(json.dumps(payload, ensure_ascii=False))
    return 2 if payload.get("gate", {}).get("status") == "blocked" else 0


if __name__ == "__main__":
    raise SystemExit(main())
