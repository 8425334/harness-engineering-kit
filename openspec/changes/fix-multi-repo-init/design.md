## Design Summary

修复多仓初始化的三个边界：环境预检前移、工作区根三态判定覆盖显式路径、以及多仓初始化时的逐仓身份映射。

## Scope and Constraints

仅修改 Kit 自身的 CLI 与 onboard 脚本，不改变单仓安装产物结构、计划 ID 算法和已有 identity schema。多仓身份映射只草拟文件，不自动提交，Git 跟踪仍由项目维护者确认。

## Current State

`onboard.py` 的 `project_root()` 只在 cwd 上检查 `looks_like_workspace_root()`，显式 `--project-root` 直接返回。apply 在 `openspec-init` 动作中才调用 OpenSpec CLI，缺失时抛 `[WinError 2]` 并回滚。CLI 多仓模式拒绝任何 `--unit-id`，因而无法批量生成联邦身份。

## Architecture and Relationship Topology

```mermaid
flowchart LR
  CLI[hek init] --> Resolve[逐仓 option 解析]
  Resolve --> Plan[onboard --plan]
  Plan --> Root{工作区根?}
  Plan --> Warn[openspec.missing 警告]
  Resolve --> Apply[onboard --apply]
  Apply --> Gate{OpenSpec 可用?}
  Gate -->|否| Block[写入前阻断]
  Gate -->|是| Write[生成文件与 identity.yaml]
```

## Responsibilities

| 组件 | 职责 |
| --- | --- |
| `bin/harness-engineering-kit.js` | 解析可重复身份选项为逐仓映射，校验仓库匹配与完整覆盖，派生共享 workspace_id |
| `scripts/onboard.py` | 拒绝显式工作区根；计划阶段警告并在 apply 前阻断缺失 OpenSpec CLI；按单仓参数生成 identity 草稿 |

## Runtime Flows

1. 用户在工作区运行 `hek init --all` 并提供逐仓映射。
2. CLI 读取子仓库列表，解析 `<repo>=<value>`，校验全部选中仓库均获得 `unit-id`。
3. 每个目标的计划携带独立身份参数；缺 OpenSpec 时计划显示警告，apply 在写文件前停止。
4. OpenSpec 可用时逐仓应用并写出 `.hek/project/identity.yaml`。

## Interfaces and Data

- `--unit-id`、`--unit-kind`、`--repo-url` 保持单值语义用于单仓/`hek ui`；CLI 额外累积为数组供多仓解析。
- 多仓映射格式：`<仓库目录名或绝对路径>=<值>`；映射键大小写不敏感匹配目录名。
- `--json` 工作区根错误结构：`{schema_version, status: "blocked", error_code: "workspace.root", errors, project_root}`。
- 计划 `warnings` 新增代码 `openspec.missing`。

## Quality and Operations

新增 Python 用例覆盖显式工作区根拒绝与 OpenSpec 预检/警告；新增 Node.js 用例覆盖多仓映射成功、单一 `--unit-id` 拒绝、映射不完整拒绝与工作区根 JSON 拒绝。运行 `npm run verify`。

## Delivery and Rollback

无数据迁移，无版本号变更。修复随当前源码发布；回滚为还原上述文件，既有安装回执与 identity 草稿格式不变。

## Decisions and Alternatives

### D1: 多仓身份使用 `<repo>=<value>` 重复开关

- Choice: 重复 `--unit-id`、`--unit-kind`、`--repo-url`，映射键匹配仓库目录名或绝对路径。
- Reason: 与既有单仓参数兼容，不引入新的配置文件；缺失或重复映射可确定性报错。
- Alternatives: 按仓库顺序位置匹配（易因排序变化误绑）或交互式逐仓输入（非交互 CI 不可用）。

### D2: 缺省 workspace_id 取工作区目录名

- Choice: 多仓且存在单元身份映射时，未提供 `--workspace-id` 则使用工作区根目录名。
- Reason: 避免各仓各自回落到仓库名而产生 `workspace.mixed`。
- Alternatives: 强制显式传入（多一次报错）或逐仓回落（破坏联邦一致性）。

### D3: OpenSpec CLI 缺失在 apply 前阻断

- Choice: 计划输出警告，apply 在写入前返回 `openspec.missing`。
- Reason: 避免写入后回滚的副作用与难以理解的 WinError 2，并给出安装动作。
- Alternatives: 自动安装 CLI（违反不代装依赖约束）或继续部分安装（产生缺 Skills 的损坏控制面）。

## Verification Strategy

目标单测、CLI 端到端测试、全量 `npm run verify`，并在 D:\develop\vgoods 三个仓库上执行只读计划与实际初始化验证。

## Risks and Open Questions

多仓身份草稿仍需维护者提交到各仓 Git 才能通过联邦 `tracked` 校验；新安装项目仍含待填写占位符，`hek check` 在填充前按设计失败。

## Developer Confirmation

- [x] C1 用户已确认修复范围包含 Kit 代码缺陷、本机环境与 vgoods 初始化、多仓逐仓身份支持。
