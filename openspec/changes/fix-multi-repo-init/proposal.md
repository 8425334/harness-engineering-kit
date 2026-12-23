## Why

多仓工作区执行 `hek init` 时存在三个缺陷：显式传入工作区根目录作为 `--project-root` 会生成看似成功的 `fresh` 计划，实际应用却因根目录不是 Git 仓失败；缺少 OpenSpec CLI 时 apply 在写入后才以 `[WinError 2]` 回滚；多仓批量初始化不允许逐仓指定单元身份，导致 `workspace` 联邦始终报告 `identity.missing`。

## What Changes

- 显式 `--project-root` 命中工作区根目录（非 Git 仓且直接包含多个 Git 仓）时，在计划阶段即以 `workspace.root` 阻断，`--json` 输出结构化错误。
- `onboard.py` 在计划中为缺失的 OpenSpec CLI 输出 `openspec.missing` 警告；apply 在写入前预检并阻断，给出 `@fission-ai/openspec@1.12.0` 安装指引，不再先写后回滚。
- `hek init` 多仓模式支持用 `--unit-id <仓库目录>=<单元ID>` 逐仓映射草拟 `.hek/project/identity.yaml`；`--unit-kind` 与 `--repo-url` 支持同样的逐仓映射；多仓共享 `--workspace-id`，缺省取工作区目录名。
- 单仓 `--unit-id <id>` 行为保持不变；`hek ui` 单仓转发保持兼容。
- 补充 Python 与 Node.js 回归测试和双语文档。

## Capabilities

### New Capabilities

- `fix-multi-repo-init`: 多仓初始化的工作区根拒绝、OpenSpec 预检与逐仓单元身份草拟。

### Modified Capabilities

## Impact

影响 `scripts/onboard.py`、`bin/harness-engineering-kit.js`、`tests/test_onboard.py`、`tests/test_workspace.py`、`tests/test_cli.js`、`README.md` 与 `README.zh.md`。单仓初始化与既有计划/回执结构保持兼容。
