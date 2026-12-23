# 本地验收记录

验证环境为 Windows，使用 Node.js 24.24.0、Python 3.14.11 和 OpenSpec 1.12.0。

| 场景 | 实测结果 |
| --- | --- |
| 仓库清单 | 在含中文和空格的临时目录识别三个平级 Git 仓库，并单独识别真实 Git worktree。 |
| 接入和契约 | 对三个仓库分别执行本地及项目接入的预览与应用。跟踪各仓身份后，投影显示共享工作区及三个独立单元。OpenAPI 发布版本被正确读出，消费者的声明范围接受该版本。 |
| 只读操作 | 比较联邦投影、联邦状态、接入校验及诊断前后各仓目录和文件字节，结果一致。 |
| 修复和卸载 | 修改一个 Kit 文件，诊断报告漂移。应用修复后原始字节恢复并写入校验通过的回执。保留项目事实的卸载移除 Kit 资源并写入回执，项目身份和其他仓库的安装保持原样。 |
| 历史治理 | `workspace-federation-refactor` 在当前路径显示 OpenSpec 任务 22/22。HEK 归档门禁继续报告缺失的治理材料、审批、审查、同步与归档证据。 |
| 结构检查 | OpenSpec 严格校验、设计检查、仓库上下文、变更登记和原生入口检查通过。 |
| 全量验证 | `npm run verify` 退出码为 0，56 项 Node.js 测试和 216 项 Python 测试全部通过。npm 打包安装、Engineering Skill 检查及 OpenSpec 原生生命周期冒烟测试通过。 |

## 浏览器工作台复验

- 更新后的 `npm run verify` 退出码为 0。57 项 Node.js 测试、216 项 Python 测试及 Skill / OpenSpec 冒烟测试通过。安装包用例随后加入实际启动页面和 npm 卸载断言，针对性复测通过。
- `node --test tests/test_workbench.js tests/test_package.js` 通过。隔离 npm 包安装后能运行 `hek ui serve`、加载页面，并通过 npm 卸载。接口测试覆盖同源会话、仓外拒绝、计划确认、过期计划和只读回执。
- `npm run test:browser` 在 Windows Edge 无界面模式通过。覆盖仓库和环境页面、批量接入、停止剩余任务、重载后继续处理、回执查看，以及独立显示已完成的 OpenSpec 任务和阻断的 HEK 门禁、补救提示与证据清单。移动宽度下无页面级横向溢出。
- `check_phase.py` 实测本变更通过 `EXECUTE`。历史联邦变更补录需求反思、上下文、影响分析和设计结构后通过 `SPEC`，归档仍需真实审批、审查、同步和归档证据。

Linux、macOS 以及 Chromium 浏览器作业已列入 CI，等待对应 Runner 实跑。公开发行仍需发布者确认、签名和更新验收。
