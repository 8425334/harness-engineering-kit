## Design Summary

在本地浏览器工作台提供轻量项目接入按钮及外部仓库添加表单，沿用现有写入管道。

## Scope and Constraints

输入对象为本机现有 Git 仓库。受支持的 Git worktree 以其实际根目录登记。外部仓库的相邻目录仍需独立添加，嵌套仓库会被阻断。

## Current State

现有维护选单可预览、确认和应用项目安装，服务的仓库来源为启动目录。新流程扩充发现范围及首次接入入口。

## Architecture and Relationship Topology

```mermaid
flowchart LR
  UI[本地工作台] --> Server[工作台服务]
  Server --> Registry[用户数据中的外部仓库清单]
  Server --> CLI[HEK 预览及应用]
  CLI --> Repo[选定的 Git 仓库及回执]
```

## Responsibilities

| 组件 | 职责 |
| --- | --- |
| 页面 | 提交明确操作、展示接入状态与结果 |
| 服务 | 校验路径、登记单仓、编排确认过的接入 |
| HEK CLI | 应用既有计划、复核状态、保留项目事实及写回执 |

## Runtime Flows

```mermaid
flowchart LR
  A[选择仓库或输入路径] --> B[验证仓库]
  B --> C[登记外部仓库]
  C --> D[收到一键接入请求]
  D --> E[生成并应用计划]
  E --> F[返回回执与校验]
```

## Interfaces and Data

使用工作台同源会话，`add-project` 登记外部仓库，`add-and-onboard` 登记后接入，`quick-onboard` 接入已选仓库。`remove-project` 移出清单。每个登记文件对应一个仓库的规范路径。

## Quality and Operations

验证默认轻量接入、重复接入阻断、未登记仓库隔离、无效路径、登记保留、回执保留及浏览器操作。

## Delivery and Rollback

页面随现有 npm 包分发。用户可移除外部登记，实际卸载仍通过现有卸载流程应用核对过的计划。

## Decisions and Alternatives

### D1: 接入按钮确认当前轻量计划

- Choice: 收到明确点击后，由工作台生成并应用同一计划。
- Reason: 满足首次接入的一步操作，继续阻断计划状态变化。
- Alternatives: 通过现有维护流程选择 Agent、项目级别或联邦身份并逐项确认。

## Verification Strategy

使用真实 Git 仓测试本地接口与浏览器。检查仅登记不写入、加接入产生回执、重启保留登记、移出只更改清单。

## Risks and Open Questions

全新项目事实可能不完整，工作台会在安装生效后显示待处理的校验项。浏览器使用绝对路径输入选择本地仓库。

## Developer Confirmation

- [ ] C1 轻量项目一键接入，允许按绝对路径登记独立的外部本地 Git 仓库。
