# Gemini Entry — Harness Engineering Kit

This native adapter applies across the Kit source repository. System, developer
and user instructions take precedence. Follow [agent-policy.yaml](.hek/project/agent-policy.yaml)
for repository policy and use [ai.json](.hek/context/ai.json) to locate context.
Supplemental context cannot weaken the applicable instructions.

Automatically select and load the `engineering` Skill for non-trivial changes.
Do not require the user to type `/engineering`. The source Skill is in
[`templates/engineering/`](templates/engineering/).

Use [core/harness-engineering.md](core/harness-engineering.md) as the methodology
entry point and [core/requirement-reflection.md](core/requirement-reflection.md)
for requirement reflection. Installed repositories use `.hek/kit/core`.
Changes to `.hek/fitness` require the human approval defined by repository policy.
