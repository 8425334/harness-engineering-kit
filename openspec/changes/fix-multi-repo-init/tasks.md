## 1. 工作区根与 OpenSpec 预检

- [x] 1.1 `scripts/onboard.py` 显式 `--project-root` 命中工作区根时拒绝，并在 JSON 模式输出 `workspace.root` 错误。
- [x] 1.2 `scripts/onboard.py` 计划阶段输出 `openspec.missing` 警告，apply 写入前阻断并给出安装指引。
- [x] 1.3 补充 `tests/test_onboard.py`、`tests/test_workspace.py` 回归测试。

## 2. 多仓逐仓身份

- [x] 2.1 CLI 支持可重复 `--unit-id/--unit-kind/--repo-url` 的 `<仓库>=<值>` 映射并校验完整覆盖。
- [x] 2.2 多仓缺省共享 `--workspace-id` 取工作区目录名，保持单仓 `--unit-id <id>` 与 `hek ui` 兼容。
- [x] 2.3 补充 `tests/test_cli.js` 多仓身份与错误路径测试，并更新中英文 README。

## 3. 验证

- [x] 3.1 运行目标测试与 `npm run verify` 记录结果。
- [x] 3.2 在 D:\develop\vgoods 完成多仓初始化与联邦状态验证。
