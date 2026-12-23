## ADDED Requirements

### Requirement: 显式工作区根不得作为项目计划

当 `--project-root` 指向一个不是 Git 仓根目录且直接包含多个 Git 仓的目录时，onboard SHALL 在计划阶段以退出码 2 拒绝，不得返回 `fresh` 计划。JSON 模式 SHALL 输出 `error_code` 为 `workspace.root` 的结构化错误，并提示使用 `--all` 或逐仓 `--project-root <unit>`。

#### Scenario: 显式传入多仓容器

- **WHEN** 用户在包含两个平级 Git 仓的目录执行 `hek init --project-root <workspace> --json`
- **THEN** 命令以退出码 2 结束，stdout 为 `workspace.root` 错误 JSON，目录内不产生任何 Harness 文件

### Requirement: 写入前预检 OpenSpec CLI

当本次安装计划包含生成 OpenSpec 原生 Skills 的动作时，onboard 计划 SHALL 在 OpenSpec CLI 不可用时增加 `openspec.missing` 警告；apply SHALL 在写入任何文件前以退出码 2 阻断，并在错误中给出 `npm install -g @fission-ai/openspec@1.12.0` 安装指引。

#### Scenario: 缺失 OpenSpec CLI 时应用

- **WHEN** OpenSpec CLI 不在 PATH 且用户执行 `hek init --apply --json`
- **THEN** 命令返回 `error_code` 为 `openspec.missing` 的 JSON，项目目录不创建 `.hek` 或根入口文件

#### Scenario: 缺失 OpenSpec CLI 时的只读计划

- **WHEN** OpenSpec CLI 不在 PATH 且用户执行 `hek init --plan --json`
- **THEN** 计划仍返回退出码 0，并在 `warnings` 中包含 `openspec.missing`

### Requirement: 多仓逐仓草拟单元身份

多仓初始化 SHALL 接受可重复的 `--unit-id <仓库目录>=<单元ID>`，为每个选中仓库生成 `.hek/project/identity.yaml` 草稿。多仓模式下单一 `--unit-id` 或未覆盖全部选中仓库的映射 SHALL 在计划前以退出码 2 拒绝。`--unit-kind` 与 `--repo-url` SHALL 支持同样的逐仓映射或共享值；`--workspace-id` SHALL 由全部单元共享，未指定时默认取工作区目录名。单仓 `--unit-id <id>` 行为保持不变。

#### Scenario: 多仓全量映射

- **WHEN** 用户在工作区执行 `hek init --all` 并为每个直接子仓库分别提供 `--unit-id <repo>=<id>`、`--unit-kind <repo>=<kind>` 与 `--repo-url <repo>=<url>`
- **THEN** 每个仓库生成包含对应 `unit_id`、`workspace_id`、`unit_kind` 与 `repo_url` 的 `.hek/project/identity.yaml` 草稿

#### Scenario: 多仓映射不完整

- **WHEN** 用户使用 `--all` 但只给出单一 `--unit-id` 或遗漏部分仓库映射
- **THEN** 命令在创建计划前以退出码 2 拒绝，并列出缺失映射的仓库
