#!/usr/bin/env python3
"""Attach canonical Harness governance to an OpenSpec-owned change."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

from check_agent_policy import validate as validate_agent_policy
from check_change_workspace import REQUIRED_SCHEMA, change_schema
from check_context_docs import validate_project as validate_context_docs
import layout
from check_profile import read_project_profile
from methodology_common import append_event, utc_now, write_json
from openspec_common import orchestration_contract


CANONICAL_POLICY_LOCATION = Path(layout.policy_rel()).parts


def project_root_from_policy(policy_path: Path) -> Path:
    """Derive the project root from the canonical policy location.

    The root is only knowable when the policy sits where the active layout says
    it belongs; anything else is a caller error instead of a guessed (and
    crash-prone) parent index.
    """
    if policy_path.parts[-len(CANONICAL_POLICY_LOCATION):] != CANONICAL_POLICY_LOCATION:
        raise ValueError(
            f"agent policy must be located at <project root>/{layout.policy_rel()}"
        )
    return policy_path.parents[len(CANONICAL_POLICY_LOCATION) - 1]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("change_id")
    parser.add_argument("--title", required=True)
    parser.add_argument("--mode", choices=("backend", "frontend", "fullstack"), required=True)
    parser.add_argument("--owner", required=True)
    parser.add_argument("--trigger", choices=("native-selection", "explicit-selection", "manual-fallback"), required=True)
    parser.add_argument("--fallback-reason")
    parser.add_argument("--delivery-scope", choices=("technical", "production"), default="technical")
    parser.add_argument("--production-record")
    parser.add_argument("--profile-path", type=Path, default=None)
    parser.add_argument("--policy-path", type=Path, default=None)
    parser.add_argument("--root", type=Path, default=Path("openspec/changes"))
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,62}", args.change_id):
        print("INVALID: change_id must be a 2-63 character lowercase slug")
        return 2
    if args.delivery_scope == "production" and not args.production_record:
        print("INVALID: production delivery requires --production-record")
        return 2
    if args.trigger == "manual-fallback" and not args.fallback_reason:
        print("INVALID: manual-fallback requires --fallback-reason")
        return 2
    # Defaults resolve through the active layout so the command works from any
    # directory, not only the project root.
    profile_path = (args.profile_path or layout.profile_path()).resolve()
    policy_path = (args.policy_path or layout.policy_path()).resolve()
    policy_errors = validate_agent_policy(policy_path)
    if policy_errors:
        print(f"INVALID POLICY: {'; '.join(policy_errors)}")
        return 2
    if profile_path.parent != policy_path.parent:
        print(
            "INVALID: profile and agent policy must share "
            f"{layout.relative('policy_dir')}"
        )
        return 2
    try:
        project_root = project_root_from_policy(policy_path)
    except ValueError as exc:
        print(f"INVALID: {exc}")
        return 2
    context_errors, _ = validate_context_docs(project_root)
    if context_errors:
        print(f"INVALID CONTEXT DOCS: {'; '.join(context_errors)}")
        return 2
    try:
        profile, risk = read_project_profile(profile_path)
    except (OSError, ValueError) as exc:
        print(f"INVALID PROFILE: {exc}")
        return 2
    change_root = args.root.resolve()
    try:
        change_root.relative_to(project_root)
    except ValueError:
        print(f"INVALID: --root must stay inside the project root: {project_root}")
        return 2
    layout.path("lessons", project_root).mkdir(parents=True, exist_ok=True)
    if args.production_record:
        # Resolve against the project root, matching how allowed_production_dir is
        # built; a CWD-relative join made a project-relative argument fail
        # whenever the command ran from anywhere else.
        production_record = (project_root / args.production_record).resolve()
        allowed_production_dir = layout.path("production_changes", project_root).resolve()
        try:
            production_record.relative_to(allowed_production_dir)
        except ValueError:
            print(f"INVALID: production record must be under {allowed_production_dir}")
            return 2
        if not production_record.is_file():
            print(f"INVALID: production record does not exist: {production_record}")
            return 2
    else:
        production_record = None
    change_dir = args.root.resolve() / args.change_id
    if not change_dir.is_dir():
        print(f"GOVERNANCE INIT BLOCKED: OpenSpec change does not exist: {change_dir}")
        print("- create it first with openspec-propose or openspec new change --schema harness-engineering")
        return 2
    schema = change_schema(change_dir)
    if schema != REQUIRED_SCHEMA:
        print(f"GOVERNANCE INIT BLOCKED: OpenSpec change must use schema {REQUIRED_SCHEMA} (got {schema!r})")
        print(f"- create it with: openspec new change {args.change_id} --schema {REQUIRED_SCHEMA}")
        return 2
    governance_path = change_dir / "governance.json"
    if governance_path.exists():
        print(f"GOVERNANCE INIT BLOCKED: metadata already exists: {governance_path}")
        return 2
    (change_dir / "evidence").mkdir(exist_ok=True)
    timestamp = utc_now()
    record = {
        "schema_version": 1,
        "change_id": args.change_id,
        "title": args.title,
        "profile": profile,
        "risk": risk,
        "skill": "engineering",
        "mode": args.mode,
        "trigger": args.trigger,
        "delivery_scope": args.delivery_scope,
        "production_record": production_record.relative_to(project_root).as_posix() if production_record else None,
        "project_root": "." if change_root == project_root / "openspec/changes" else str(project_root),
        "owner": args.owner,
        "orchestration": orchestration_contract(args.change_id),
        "created_at": timestamp,
        "updated_at": timestamp,
        "events": [],
    }
    write_json(governance_path, record)
    event = {
        "event": "skill.fallback" if args.trigger == "manual-fallback" else "skill.triggered",
        "change_id": args.change_id,
        "skill": "engineering",
        "mode": args.mode,
        "trigger": args.trigger,
        "phase": "EXPLORE",
        "actor": args.owner,
        "reason": args.fallback_reason,
        "at": timestamp,
    }
    append_event(change_dir, event)
    print(f"GOVERNANCE ATTACHED: {change_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
