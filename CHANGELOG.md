# Changelog

All notable changes to the AI-Assisted Development Methodology will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Added a local browser workbench through `hek ui serve`, including repository selection, maintenance previews, federation, and change governance.
- Added `hek ui`, a versioned JSON interface for local clients to inspect repositories and changes, preview and confirm project operations, and display prerequisites and governance findings. See [the HEK UI interface](docs/hek-ui.md).
- Added version consistency identification: `source_fingerprint` (SHA-256 over the shipped `VERSION`, `bin/`, `core/`, `migrations/`, `scripts/`, and `templates/` assets, excluding development-only sources and documentation) gives every Kit checkout a content identity, and every successful apply records it in `.hek/state/kit-identity.json`. A release number no longer has to be trusted on its own: the plan, `hek check`, and `hek doctor` report `identity_relation` (`match`, `drift`, or `unknown`) plus the exact `content_drift` files, a same-version content change raises the `version.same-content-drift` warning and fails `hek check` with the remedy to re-run `hek init --apply`, and repair reports `kit-identity-drift` / `kit-identity-missing` and re-records the identity. Stale resources the Kit no longer ships are reported, never deleted by an upgrade. See [Versioning and Upgrades](docs/versioning.md).
- Added `hek uninstall` (and `scripts/onboard.py --uninstall`) as the supported way to reverse onboarding: it plans read-only by default, removes only assets recorded in `.hek/state/onboarding.json` whose digests still match, preserves project-owned or post-install-edited files, prunes emptied directories, and writes `.hek/state/uninstall.json`. `--keep-project-facts` retains root adapters and project configuration, and a missing receipt falls back to deleting only files still byte-identical to the Kit source. Onboarding receipts now record per-file digests for the Engineering Skill and OpenSpec-generated Skills so uninstall can verify them precisely.
- Added conversation-time self-repair: `hek repair` (apply) and `hek doctor` (read-only), backed by `scripts/repair.py`. Diagnosis is read-only and covers the three failure classes an Agent hits mid-conversation — an `engineering` Skill that is missing or stale for the active Agent, an unusable Python runtime or installed control script, and an incomplete or drifted control plane. Repair restores only canonical Kit resources, recreates missing control-plane directories, re-syncs the Skill tree, and regenerates OpenSpec lifecycle Skills when the CLI is available; it is idempotent per operation, preserves existing project facts, never installs interpreters or packages, never rewrites an existing `.hek/fitness/**` baseline (a missing protected file is reported for human approval instead), never downgrades, and never writes outside the project root. Unfixable problems become `manual` findings with an exact remedy, the Agent scope is derived from `--agent`/the onboarding receipt/existing Skill trees, `--source-root` defaults to the onboarding-recorded Kit path, and every apply writes `.hek/state/repair.json`. The `engineering` Skill gained a required `Self-Repair` section plus `references/self-repair.md`, root adapters route to the flow, and `core/self-repair.md` documents the invariants.

### Changed
- **Breaking: every installed resource except `openspec/` now lives under a single `.hek/` directory.** `docs/methodology/**` and `docs/fitness/**` are gone, and so are the root `ai.json` / `AI.md`, which become `.hek/context/ai.json` and a mirrored `.hek/context/**/AI.md` tree. The split under `.hek/` is what makes upgrade behaviour answerable: `kit/` is Harness-owned and replaced wholesale, `fitness/` is shared and only replaces the controls Harness seeded, `project/` and `context/` are project-owned and never overwritten, and `state/` holds generated receipts and lessons. `openspec/` keeps its root location because OpenSpec resolves its own root from the working directory and its generated Skills hardcode root-relative paths. An installation that only ever wrote into `docs/` no longer touches that directory at all.
- Added migration for pre-0.6 installations, run by `hek init`. It relocates project-owned content (`agent-policy.yaml` and `profile.yaml` to `.hek/project/`, the context index and every indexed `AI.md` to `.hek/context/`, `docs/fitness/` wholesale to `.hek/fitness/` so project-added checks survive), rewrites the policy and index so their internal paths resolve again, and deletes the superseded `docs/methodology/` tree. It never overwrites an existing destination, keeps any file edited after the plan was produced, and prints the plan with `migration_required` and an exit code of 2 unless `--apply` is given. **Two follow-ups are manual:** `.github/workflows/**` references to `docs/fitness/**` must be repointed by hand, and projects still carrying the pre-0.5.1 context limits must update them (see below) — the migration reports both rather than guessing.
- Root instruction adapters were reduced to a router: authority order, Skill route, requirement reflection, and the Fitness prohibition, with everything else left to `.hek/`. The `check_root_context.py` contract moved with them and now matches required statements against whitespace-normalised content, so a template may wrap its lines wherever it reads best.
- Doubled the context document limits: root `ai.json` is now capped at 8192 bytes (was 4096) and each indexed `AI.md` at 800 lines / 65536 bytes (was 400 lines / 32768 bytes). The previous budget capped a realistically-sized root index at roughly 11 modules, which pushed teams toward under-covering wide module trees; the new budget fits roughly 25 while keeping the index bounded. `check_context_docs.py`, `templates/agent-policy.yaml.template`, and `check_agent_policy.py` moved together, so **existing projects must update `context.index_max_bytes` to 8192 and `context.detail_max_lines` to 800 in `docs/methodology/agent-policy.yaml`** — upgrade preserves project policy files, so `check_agent_policy.py` fails closed until that edit is made.
- Removed an accidentally duplicated Context Cache Protocol paragraph in `core/context-capability.md`.

### Fixed
- Project checks and phase gates follow the Agent selected during onboarding. Federation reads OpenAPI versions from JSON and supported YAML, and verifies a requested Kit pin against each participating repository.
- Uninstall no longer deletes anything it cannot verify: the no-receipt fallback compares every candidate against the current Kit source and leaves non-matching files in place, OpenSpec Skill directories whose digests are missing from an older receipt are kept instead of removed unverified, and symlinked target paths are reported as kept rather than aborting the whole run.
- Uninstall prunes emptied directory trees bottom-up, so a leftover empty subdirectory no longer fails the run with `Directory not empty`, and a receipt that cannot be written is reported as a structured error instead of an uncaught traceback.

## [1.0.0] — 2026-09-19

### Fixed
- **A strict review of the federation gate found three fail-open defects; all three are fixed and covered by regression tests.** `compat` compared snapshot bytes but ignored the declared version range, so a consumer could pass CI while its range excluded the provider release — it now reports `contract.version` and exits 2 (invariant I13, previously only half enforced). Nesting detection used a fixed three-level scan and never compared enumerated candidates, so a unit nested four levels deep — or two units both enumerated with `--depth` — verified clean; detection now pairs every candidate, walks each candidate for nested work trees (accepting a `.git` pointer file), and consults the Git superproject. A `--root` that did not exist, or held no Git repository, produced an empty projection with exit code 0, so a mistyped path or a failed checkout looked like a passing verification; it now reports `workspace.root` and exits 2.
- `governance.workspace.contracts` is no longer free text: the unit-local check requires every entry to name a contract the unit's own `identity.yaml` publishes or consumes and requires a consumer's `to_version` to satisfy its declared range, while the aggregate `verify` checks that the named provider actually publishes the contract (blocking `contract.orphan` / `contract.provider-mismatch`) and warns when the recorded `to_version` differs from the published one.
- `hek workspace exec` refuses to launch when the projection is blocked, matching `run`; previously a nested unit could still start a session.
- A unit that consumes a contract it publishes itself is now reported as a cycle, and a unit declaring a workspace section in two changes is reported as `spec.duplicate` (I15 allows exactly one local change).
- The write-guard hook template was inert (`$HEK_TOOL_PATH`/`$HEK_SESSION_ROOT` were never exported by any runtime). `hek workspace guard --stdin` now reads the host payload from stdin and the template calls it; the consumer CI template runs a real `compat --all` instead of a shell loop that could not produce contract ids, and the `check_contract_pin.py` Fitness template now actually compares a snapshot's version against the declared range instead of only printing a digest.
- Found while installing the packaged Kit as a Node dependency into a project that has no `.hek/` yet: `guard` blocked every write with `harness.mismatch` merely because no harness root existed. A repository with no harness root anywhere is now reported as information (`harness.absent`) instead of a violation — the guard still rejects nested and cross-repository targets from the Git top level alone, and requiring onboarding remains the Skill gate's job.

### Added
- **Workspace federation.** Multiple independent Git units now cooperate without a central repository. Each unit self-describes its identity and contract edges in a committed `.hek/project/identity.yaml`, and `hek workspace discover` projects the group view at request time (rooted in the units, cached in `.hek/state/workspace-projection.json`, keyed by a layout-independent content digest). The projection is a view, never a second authority.
- **Per-unit specs and change references.** Every participating unit opens its own OpenSpec change with at least one local spec, and a cross-unit change set links them through `governance.json.workspace.related_changes`. When A, B and C participate there are three local specs, and the workspace root must not own `openspec/changes/`, `specs/` or `workspace-spec.md`.
- **`hek workspace` CLI.** `discover`, `verify`, `context`, `exec`, `guard`, `compat`, `graph`, `run` and `pin`, all backed by `scripts/workspace_ctl.py` with the Kit's usual `0`/`2` exit codes. The Node CLI forwards arguments to that Python entry point: `--root` accumulates, positionals are preserved, and `exec <unit> -- <cmd...>` passes the command through untouched.
- **Mechanical boundary guard (I14).** `hek workspace guard --path ... --session-root ...` decides ownership from Git and filesystem facts only, never from directory names. A nested unit or a cross-repository write returns exit code 2, so engineering-level nesting is blocked before any AI write instead of relying on the model to remember.
- **Contract graph validation.** `consumes`/`publishes` edges are aggregated into a graph checked for orphan consumers, provider URL mismatches, duplicate providers and cycles. `hek workspace compat --contract <id>` writes consumer-side evidence to `.hek/state/compat-<id>.json` and `hek workspace graph` prints the adjacency list.
- **`hek workspace status`.** Reports every unit's Kit version and harness root, which units are not onboarded (`identity.missing`, `unit.no-harness`, `identity.schema`, `identity.untracked`), and which consumer's declared version range no longer accepts the provider's published version — the scale-out view that answers "who is behind" without opening each repository.
- Added `core/workspace-federation.md` (and its `i18n/zh` counterpart), a write-guard hook template, a consumer compatibility CI workflow template, and `check_contract_pin.py` / `check_context_budget.py` Fitness templates. `hek init --unit-id <id>` drafts `.hek/project/identity.yaml`.

### Changed
- **Engineering-level nesting is no longer supported.** A unit repository inside another unit repository must be split into siblings. A one-off waiver bound to a change digest and an expiry (`.hek/state/waivers/nested-<id>.json`) lets the migration proceed, but `verify` still reports blocked until the structure is actually split: the guard answers "may I write now", verify answers "is the structure compliant".
- Installation ownership is now evidence-based. A tree that merely contains `docs/methodology` (or `docs/sdd`) is no longer adopted as an HEK installation; it is treated as a fresh project with a `legacy.unverified` warning unless it carries HEK-specific evidence (`.hek/VERSION`, or both `docs/methodology/scripts/` and `docs/methodology/core/` with a version this Kit actually released). This removes the downgrade block caused by an unrelated product shipping its own `docs/methodology/VERSION = 1.0.0`.
- `check_agent_policy.py` fails closed when a `permissions.writable_paths` entry resolves into a different Git repository than the harness root, and `resolve_context.py` reports `unit_id` / `cross_unit` and fails closed instead of loading one unit's context chain for another unit's target.
- `governance.json` gained an optional `workspace` section (validated by `check_change_workspace.py`) whose `related_changes` references unit-local changes and specs without copying their content.

### Removed
- `docs/workspace-federation.zh.md` moved to `docs/spec/workspace-federation.zh.md` as the requirements baseline for this change.

## [0.5.1] — 2026-09-08

### Changed
- Expanded automatic Engineering Skill routing and deterministic discovery across Claude, Codex, OpenCode, Cursor, Gemini, and Trae.

## [0.5.0] — 2026-09-07

### Added
- Added cross-platform CI coverage for Linux, macOS, and Windows across Node.js 18 and 22.
- Added a package-consumer regression test that packs, installs, and runs the distributable CLI from an isolated project.
- Added a single `npm run verify` release-facing command for unit tests, package validation, Skill contract checks, and full lifecycle smoke coverage.

### Fixed
- Engineering implicit routing is now a cross-platform installation contract rather than a Codex-only convention: root adapters and Skill discovery cover Claude, Codex, OpenCode, Cursor, Gemini, and Trae, and onboarding checks reject explicit-only `/engineering` guidance.
- Sync now preserves approval-bound delta specs and records separate source and merged canonical digests in schema-version-2 evidence; byte-identical schema-version-1 evidence remains supported.
- Spec gates now accept both bare `WHEN`/`THEN` lines and OpenSpec-style `- **WHEN**`/`- **THEN**` lines.
- The approval template now includes `requirement-reflection.json`, matching the contract digests produced and validated by the approval scripts.

### Changed
- Upgraded the supported OpenSpec baseline to `1.12.0` and aligned onboarding with its project-local `.agents/skills` layout and seven native workflow Skills, including `openspec-update-change` and `openspec-verify-change`.
- Made OpenSpec the lifecycle owner for change creation, artifact progression, task checkboxes, validation, synchronization, and archiving; Engineering now attaches governance evidence without a parallel state machine.
- Replaced the retired Harness-parent/OpenSpec-child dispatcher, lifecycle state, task-plan, and task-completion compatibility layer with the OpenSpec-native schema and governance sidecar.

## [0.4.0] — 2026-09-06

### Added
- Added response-level Requirement Reflection: Agents classify task answers as ready, clarify, correct, or blocked, and must confirm outcome-changing ambiguity or repository conflicts with a recommended plan before consequential work.
- Added a machine-readable Harness-parent/OpenSpec-child contract to `change.json` schema version 3 and a phase-aware `dispatch_openspec.py` allowlist for JSON authoring/validation operations.
- Added `record_task_completion.py` and per-task run templates so every verified task completion records evidence and immediately checks its matching OpenSpec `tasks.md` item.
- Added approval-bound `task-plan.json` DAGs with stable task ids, dependencies, explicit write ownership, contract references, acceptance criteria, focused verification, and deterministic integration order.
- Added capability-adaptive Apply orchestration: supported Agents may execute safe ready waves concurrently in isolated worktrees or disjoint scopes; every other runtime follows the identical graph sequentially with an explicit fallback reason.
- Added `check_task_plan.py` to reject cycles, unknown dependencies, unsafe parallel scope overlap, task/checklist drift, unowned files, incomplete task runs, dependency-order violations, false parallel claims, and missing coordinator verification.
- Added `execution-evidence.json` as the runtime record for worker assignments, isolation, timing, changed files, focused commands, conflicts, integration order, and final verification.
- Added execution metrics for parallel adoption, sequential fallback reasons, task-run volume, and declared concurrency.
- Added interruption-safe Apply resume: validated task evidence repairs the OpenSpec checkbox projection and reports the next ready DAG wave without changing the approved plan or lifecycle state.

### Changed
- `task-plan.json` is the approval-bound parent DAG; `tasks.md` is now the OpenSpec child progress projection. Design requires unchecked matching ids/order, Apply synchronizes checkmarks from successful run evidence, and Review requires exact agreement.
- Direct change-scoped OpenSpec commands and standalone `/opsx:*` lifecycle ownership are replaced by Harness-controlled parent-child dispatch.
- Review now requires exact agreement between task-owned/integration files and final changed-file digests.

## [0.3.0] — 2026-09-05

### Changed
- Added provider-neutral manual handoff for desktop Agents without a stable CLI, including WorkBuddy and Trae Work aliases, copyable prompts, and JSON handoff output.
- Added version-aware onboarding: lower-to-higher upgrades compare installed and Kit SemVer values, report ordered release migrations, keep same-version drift checks, and block downgrades without hardcoding a version pair.
- Added the standalone Node.js `hek` CLI alias with interactive AI-agent selection, deterministic PATH detection, safe non-interactive behavior, and optional post-onboarding agent panel launch.
- Added conversational onboarding: `scripts/onboard.py` classifies fresh, partial, legacy, and current projects, presents a read-only plan, applies only after confirmation, preserves legacy entries, and records `docs/methodology/onboarding.json`. The old `init.sh` is now a compatibility forwarder.
- Tier 1 now installs the production control scaffold (`docs/methodology/production/README.md`, `policy.yaml`, and the change-record template) so the `agent-policy.yaml` reference resolves at every tier; Fitness gate scripts, Fitness rules, and lesson memory remain Tier 2.
- `hek init --json` is a real machine mode now: without `--yes` it prints the read-only plan and exits 2; with `--yes` it applies, checks, and prints one JSON receipt instead of silently skipping the install.
- Interactive `hek init` asks for the install scope with an arrow-key menu (Tier 2 default), falls back to the deterministic flow when no AI agent is installed or the skip entry is chosen, and never produces an invalid selection.
- `--direct` fully disables agent launching and ignores `--agent`/`HEK_AGENT` with a notice; non-interactive `--open` without an agent selection is rejected.
- `hek` resolves the target project through the same plan step in every flow, so running from a subdirectory opens the Agent at the repository root, and the agent prompt uses the resolved Python executable (respecting `HARNESS_PYTHON`, with a Windows `py -3` fallback).
- `--list-agents` now works without a subcommand, and value options accept `--option=value`.
- Added project Lesson Memory: structured failure capture, reviewed lesson promotion, Explore preflight retrieval, and archive learning closure.
- Added a bounded, profile-controlled Self-Refine inner loop with auditable evidence and optional independent checking; it cannot replace approval or deterministic gates.
- Restored root `ai.json` as a strict, compact machine-readable context index capped at 4096 bytes; every maintained `AI.md` must be indexed.
- Defined `AI.md` as the detailed human- and machine-readable context layer, capped at 400 lines and forbidden from overriding native instructions or `agent-policy.yaml`.
- Added approval-bound `context-impact.json` and Review gates that require context updates when code changes responsibilities, boundaries, invariants, dependencies, contracts, verification, topology, routes, summaries, or entrypoints.
- Added deterministic context validation to installation, change initialization, every lifecycle phase, Fitness, and Skill guidance.
- Added fail-closed `resolve_context.py` assembly for target paths and `read_when` routes, with mandatory root context and parent-to-child detail loading.
- Protected `docs/fitness/**` from project-Agent changes with full-delta digest binding, narrow bootstrap/syntax-repair exemptions, and externally injected human approval.

### Fixed
- Onboarding receipts label newly created files as `created` and byte-identical syncs as `unchanged` instead of reporting every copy as `updated`.
- A failed `--apply` rolls back every file and workspace directory it created, not only previously existing files it overwrote.
- Agent launch arguments are quoted on Windows so prompts containing spaces are delivered intact.
- Retiring a lesson no longer bricks the Explore gate: non-active lessons with a valid status are skipped by retrieval and preflight instead of being reported as validation errors.
- `hek check` now prints the check outcome (`ONBOARDING CHECK PASSED/FAILED`) instead of a misleading read-only plan, and `--apply` prints a result summary with the receipt path.
- `--json` apply failures print the JSON receipt with an `errors` field instead of an empty stdout, and `--json` never prompts for confirmation or opens an agent (with an explicit notice when `--agent`/`--open` is ignored).
- Agent prompts are single-line on every platform so Windows `cmd.exe` cannot truncate the onboarding contract at a newline.
- Rollback resets rollout progress: after `ROLLED_BACK`, redeployment must restart from the first declared stage instead of skipping the stage that triggered the rollback; production closure accepts rolled-back-then-closed changes.
- `approve_design.py` refuses to overwrite an existing `approval.json` (a revised contract needs a new change or an audited removal) and records a `design.approved` event.
- `check_production_readiness.py` validates `audit_log` as a project-relative path, `rollout.stages` as a unique stage array, `schema_version`, `state`, boolean `technical_done`/`operational_done`, and a positive integer observation window.
- Lifecycle records reject non-object JSON with a clean `BLOCKED`/exit 2 instead of an `AttributeError` traceback, and non-UTF-8 artifacts fail the gate while still recording `phase.blocked`.
- `init_change.py` derives the project root only from the canonical policy location (no more `parents[2]` crash on shallow custom paths), keeps `--root` inside the project, and copies the profile/risk values from the project `profile.yaml`, which the phase gate now cross-checks.
- `skill_metrics.py` counts archived change workspaces (`openspec/changes/archive/<id>/`) and fails when the changes root does not exist.
- Audit JSON writes are atomic (temp file + rename) and serialized by a best-effort lock, so concurrent scripts cannot lose events or truncate `change.json`.
- The kit-only `smoke_test_skills.py` is no longer installed into target projects (where it could only fail) and reports a clear error when run outside a kit checkout.
- Onboarding no longer creates unused `docs/superpowers/` directories, and the orphaned `sdd-context-pack`/`sdd-impact-analysis`/`mandatory-skills` templates were removed from the package.
- Failure event ids normalize the UTC suffix correctly (`...Z`) and reuse a single timestamp for the id and the recorded `at`.
- Lesson validation requires `keywords` to be a non-empty string array and type-checks `source_events`/`rules`/`paths`, so malformed candidates are blocked instead of crashing `approve_lesson.py` or silently matching nothing.
- Review commands require an integer `exit_code`; JSON `false` no longer passes as a successful zero.
- `verify_skill.py` reports a single actionable error when its kit source is missing instead of a wall of missing-file errors.

## [0.2.0]

### Changed
- Replaced independent RAMER, FE-Engineering, and multi-agent workflows with one `engineering` Skill and backend/frontend/fullstack profiles.
- Established one lifecycle: Explore → Propose (Spec → Design → Approval) → Apply → Sync → Archive.
- Reduced root `AGENTS.md`/`CLAUDE.md` templates to native authority adapters; moved project facts to validated `agent-policy.yaml`.
- Consolidated duplicated context into supplemental path documents as an intermediate simplification.
- Added digest-bound approvals, structured review/sync/archive evidence, append-only events, and fail-closed state transitions.
- Linked production delivery to Engineering by `change_id`; production-scoped changes cannot archive before observation or rollback closure.
- Installed project Skills at `.claude/skills/engineering` and `.agents/skills/engineering`; removed Cursor and legacy entry compatibility.
- Made installation checks fail closed and added full backend/frontend/fullstack lifecycle smoke coverage.

## [0.1.0]

### Added
- Core methodology: RAMER cycle, abstraction-first modeling, DDD modeling, debug log discipline
- SDD (Spec-Driven Development) workflow and OpenSpec integration
- Fitness quality gate framework with 14 reusable rule dimensions, fail-closed pattern matching, and executable gate self-tests
- Harness engineering system: CLAUDE.md, path documents (AI.md + ai.json), agent skills, memory, and compaction preservation
- Mandatory skills declaration: OpenSpec, Superpowers, Codegraph
- Frontend engineering capability model: 4 iron rules, RADIR workflow, component decomposition
- Multi-agent parallel mode: contract-first, dual background agents (BE + FE)
- Java quality templates: parameter-object limit with Java 21 AST scanner, Mapper SQL/XML parity, documentation, magic values, and object mapping
- Claude automatic compaction hooks plus explicit Codex save/recovery fallback
- One-click init script with Tier 1/2/3 progression
- Portable templates for CLAUDE.md, OpenSpec config, fitness, RAMER agent, FE-engineering, mandatory skills
- Chinese translations in `i18n/zh/core/`
- Example adaptation: coil-backend-api in `examples/coil-backend-api/`
- Context capability & prompt caching: new core doc `core/context-capability.md` (Chinese mirror `i18n/zh/core/context-capability.md`) — byte-stable prompt-caching prefix invariant, five-dimension context capability model, glossary terms, and a CLAUDE.md template section
