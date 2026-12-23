## Context

当前 Kit 以一个 Git 仓为安装边界，OpenSpec 通过向上解析仓根管理本地 change。联邦方案增加多个平级 unit 的聚合视图，但不能把各 unit 的 spec、生命周期或任务进度提升到 workspace 层。实现目标和字段约束已经整理在 `docs/spec/workspace-federation.zh.md`。

当前源码仓刚完成 OpenSpec 本地初始化，尚未安装 `.hek/project/agent-policy.yaml`，因此治理附件不能在本仓伪造；Apply 前必须在有效 Harness policy 环境中补齐治理记录。

## Goals / Non-Goals

**Goals:**

- 保证每个参与 unit 独立持有自己的 OpenSpec change、spec、design、tasks、证据和归档结果。
- 通过 `related_changes` 建立可校验的跨 unit 引用，而不是建立中央 spec。
- 实现 identity、projection、契约图、spec 引用校验、嵌套/越界 guard 和 CLI wrapper。
- 保持单仓无 identity 的兼容路径，并用 triple fixture 验证 A/B/C 三工程三 spec。

**Non-Goals:**

- 不自动跨仓提交、创建 PR 或合并多个 unit 的 change。
- 不把 provider 的契约 spec 复制到 consumer 仓作为第二权威。
- 不在本 change 内实施具体业务工程的 API 或 UI 功能。

## Decisions

- **D1: Unit-local authority.** 每个参与 unit 使用自己的 OpenSpec change；spec 路径必须位于该 unit 的 change 目录内。
- **D2: Reference-only federation.** `governance.workspace.related_changes` 只保存 unit/change/spec 引用，provider 的直接变更由 `derived_from` 表示。
- **D3: No central spec.** projection 和 inventory 只提供派生视图；发现 workspace 根 spec 时 fail-closed。
- **D4: Two validation scopes.** unit 本地检查验证自身文件和外部引用格式；聚合 verify 在全量 checkout 后验证所有成员文件和路径归属。
- **D5: Ordered delivery.** 先实现 identity/projection 和结构 guard，再实现 related spec 校验、compat、CI 模板和全量验收。

## Risks / Trade-offs

- [Risk] 某个成员仓未 checkout 会让完整 federation verify blocked → [Mitigation] 本地 unit 检查允许只验证外部引用格式，聚合 verify 明确返回 `spec.missing`，不伪造通过。
- [Risk] 各 unit 的 change 生命周期不同步 → [Mitigation] 每个 unit 独立执行 OpenSpec gate，聚合结果只有在所有成员通过后才可宣称完成。
- [Risk] 现有嵌套仓被 I14 阻断 → [Mitigation] 提供仅限拆分迁移的一次性 waiver，并让 verify 持续保持 blocked。
- [Risk] Kit 源码仓缺少有效 policy，治理附件无法生成 → [Mitigation] 在 Apply 前补齐安装态 policy 和治理记录，禁止手工创建伪造 governance.json。

## Design Summary

以下为根据原设计和已存在的仓库记录补录的设计审查字段。各 Git 仓维护自己的身份、变更和契约，工作区由本地命令实时投影。

## Scope and Constraints

保留单仓接入行为。多仓投影依赖可见的参与仓库。跨仓关系通过仓库相对的引用表达，每仓独立治理。

## Current State

现存任务及三仓验证记录见 `tasks.md` 和 `evidence/`。当前 Kit 源码仓策略见 `.hek/project/agent-policy.yaml`。

## Architecture and Relationship Topology

```mermaid
flowchart LR
  A[仓库 A 的身份和变更] --> W[工作区投影]
  B[仓库 B 的身份和变更] --> W
  C[仓库 C 的身份和变更] --> W
  W --> G[契约图和边界诊断]
```

## Responsibilities

| 组件 | 职责 |
| --- | --- |
| 参与仓库 | 维护身份、发布及消费契约、OpenSpec 任务与治理记录 |
| 联邦命令 | 发现参与仓库、解析关联、检查版本和嵌套边界 |
| 消费者 CI | 检出所需单元并运行契约兼容校验 |

## Runtime Flows

```mermaid
flowchart LR
  A[选择工作区根] --> B[发现仓库并验证身份]
  B --> C[解析关联和契约]
  C --> D[输出投影及诊断]
  D --> E[验证失败时修正来源仓库]
```

## Interfaces and Data

`identity.yaml` 保存单元身份及契约。变更治理记录通过 `workspace.related_changes` 关联其他仓库的变更和规范。

## Quality and Operations

自动化验证覆盖三仓拓扑、单仓兼容、跨仓边界、消费者版本范围和嵌套仓库诊断。

## Delivery and Rollback

各仓单独接入和升级。回退时依据实际控制面版本和各仓接入回执处理中间状态。

## Decisions and Alternatives

### D1: 联邦事实由各仓持有

- Choice: 聚合各自声明的契约及规格引用。
- Reason: 各仓能够独立验证变更范围、审批和证据。
- Alternatives: 在工作区维护中央规范和统一进度，仓库之间需要同步重复记录。

## Verification Strategy

使用三仓夹具核验三个独立 spec 和关联契约，运行单仓、缺失引用、版本不符与嵌套边界用例。已有记录见 `evidence/verify-triple-ok.json` 和 `evidence/strict-review-fixes.md`。

## Risks and Open Questions

部分仓库未检出时，聚合验证可能阻断。独立的变更和归档证据由各仓维护者提供。

## Developer Confirmation

- [ ] C1 确认各仓独立持有身份、规范、审批和证据，工作区仅负责聚合。
