# 联邦变更上下文

本文件根据现有提案、设计、规范和仓库证据补录。`docs/spec/workspace-federation.zh.md` 保存原始需求，`core/workspace-federation.md` 定义运行时边界，`.hek/project/agent-policy.yaml` 定义当前 Kit 源码仓的策略。

联邦发现及契约解析位于 `scripts/workspace.py`，Git 边界判断位于 `scripts/workspace_guard.py`，命令在 `scripts/workspace_ctl.py`。验证夹具位于 `tests/fixtures/workspace/`。已有三仓验证、发行产物和严格审查修复的记录保存在本变更的 `evidence/`。
