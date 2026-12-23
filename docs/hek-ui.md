# HEK UI 本地工作台

HEK UI 首版以本地 Git 仓库为入口。工作台展示项目接入状态、Kit 版本和内容漂移、联邦拓扑、OpenSpec 任务进度和 HEK 治理门禁。仓库内的 `.hek/` 与 `openspec/` 提供数据，工作区视图按所选根目录即时计算。

```bash
hek ui serve --project-root /path/to/repo-or-workspace
```

打开命令输出的本机地址。工作台只监听 `127.0.0.1`，默认显示启动目录本身或其中发现的直属 Git 仓库。按 `Ctrl+C` 停止服务，已经收到的写入请求会先处理完。

- 仓库行点击「一键接入」即执行首次轻量项目接入。工作台在后台使用计划确认，安装与校验结果会显示在仓库列表下方。已接入的项目继续通过维护面板处理。
- 输入启动目录之外的本地 Git 仓库根目录绝对路径，点击「添加到列表」或「添加并一键接入」。登记保存在本机用户数据中，按启动目录区分。「移出列表」仅撤销登记，项目文件及回执仍保留。

在仓库页勾选目标，选择项目接入、修复或卸载，生成并核对预览后再应用。批量操作逐仓执行。点击「停止后续任务」后，当前请求结束即停止。处理失败、关闭页面或重启后，可在维护面板运行「查看回执」，再重新预览需要重试的仓库。项目接入可勾选是否将新建的根入口文件（含 `CLAUDE.md`）加入 Git 暂存区；该选项只执行 `git add`，不会提交或推送。

## 运行条件

- Node.js 18+ 可运行独立 HEK CLI。完整 OpenSpec 功能使用 Node.js 20.19+ 和 `@fission-ai/openspec` 1.12.0。
- 项目控制脚本使用 Python 3.9+。可用 `HARNESS_PYTHON` 指定解释器。配置 Git 后可发现普通仓库与 Git worktree。
- 本地客户端使用用户已安装的工具链，或随发行包提供已验证的版本。显示应用版本、Kit 来源版本和各仓库的安装版本。

```bash
npm install -g @fission-ai/openspec@1.12.0
hek ui environment
hek ui projects --project-root /path/to/workspace
hek ui workspace --root /path/to/workspace
hek ui workspace-status --root /path/to/workspace
hek ui doctor --project-root /path/to/repo
hek ui check --project-root /path/to/repo
hek ui changes --project-root /path/to/repo
hek ui change --project-root /path/to/repo --change my-change --phase ARCHIVE
hek ui receipts --project-root /path/to/repo
```

`hek ui` 返回包含 `schema_version`、`operation`、`status`、`data`、`errors` 和 `exit_code` 的 UTF-8 JSON。环境检查在其他工具缺失时也能返回结果。`hek ui --help` 查询操作清单，`hek ui --version` 查询 Kit 版本，参数错误也通过同一结构返回。客户端以 `status` 判断操作结果，并以 `data` 显示分项状态。`doctor` 的环境诊断、接入校验、OpenSpec 的 `taskProgress` 和 HEK 的 `gate` 各自有独立字段。`workspace` 返回无缓存写入的联邦投影，`check` 保持回执原样，并按回执中的 Agent 校验对应入口。

`change` 同时返回 `evidence` 和 `remedies`。证据条目包含仓库相对路径及存在状态。补救条目包含原始发现、建议步骤及适用的治理文件路径。`receipts` 读取仓库内的安装、修复和卸载回执，返回状态、逐项操作和校验结果。

## 接入与维护

```bash
hek ui init-plan --project-root /path/to/repo --tier 1 --agent codex
hek ui init-apply --project-root /path/to/repo --tier 1 --agent codex --plan-id <preview-plan-id>
```

同一流程适用于 `repair-plan` / `repair-apply` 和 `uninstall-plan` / `uninstall-apply`。预览返回 `data.plan_id` 和 `data.can_apply`。应用使用相同仓库及选项。状态 `plan-changed` 要求重新预览。`partially-applied` 表示已产生文件操作结果，需查看逐项结果及安装、修复或卸载回执。修复回执和项目回执分别位于该仓库的 `.hek/state/`。卸载可在预览和应用时同时指定 `--keep-project-facts`。项目接入可在预览和应用时同时指定 `--git-add`，仅将通过本次接入新建的 `CLAUDE.md`、`AGENTS.md`、`GEMINI.md` 加入 Git 暂存区，不回写已存在的入口文件，也不提交或推送。

工作区清单支持逐仓选择。为选定仓库预览项目接入时指定共享 `--workspace-id` 和各仓 `--unit-id`、`--unit-kind`、`--repo-url`。应用后由项目维护者确认并跟踪各仓的 `.hek/project/identity.yaml` 及契约。每个仓库的计划和回执单独处理。`hek workspace pin --version 1.0.0 --json` 会校验所有参与单元的实际版本。

联邦契约的 `openapi:info.version` 支持 JSON 与 HEK 可解析的 YAML。使用复杂 YAML 语法的项目可通过 `file:<path>` 指向仓库内的版本文件。

`hek ui agents` 提供 Agent 及本机命令状态。`hek ui handoff --project-root /path/to/repo --agent workbuddy` 提供可复制交接提示。项目模板中的占位项目事实通过维护者或所选 Agent 填写，随后重新执行 `hek ui check`。

## 图形发行验收

本地浏览器版的页面已随 npm 包分发，页面资源可离线加载。终端记录写入完成时间和结果，各仓的 `.hek/state` 保存操作详情。目标平台仍需从干净机器验证启动、依赖缺失、中文与空格路径、Git worktree、嵌套仓库、过期计划阻断、批量部分失败及失败重试。团队版需要另行验证工作区权限、执行环境隔离及人员审批来源。

正式发行还需验证目标平台安装、升级和卸载，以及签名与更新渠道。客户端版本、所用 Kit 版本和各仓安装版本需能独立查询。

本地浏览器回归使用 `npm run test:browser`。测试依赖 `playwright-core` 和 Chromium，也可以用 `HEK_TEST_BROWSER` 指定已安装的 Edge 或 Chromium 路径。CI 单独安装浏览器测试依赖，工作台运行时仅使用本机浏览器和项目工具链。
