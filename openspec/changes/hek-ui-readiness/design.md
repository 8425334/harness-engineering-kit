## Design Summary

本阶段交付本地单用户工作台、HEK 接口和仓库控制能力。使用 `hek ui serve` 在本机浏览器打开工作台，前端资源随 npm 包分发。

## Scope and Constraints

现有 CLI 命令保持兼容。仓库内数据继续由 HEK 与 OpenSpec 按当前职责维护。界面只发出已定义的操作。

## Current State

CLI 具有不同形态的 JSON 结果。安装后校验、环境诊断和联邦结果各自独立。已验证的阻断点见验收清单。

## Architecture and Relationship Topology

```mermaid
flowchart LR
  A[本机浏览器] --> S[仅监听回环地址的 Node 服务]
  S --> B[HEK 客户端接口]
  B --> C[安装与联邦命令]
  B --> D[OpenSpec 与治理查询]
  C --> E[用户选定的 Git 仓库]
  D --> E
```

## Responsibilities

| 组件 | 职责 |
|---|---|
| 客户端接口 | 定义可调用操作、统一返回状态与可解析错误 |
| 项目控制脚本 | 生成并核对计划、写入范围、仓库锁及回执 |
| OpenSpec | 变更清单、计划产物和任务进度 |
| HEK 治理 | 校验审批、证据、门禁及生产闭环 |

## Runtime Flows

```mermaid
flowchart LR
  A[选择 Git 仓库] --> B[查询或生成计划]
  B --> C[显示影响及确认]
  C --> D[获得仓库锁并重新核对]
  D --> E[应用并保存回执]
  E --> F[分别显示执行与校验结果]
```

## Interfaces and Data

客户端命令返回带版本的 JSON。服务只接受已定义操作、同源会话及启动时选定目录下的 Git 仓库。写操作接收预览标识，返回当前操作结果和诊断。版本固定使用联邦投影验证所有成员。变更查询补充仓库相对的证据清单和结构化补救步骤。

## Quality and Operations

Windows 使用 UTF-8 仓库接口，测试覆盖路径跳转和中文路径。CI 使用固定 OpenSpec 版本，在每个平台验证 CLI 消费者安装。

## Delivery and Rollback

保持既有安装路径和命令选项。失败以回执及仓库当前状态为准，用户可重新校验或预览后重试。升级及卸载继续复用现有文件归属检查。

## Decisions and Alternatives

### D1: 本地接口

- Choice: 以本地进程接口作为第一阶段交付，将现有命令规范化。
- Reason: 本阶段的数据和运行依赖均来自用户所选的本地仓库。
- Alternatives: 引入常驻服务。图形外壳可在本地进程接口上独立选择桌面或本地浏览器形态。

## Verification Strategy

验证运行时缺失、同源请求、仓库选取、只读查询、过期计划、部分成功、联邦结果、版本固定和治理详情。批量应用逐仓执行，可停止余下任务，当前写入完成后读取回执。验证安装包内的启动命令、页面资源及跨平台运行。

## Risks and Open Questions

本地浏览器版使用 npm 安装、升级和卸载。公共发布需要确定发布者、签名和更新渠道。历史变更中缺失的审批与审查证据由实际责任方补齐。

## Developer Confirmation

- [ ] C1 本阶段验收本地工作台的接口与现有 HEK 底层链路。图形产品发行按对应平台另行验收。
- [x] C2 使用仅监听本机回环地址的浏览器工作台，由 npm 包分发。用户选择工作目录并逐仓确认写入。签名和公共发布由实际发布者验收。
