#!/usr/bin/env python3
"""Shared contract for OpenSpec-owned changes with Harness governance."""

from __future__ import annotations

import os
import shutil
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any


LIFECYCLE_OWNER = "openspec"
GOVERNANCE_PROVIDER = "harness-engineering"
REQUIRED_WORKFLOWS = ["explore", "propose", "apply", "verify", "sync", "archive"]


def change_project_root(change_dir: Path, declared: object) -> Path | None:
    """Locate the owning checkout from the native change layout."""
    if not isinstance(declared, str) or not declared:
        return None
    resolved = change_dir.resolve()
    changes = resolved.parent.parent if resolved.parent.name == "archive" else resolved.parent
    absolute = PureWindowsPath(declared).is_absolute() or PurePosixPath(declared).is_absolute()
    if changes.name == "changes" and changes.parent.name == "openspec" and (declared == "." or absolute):
        return changes.parent.parent
    if absolute:
        root = Path(declared)
        if root.is_absolute() and root.is_dir() and resolved.is_relative_to(root.resolve()):
            return root.resolve()
    return None


def relocated_project_path(root: Path, declared_root: str, value: str) -> Path:
    """Rebase old absolute references that were inside the previous checkout."""
    for path_type in (PureWindowsPath, PurePosixPath):
        reference = path_type(value)
        if reference.is_absolute():
            previous_root = path_type(declared_root)
            if previous_root.is_absolute() and reference.is_relative_to(previous_root):
                return root.joinpath(*reference.relative_to(previous_root).parts)
            # A foreign absolute path must never be interpreted as repo-relative.
            if not Path(value).is_absolute():
                raise ValueError(f"absolute path belongs to another checkout: {value}")
            return Path(value)
    return root / value

#: Workspace federation adds one optional ``workspace`` section to
#: ``governance.json``. It references unit-local changes and specs; it never
#: carries spec content, which would create a second authority.
WORKSPACE_ROLES = ("provider", "consumer", "independent")
WORKSPACE_KEYS = (
    "workspace_id",
    "unit_id",
    "role",
    "change_id",
    "derived_from",
    "related_changes",
    "contracts",
)
WORKSPACE_REQUIRED_KEYS = ("workspace_id", "unit_id", "role")
RELATED_CHANGE_KEYS = ("unit", "change_id", "specs")
RELATED_CHANGE_REQUIRED_KEYS = ("unit", "change_id", "specs")
SPEC_REFERENCE_KEYS = ("unit", "path")
CONTRACT_KEYS = ("contract", "provider", "from_version", "to_version", "breaking", "deprecated_until", "verification")
CONTRACT_REQUIRED_KEYS = ("contract", "provider", "from_version", "to_version", "breaking")


def workspace_contract() -> dict[str, object]:
    """Return the canonical field contract of ``governance.json.workspace``.

    ``orchestration_contract`` is deliberately untouched: it is compared with a
    strict equality check, so adding keys there would invalidate every existing
    change. This contract is additive and only consulted when the optional
    ``workspace`` key is present.
    """
    return {
        "keys": list(WORKSPACE_KEYS),
        "required_keys": list(WORKSPACE_REQUIRED_KEYS),
        "roles": list(WORKSPACE_ROLES),
        "related_change_keys": list(RELATED_CHANGE_KEYS),
        "related_change_required_keys": list(RELATED_CHANGE_REQUIRED_KEYS),
        "spec_reference_keys": list(SPEC_REFERENCE_KEYS),
        "contract_keys": list(CONTRACT_KEYS),
        "contract_required_keys": list(CONTRACT_REQUIRED_KEYS),
    }


def openspec_executable() -> str:
    """Resolve the OpenSpec CLI for subprocess use.

    Windows resolves a command without an extension by appending only ``.exe``,
    so the bare name ``openspec`` never reaches the ``.cmd`` shim that npm
    installs. Python 3.12+ can also return the extensionless POSIX shim that
    npm writes next to ``.cmd``; CreateProcess cannot execute it and fails
    with WinError 193. Probe the launchable PATHEXT entries explicitly before
    falling back to the bare lookup.
    """
    if os.name == "nt":
        pathext = os.environ.get("PATHEXT", ".COM;.EXE;.BAT;.CMD")
        seen: set[str] = set()
        for extension in pathext.split(os.pathsep):
            extension = extension.strip().lower()
            if not extension or extension in seen:
                continue
            seen.add(extension)
            found = shutil.which(f"openspec{extension}")
            if found:
                return found
    return shutil.which("openspec") or "openspec"


def openspec_environment(home: str | None = None) -> dict[str, str]:
    """Environment for an OpenSpec CLI invocation, optionally fully isolated.

    The CLI keeps its global config under ``HOME``/``USERPROFILE`` on POSIX and
    under ``APPDATA``/``LOCALAPPDATA`` on Windows, and honours a pre-set
    ``XDG_CONFIG_HOME`` wherever it runs. Redirecting only the home variables
    still let ``config set`` rewrite the developer's own config on Windows, so
    every global location has to move together.
    """
    environment = dict(os.environ)
    environment["OPENSPEC_TELEMETRY"] = "0"
    if home is None:
        return environment
    environment["HOME"] = home
    environment["USERPROFILE"] = home
    environment["APPDATA"] = home
    environment["LOCALAPPDATA"] = home
    environment["XDG_CONFIG_HOME"] = os.path.join(home, ".config")
    return environment


def orchestration_contract(change_id: str) -> dict[str, Any]:
    """Return the exact OpenSpec lifecycle and Harness governance relationship."""
    return {
        "change_id": change_id,
        "lifecycle_owner": LIFECYCLE_OWNER,
        "governance_provider": GOVERNANCE_PROVIDER,
        "workflows": list(REQUIRED_WORKFLOWS),
        "governance": ["context", "requirement-reflection", "approval", "execution-evidence", "fitness", "production"],
    }


def validate_orchestration(record: dict[str, Any]) -> list[str]:
    change_id = record.get("change_id")
    if not isinstance(change_id, str) or not change_id:
        return ["governance.json orchestration cannot be validated without change_id"]
    actual = record.get("orchestration")
    expected = orchestration_contract(change_id)
    if actual != expected:
        return [
            "governance.json orchestration must declare OpenSpec as lifecycle owner "
            "and Harness Engineering as governance provider"
        ]
    return []
