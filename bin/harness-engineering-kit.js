#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const readline = require('node:readline');
const { spawnSync } = require('node:child_process');

const packageRoot = path.resolve(__dirname, '..');
const metadata = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));

const AGENTS = [
  { id: 'claude', label: 'Claude Code', command: 'claude', kind: 'terminal' },
  { id: 'codex', label: 'Codex', command: 'codex', kind: 'terminal' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', kind: 'terminal' },
  { id: 'cursor', label: 'Cursor', command: 'cursor', kind: 'desktop' },
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', kind: 'terminal' },
  { id: 'workbuddy', label: 'WorkBuddy', aliases: ['work-buddy'], command: null, kind: 'manual' },
  { id: 'trae-work', label: 'Trae Work', aliases: ['trae', 'trae work'], command: null, kind: 'manual' },
];

// Installed layout. The authoritative definition is scripts/layout.py, which the
// Python side uses; these mirror the few paths the CLI itself names.
const LAYOUT = {
  root: '.hek',
  policy: '.hek/project/agent-policy.yaml',
  contextIndex: '.hek/context/ai.json',
  uninstallReceipt: '.hek/state/uninstall.json',
  repairReceipt: '.hek/state/repair.json',
};

const DEFAULT_AGENT_PROMPT = `直接按用户语言理解并回答，不做中英中转译。读取当前项目的 AGENTS.md 或 CLAUDE.md 及 ${LAYOUT.policy}，完成 Harness Engineering Kit 初始化。`;

const AGENT_PROMPT_PREFIX = [
  '任务：完成 Harness Engineering Kit 初始化或增量升级',
  '语言：直接按用户语言理解并同语回答，不做中英中转译',
  `上下文：读取项目事实（AGENTS.md/CLAUDE.md、${LAYOUT.contextIndex}、路径 AI.md、项目配置），只加载当前任务需要的事实`,
  '流程：先执行只读计划，获批后应用并检查',
  '约束：保留现有配置和旧入口；不臆造技术栈、命令、路径或权限；Tier 是本次目标范围，升级须同步全部 Tier 1 核心资源',
  '异常：存在影响结果的歧义、事实冲突或缺少授权时，停止有后果的操作，说明依据并请求确认',
  '输出：仅报告创建/更新/保留文件、检查结果和待决事项，不复述输入',
].join('；');

const TIER_CHOICES = [
  { value: '2', label: '完整接入（Tier 2，默认）', hint: '核心控制面 + Fitness 门禁 + 经验记忆' },
  { value: '1', label: '轻量接入（Tier 1）', hint: '仅核心控制面' },
];

const KEY_HINT = '（↑/↓ 移动，Enter 确认，Ctrl+C 取消）';
const VALUE_OPTIONS = new Set([
  '--agent', '--prompt', '--project-root', '--source-root', '--tier',
  '--root', '--depth', '--contract', '--unit', '--path', '--session-root', '--unit-id',
  '--workspace-id', '--unit-kind', '--repo-url', '--plan-id', '--change', '--phase',
]);

const WORKSPACE_COMMANDS = new Set(['discover', 'verify', 'route', 'context', 'exec', 'guard', 'compat', 'graph', 'run', 'pin', 'status']);

function usage() {
  return `Harness Engineering Kit ${metadata.version}

Usage:
  harness-engineering-kit init [options]    Plan, confirm, install, and check
  harness-engineering-kit uninstall [options] Remove an installed Harness control plane
  harness-engineering-kit plan [options]    Print a read-only JSON plan
  harness-engineering-kit check [options]   Run deterministic checks
  harness-engineering-kit doctor [options]  Diagnose the install and environment (read-only)
  harness-engineering-kit repair [options]  Diagnose and self-repair the install and environment
  harness-engineering-kit handoff [options] Generate a prompt for a desktop Agent without CLI
  harness-engineering-kit agents [options]  List supported AI agents
  harness-engineering-kit ui <operation>   Versioned JSON interface for local clients
  harness-engineering-kit ui serve         Start the local browser workbench

Workspace federation:
  harness-engineering-kit workspace discover [--root <dir>]... [--depth N] [--refresh] [--json]
  harness-engineering-kit workspace verify [--root <dir>]... [--json]
  harness-engineering-kit workspace route [--root <dir>]... [--agent <name>] [--write] [--force] [--json]
  harness-engineering-kit workspace context <path> [--json]
  harness-engineering-kit workspace exec <unit> -- <cmd...>
  harness-engineering-kit workspace guard --path <path> [--session-root <dir>] [--json]
  harness-engineering-kit workspace compat --contract <id> [--json]
  harness-engineering-kit workspace graph [--json]
  harness-engineering-kit workspace run <unit>|all <fast_test|test|build|fitness>
  harness-engineering-kit workspace pin [--version X] [--json]
  harness-engineering-kit workspace status [--root <dir>]... [--json]

Options:
  --project-root <path>  Target project (default: current Git root/current directory)
  --project             Accepted for compatibility; init always uses project mode
  --all                 With init, select all Git repositories directly under the workspace directory
                         and generate workspace-root routing docs alongside each unit
  --source-root <path>   Kit source (default: installed package)
  --tier <1|2>           Install scope: 1 = lightweight, 2 = full (default: 2)
  --unit-id <id>         Draft .hek/project/identity.yaml for one repository; in
                         multi-repo init repeat as --unit-id <repo>=<id>
  --workspace-id <id>    Shared workspace identity for --unit-id
  --unit-kind <kind>     Kind of the selected workspace unit; repeat as
                         --unit-kind <repo>=<kind> to vary per repository
  --repo-url <url>       Canonical Git URL of the selected workspace unit; repeat
                         as --repo-url <repo>=<url> to vary per repository
  --plan-id <id>         Apply only if the preview still matches
  --read-only           Suppress writes from check or workspace discover
  --root <path>          Workspace root for a workspace subcommand; repeat to combine roots
  --yes                  Apply init or repair without an interactive confirmation
  --apply                Apply init without an interactive confirmation
  --plan                 Make init or repair read-only
  --no-check             Skip the post-init check
  --agent <name>         Agent to open, hand off, and target for initialization (claude, codex, opencode, cursor, gemini, workbuddy, trae-work)
  --open                 Open the selected agent in non-interactive mode
  --no-open              Do not open an agent after init
  --direct               Run the deterministic installer; --agent and HEK_AGENT are ignored
  --prompt <text>        Initial prompt sent to a terminal agent
  --list-agents          List supported agents and installation status
  --keep-project-facts   With uninstall, keep root adapters, the context index,
                         policy, profile, and OpenSpec config
  --git-add              With init, stage newly created root entry files
                         (CLAUDE.md/AGENTS.md/GEMINI.md) using git add; never commits
  --force                With multi-repo init or workspace route, overwrite
                         existing workspace-root routing files not managed by hek
  --json                 Machine-readable output: never opens an agent and never prompts;
                         without --yes init prints the plan and exits 2; with --yes it
                         applies, checks, and prints a JSON receipt per target
  -h, --help             Show this help
  -v, --version          Show the version

The init command never deletes legacy files or overwrites existing project facts.
Interactive init offers a repository checklist in multi-repository workspaces,
offers a choice of installation tier, and asks whether newly created root entry
files should be staged with git add. Project mode installs the repository control plane.
Set HARNESS_PYTHON to select a Python executable explicitly.

The uninstall command is a read-only plan until confirmed: it removes only the
Harness assets recorded by the onboarding receipt, keeps files that were
project-owned or edited after install, prunes directories that become empty, and
writes ${LAYOUT.uninstallReceipt}. Use --keep-project-facts to also retain
root adapters and project configuration, --yes to apply without prompting, and
--json for a machine-readable plan or receipt.

The repair command covers a broken conversation-time environment: an engineering
Skill that is missing or stale, an unusable Python runtime or control script, and
an incomplete or drifted Harness control plane. It is a read-only diagnosis until
confirmed with --yes (or --apply), restores only canonical Kit resources, never
rewrites existing project facts, never installs interpreters or packages, and
never writes outside the project root. doctor is the read-only equivalent. Use
--agent <name> to select the Agent whose project-local Skill is repaired, and
--json for a machine-readable diagnosis or receipt (repair.json).
`;
}

const REPEATED_IDENTITY_OPTIONS = {
  '--unit-id': 'unitIds',
  '--unit-kind': 'unitKinds',
  '--repo-url': 'repoUrls',
};

function applyOption(result, name, value) {
  if (!value || value.startsWith('-')) throw new Error(`${name} requires a value`);
  if (name === '--tier' && !['1', '2'].includes(value)) throw new Error('--tier must be 1 or 2');
  if (name === '--depth' && !/^\d+$/.test(value)) throw new Error('--depth must be a positive integer');
  const optionName = name.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  if (name === '--root') {
    // `--root` accumulates: repeated flags select several roots, and a later
    // flag must never silently drop an earlier one.
    result.options.root = [...(result.options.root || []), value];
    return;
  }
  const repeated = REPEATED_IDENTITY_OPTIONS[name];
  if (repeated) {
    result.options[repeated] = [...(result.options[repeated] || []), value];
  }
  // Keep the singular alias for the `hek ui` adapter, which forwards one
  // identity per selected repository.
  result.options[optionName] = value;
}

function parseArgs(argv, result = { command: null, options: {} }) {
  const args = [...argv];
  while (args.length) {
    const token = args.shift();
    if (token === '--') {
      result.options.rest = [...args];
      break;
    }
    if (!result.command && !token.startsWith('-')) {
      result.command = token;
      continue;
    }
    if (token.startsWith('--') && token.includes('=')) {
      const separator = token.indexOf('=');
      const name = token.slice(0, separator);
      if (name === '--version' && result.command === 'workspace' && result.options.subcommand === 'pin') {
        applyOption(result, '--pin-version', token.slice(separator + 1));
      } else {
        if (!VALUE_OPTIONS.has(name)) throw new Error(`unknown option: ${token}`);
        applyOption(result, name, token.slice(separator + 1));
      }
      continue;
    }
    if (token === '-h' || token === '--help') result.options.help = true;
    else if (token === '--version' && result.command === 'workspace' && result.options.subcommand === 'pin') {
      applyOption(result, '--pin-version', args.shift());
    } else if (token === '-v' || token === '--version') result.options.version = true;
    else if (token === '--json') result.options.json = true;
    else if (token === '--yes') result.options.yes = true;
    else if (token === '--apply') result.options.apply = true;
    else if (token === '--plan') result.options.plan = true;
    else if (token === '--read-only') result.options.readOnly = true;
    else if (token === '--project') result.options.project = true;
    else if (token === '--no-check') result.options.noCheck = true;
    else if (token === '--open') result.options.open = true;
    else if (token === '--no-open') result.options.noOpen = true;
    else if (token === '--direct') result.options.direct = true;
    else if (token === '--list-agents') result.options.listAgents = true;
    else if (token === '--keep-project-facts') result.options.keepProjectFacts = true;
    else if (token === '--git-add') result.options.gitAdd = true;
    else if (token === '--refresh') result.options.refresh = true;
    else if (token === '--write') result.options.write = true;
    else if (token === '--force') result.options.force = true;
    else if (token === '--all') result.options.all = true;
    else if (token === '--stdin') result.options.stdin = true;
    else if (VALUE_OPTIONS.has(token)) {
      applyOption(result, token, args.shift());
    } else if (['workspace', 'ui'].includes(result.command) && !token.startsWith('-')) {
      if (!result.options.subcommand) result.options.subcommand = token;
      else result.options.positionals = [...(result.options.positionals || []), token];
    } else {
      throw new Error(`unknown option: ${token}`);
    }
  }
  return result;
}

function commandAvailable(command) {
  if (!command) return false;
  const probe = process.platform === 'win32'
    ? spawnSync('where.exe', [command], { stdio: 'ignore', windowsHide: true, timeout: 5000 })
    : spawnSync('/bin/sh', ['-c', 'command -v "$1" >/dev/null 2>&1', 'hek', command], { stdio: 'ignore' });
  return probe.status === 0;
}

function availableAgents() {
  return AGENTS.map((agent) => ({
    ...agent,
    installed: agent.kind === 'manual' ? false : commandAvailable(agent.command),
    available: agent.kind === 'manual' || commandAvailable(agent.command),
  }));
}

function printAgents(asJson = false) {
  const agents = availableAgents();
  if (asJson) {
    console.log(JSON.stringify(agents, null, 2));
    return agents;
  }
  console.log('可用的 AI Agent：');
  agents.forEach((agent, index) => {
    const status = agent.kind === 'manual'
      ? '✓ 手动交接'
      : (agent.installed ? '✓ 已安装' : '— 未找到命令');
    console.log(`  ${index + 1}. ${agent.label} (${agent.id}) ${status}`);
  });
  return agents;
}

function findAgent(value) {
  if (!value) return null;
  const normalized = String(value).toLowerCase().trim().replace(/[\s_]+/g, '-');
  return AGENTS.find((agent) => {
    const names = [agent.id, agent.command, ...(agent.aliases || [])]
      .filter(Boolean)
      .map((name) => String(name).toLowerCase().trim().replace(/[\s_]+/g, '-'));
    return names.includes(normalized);
  }) || null;
}

function agentWillOpen(options) {
  if (options.noOpen) return false;
  return Boolean(options.open) || (process.stdin.isTTY && process.stdout.isTTY);
}

function selectWithArrows(title, items, defaultIndex = 0, options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const multiple = options.multiple;
  const initiallyChecked = multiple ? (options.initialChecked ?? items) : [];
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.resolve(multiple ? items.filter((item) => initiallyChecked.includes(item)) : items[defaultIndex]);
  }
  const colored = !process.env.NO_COLOR;
  const accent = (text) => (colored ? `\x1b[36m${text}\x1b[0m` : text);
  const dim = (text) => (colored ? `\x1b[2m${text}\x1b[0m` : text);
  const wasRaw = Boolean(input.isRaw);
  return new Promise((resolve) => {
    let index = Math.min(Math.max(defaultIndex, 0), items.length - 1);
    let first = 0;
    const rows = Math.min(items.length, Math.max(1, (output.rows || 24) - 2));
    const checked = multiple ? new Set(initiallyChecked) : null;
    const paint = () => {
      items.slice(first, first + rows).forEach((item, i) => {
        const selected = first + i === index;
        const pointer = selected ? `${accent('❯')} ` : '  ';
        const checkbox = multiple ? (checked.has(item) ? '[x] ' : '[ ] ') : '';
        const label = selected ? accent(item.label) : item.label;
        const hint = item.hint ? `  ${dim(item.hint)}` : '';
        output.write(`${pointer}${checkbox}${label}${hint}\n`);
      });
    };
    const repaint = () => {
      output.write(`\x1b[${rows}A\x1b[J`);
      paint();
    };
    const release = () => {
      input.setRawMode(wasRaw);
      input.removeListener('keypress', onKeypress);
      output.write(`\x1b[${rows}A\x1b[J\x1b[?25h`);
    };
    const onKeypress = (_, key) => {
      if (!key) return;
      if (key.ctrl && key.name === 'c') {
        release();
        output.write('\n');
        process.exit(130);
      }
      if (key.name === 'up' && index > 0) index -= 1;
      else if (key.name === 'down' && index < items.length - 1) index += 1;
      else if (multiple && key.name === 'space') {
        const item = items[index];
        if (checked.has(item)) checked.delete(item);
        else checked.add(item);
      } else if (multiple && key.name === 'a' && !key.ctrl && !key.meta) {
        if (checked.size === items.length) checked.clear();
        else items.forEach((item) => checked.add(item));
      } else if (key.name === 'enter' || key.name === 'return') {
        release();
        return resolve(multiple ? items.filter((item) => checked.has(item)) : items[index]);
      } else return;
      first = Math.min(first, index);
      first = Math.max(first, index - rows + 1);
      repaint();
    };
    readline.emitKeypressEvents(input);
    input.setRawMode(true);
    input.on('keypress', onKeypress);
    const hint = multiple ? '（↑/↓ 移动，空格切换，A 全选/清空，Enter 确认，Ctrl+C 取消）' : KEY_HINT;
    output.write(`\x1b[?25l${title}${dim(hint)}\n`);
    paint();
  });
}

function agentMenuItems(agents) {
  return [
    ...agents.filter((agent) => agent.installed || agent.kind === 'manual').map((agent) => ({
      value: agent,
      label: agent.label,
      hint: agent.kind === 'manual' ? '手动交接' : (agent.kind === 'desktop' ? '桌面端' : 'CLI'),
    })),
    { value: null, label: '跳过 Agent，使用确定性安装', hint: '直接由 hek 执行计划与检查' },
  ];
}

async function selectTier() {
  const choice = await selectWithArrows('选择安装范围', TIER_CHOICES);
  console.log(`✓ 安装范围: ${choice.label}`);
  return choice.value;
}

async function selectGitAdd() {
  const items = [{
    value: true,
    label: '将 HEK 新建的根入口文件（含 CLAUDE.md）加入 Git 暂存区（执行 git add，不提交）',
  }];
  const selected = await selectWithArrows(
    '是否将新建的根入口文件上报至 Git？',
    items,
    0,
    { multiple: true, initialChecked: [] },
  );
  const choice = selected.length > 0;
  console.log(choice ? '✓ 将执行 git add（不提交）' : '✓ 不执行 Git 操作');
  return choice;
}

async function selectAgent(options) {
  const requested = options.agent || process.env.HEK_AGENT;
  if (requested) {
    const agent = findAgent(requested);
    if (!agent) throw new Error(`不支持的 AI Agent: ${requested}。使用 --list-agents 查看选项。`);
    if (agent.kind !== 'manual' && agentWillOpen(options) && !commandAvailable(agent.command)) {
      throw new Error(`${agent.label} 命令未找到。请先安装它，或使用 --no-open 完成初始化。`);
    }
    return agent;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  const agents = availableAgents();
  if (!agents.some((agent) => agent.installed || agent.kind === 'manual')) {
    console.log('未检测到已安装的 AI Agent，进入确定性安装流程（安装后可重新运行 hek init）。');
    return null;
  }
  const items = agentMenuItems(agents);
  const choice = await selectWithArrows('选择要打开的 AI Agent', items);
  if (!choice.value) {
    console.log('✓ 已跳过 Agent，使用确定性安装。');
    return null;
  }
  console.log(`✓ 已选择 Agent: ${choice.value.label}`);
  return choice.value;
}

function windowsArgument(value) {
  let escaped = '';
  for (const char of String(value)) {
    if (char === '"') escaped += '\\"';
    else if (char === '\\') escaped += '\\\\';
    else escaped += char;
  }
  return `"${escaped}"`;
}

function agentArguments(agent, projectRoot, prompt) {
  if (agent.kind === 'desktop') return [projectRoot];
  if (agent.id === 'opencode') return ['run', prompt];
  return [prompt];
}

function openAgent(agent, projectRoot, prompt) {
  if (!agent) return 0;
  let text = prompt || DEFAULT_AGENT_PROMPT;
  if (agent.kind === 'manual') {
    console.log(`\n${agent.label} 手动交接`);
    console.log(`${agent.label} 不提供可调用 CLI。`);
    console.log(`请在 ${agent.label} 中打开项目：${projectRoot}`);
    console.log('复制下面的提示词发送给 Agent：');
    console.log(text);
    console.log('Agent 必须先执行只读 plan，得到确认后再 apply 和 check。\n');
    return 0;
  }
  if (process.platform === 'win32') {
    // cmd.exe treats newlines as command separators; keep the argument single-line.
    text = String(text).replace(/\r?\n/g, ' ');
  }
  const args = agentArguments(agent, projectRoot, text);
  console.log(`正在打开 ${agent.label}…`);
  let child;
  if (process.platform === 'win32') {
    const command = [agent.command, ...args].map(windowsArgument).join(' ');
    child = spawnSync(command, { cwd: projectRoot, stdio: 'inherit', shell: true });
  } else {
    child = spawnSync(agent.command, args, { cwd: projectRoot, stdio: 'inherit' });
  }
  if (child.error) {
    console.error(`无法打开 ${agent.label}: ${child.error.message}`);
    return 2;
  }
  return child.status ?? (child.signal === 'SIGINT' ? 130 : 2);
}

function findPython() {
  const configured = process.env.HARNESS_PYTHON;
  const candidates = configured
    ? [[configured, []]]
    : [
        ['python3', []],
        ['python', []],
        ...(process.platform === 'win32' ? [['py', ['-3']]] : []),
      ];
  for (const [command, prefix] of candidates) {
    const probe = spawnSync(command, [...prefix, '--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const match = /\bPython\s+(\d+)\.(\d+)\.(\d+)/.exec(`${probe.stdout || ''}\n${probe.stderr || ''}`);
    if (!probe.error && probe.status === 0 && match && (Number(match[1]) > 3 || (match[1] === '3' && Number(match[2]) >= 9))) {
      return { command, args: prefix, version: match.slice(1).join('.') };
    }
  }
  throw new Error('Python 3 is required (3.9+). Install Python 3 or set HARNESS_PYTHON to its executable path.');
}

function pythonCommand() {
  try {
    const interpreter = findPython();
    return [interpreter.command, ...interpreter.args].join(' ');
  } catch (_) {
    return 'python3';
  }
}

function buildAgentPrompt(projectRoot, options) {
  const sourceRoot = path.resolve(options.sourceRoot || packageRoot);
  const tier = options.tier || '2';
  const agent = options.agent ? findAgent(options.agent) : null;
  const agentOption = agent ? ` --agent ${agent.id}` : '';
  const approval = options.yes || options.apply ? '已预授权' : '计划后待确认';
  const target = agent ? `${agent.id}（仅该 Agent 原生入口与 Skill）` : '全部兼容入口与 Skill';
  const command = `${pythonCommand()} "${path.join(sourceRoot, 'scripts', 'onboard.py')}" --project-root "${projectRoot}" --source-root "${sourceRoot}" --tier ${tier}${agentOption} --plan --json`;
  // Keep the prompt single-line: Windows passes it through cmd.exe, where a
  // newline would split the command and truncate the onboarding contract.
  return options.prompt || `${AGENT_PROMPT_PREFIX}；参数：范围=Tier ${tier}（${tier === '1' ? '轻量接入' : '完整接入'}），目标=${target}，授权=${approval}；计划命令：${command}；获批后将 --plan 依次替换为 --apply、--check。`;
}

function handoffPayload(projectRoot, options, plan) {
  const agent = findAgent(options.agent || 'workbuddy');
  if (!agent) throw new Error(`不支持的 AI Agent: ${options.agent}`);
  return {
    schema_version: 1,
    agent: { id: agent.id, label: agent.label, kind: agent.kind, transport: agent.kind === 'manual' ? 'manual-copy' : agent.kind },
    project_root: projectRoot,
    source_root: path.resolve(options.sourceRoot || packageRoot),
    prompt: buildAgentPrompt(projectRoot, options),
    plan,
    instructions: agent.kind === 'manual'
      ? ['在桌面 Agent 中打开 project_root', '复制 prompt 发送给 Agent', '确认只读 plan 后才允许 apply']
      : ['使用 init --agent <id> --open 交给 CLI Agent 执行'],
  };
}

function runHandoff(options) {
  const planned = invoke('plan', { ...options, json: true, forwardAgent: true }, true);
  if (planned.status !== 0) {
    process.stdout.write(planned.stdout || '');
    process.stderr.write(planned.stderr || '');
    return planned.status || 2;
  }
  const plan = parsePlan(planned.stdout);
  if (!plan) {
    console.error('无法解析 onboarding plan，无法生成 Agent handoff。');
    return 2;
  }
  const projectRoot = plan && plan.project_root
    ? plan.project_root
    : (options.projectRoot ? path.resolve(options.projectRoot) : process.cwd());
  const payload = handoffPayload(projectRoot, options, plan);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    console.log(`Agent handoff: ${payload.agent.label} (${payload.agent.transport})`);
    console.log(`项目: ${payload.project_root}`);
    console.log(`计划状态: ${payload.plan.status} | 版本: ${payload.plan.installed_version} → ${payload.plan.source_version}（${payload.plan.version_relation}）`);
    console.log('\n--- 可复制提示词 ---\n');
    console.log(payload.prompt);
    console.log('\n--- 操作 ---');
    payload.instructions.forEach((instruction, index) => console.log(`${index + 1}. ${instruction}`));
  }
  return 0;
}

function baseArgs(options) {
  const args = [];
  if (options.projectRoot) args.push('--project-root', path.resolve(options.projectRoot));
  args.push('--source-root', path.resolve(options.sourceRoot || packageRoot));
  const selectedAgent = options.agent || process.env.HEK_AGENT;
  if (!options.direct && selectedAgent && (options.forwardAgent || !options.json)) {
    const agent = findAgent(selectedAgent);
    if (agent) args.push('--agent', agent.id);
  }
  if (options.tier) args.push('--tier', options.tier);
  if (options.unitId) args.push('--unit-id', options.unitId);
  if (options.workspaceId) args.push('--workspace-id', options.workspaceId);
  if (options.unitKind) args.push('--unit-kind', options.unitKind);
  if (options.repoUrl) args.push('--repo-url', options.repoUrl);
  if (options.planId) args.push('--plan-id', options.planId);
  if (options.readOnly) args.push('--read-only');
  if (options.uninstall) args.push('--uninstall');
  if (options.keepProjectFacts) args.push('--keep-project-facts');
  if (options.gitAdd) args.push('--git-add');
  if (options.json) args.push('--json');
  return args;
}

// Workspace subcommands. The Python entry point stays the single source of
// logic; this wrapper only shapes argv and forwards the exit code.
function workspaceArgs(options) {
  const subcommand = options.subcommand;
  if (!WORKSPACE_COMMANDS.has(subcommand)) {
    throw new Error(`workspace requires one of ${[...WORKSPACE_COMMANDS].join(', ')}`);
  }
  const args = [subcommand];
  const roots = options.root || [];
  const positionals = options.positionals || [];
  const common = () => {
    roots.forEach((root) => args.push('--root', path.resolve(root)));
    if (options.depth) args.push('--depth', String(options.depth));
  };
  if (subcommand !== 'context' && subcommand !== 'guard') common();
  if (options.json) args.push('--json');
  if (subcommand === 'discover' && options.refresh) args.push('--refresh');
  if (subcommand === 'discover' && options.readOnly) args.push('--read-only');
  if (subcommand === 'route') {
    if (options.agent) args.push('--agent', options.agent);
    if (options.write) args.push('--write');
    if (options.force) args.push('--force');
  }
  if (subcommand === 'context') {
    if (!positionals.length) throw new Error('workspace context requires a <path>');
    args.push(positionals[0]);
  }
  if (subcommand === 'exec') {
    if (!positionals.length) throw new Error('workspace exec requires a <unit>');
    args.push(positionals[0], '--');
    if (!Array.isArray(options.rest) || !options.rest.length) {
      throw new Error('workspace exec requires `-- <cmd...>`');
    }
    args.push(...options.rest);
  }
  if (subcommand === 'guard') {
    if (options.stdin) args.push('--stdin');
    else if (options.path) args.push('--path', path.resolve(options.path));
    else throw new Error('workspace guard requires --path <path> or --stdin');
    if (options.sessionRoot) args.push('--session-root', path.resolve(options.sessionRoot));
  }
  if (subcommand === 'compat') {
    if (options.all) args.push('--all');
    else if (options.contract) args.push('--contract', options.contract);
    else throw new Error('workspace compat requires --contract <id> or --all');
  }
  if (subcommand === 'run') {
    if (positionals.length < 2) throw new Error('workspace run requires <unit>|all and a stage');
    args.push(positionals[0], positionals[1]);
  }
  if (subcommand === 'pin' && options.pinVersion) args.push('--version', options.pinVersion);
  return args;
}

function runWorkspace(options) {
  const interpreter = findPython();
  const script = path.join(path.resolve(options.sourceRoot || packageRoot), 'scripts', 'workspace_ctl.py');
  if (!fs.existsSync(script) || !fs.statSync(script).isFile()) {
    throw new Error(`Harness source is missing scripts/workspace_ctl.py: ${path.dirname(script)}`);
  }
  const completed = spawnSync(interpreter.command, [...interpreter.args, script, ...workspaceArgs(options)], {
    cwd: path.resolve(options.projectRoot || process.cwd()),
    encoding: 'utf8',
    stdio: 'inherit',
    env: {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONDONTWRITEBYTECODE: '1',
      ...(options.sessionRoot ? { HEK_SESSION_ROOT: path.resolve(options.sessionRoot) } : {}),
    },
  });
  if (completed.error) throw completed.error;
  return typeof completed.status === 'number' ? completed.status : 2;
}

function invokeWorkspaceScript(args, options = {}, capture = false) {
  const interpreter = findPython();
  const sourceRoot = path.resolve(options.sourceRoot || packageRoot);
  const script = path.join(sourceRoot, 'scripts', 'workspace_ctl.py');
  if (!fs.existsSync(script) || !fs.statSync(script).isFile()) {
    throw new Error(`Harness source is missing scripts/workspace_ctl.py: ${path.dirname(script)}`);
  }
  const completed = spawnSync(interpreter.command, [...interpreter.args, script, ...args], {
    cwd: path.resolve(options.cwd || options.projectRoot || process.cwd()),
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
  });
  if (completed.error) throw completed.error;
  return completed;
}

function invoke(modes, options, capture = false) {
  const modeList = Array.isArray(modes) ? modes : [modes];
  const interpreter = findPython();
  const script = path.join(path.resolve(options.sourceRoot || packageRoot), 'scripts', 'onboard.py');
  if (!fs.existsSync(script) || !fs.statSync(script).isFile()) throw new Error(`Harness source is missing scripts/onboard.py: ${path.dirname(script)}`);
  const args = [...interpreter.args, script, ...baseArgs(options), ...modeList.map((mode) => `--${mode}`)];
  const completed = spawnSync(interpreter.command, args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
  });
  if (completed.error) throw completed.error;
  return completed;
}

function repairArgs(mode, options) {
  const args = ['--source-root', path.resolve(options.sourceRoot || packageRoot), `--${mode}`];
  if (options.projectRoot) args.unshift('--project-root', path.resolve(options.projectRoot));
  const selectedAgent = options.agent || process.env.HEK_AGENT;
  if (selectedAgent) {
    const agent = findAgent(selectedAgent);
    if (!agent) throw new Error(`不支持的 AI Agent: ${selectedAgent}`);
    args.push('--agent', agent.id);
  }
  if (options.tier) args.push('--tier', options.tier);
  if (options.planId) args.push('--plan-id', options.planId);
  if (options.json) args.push('--json');
  return args;
}

function invokeRepair(mode, options, capture = false) {
  const interpreter = findPython();
  const script = path.join(path.resolve(options.sourceRoot || packageRoot), 'scripts', 'repair.py');
  if (!fs.existsSync(script) || !fs.statSync(script).isFile()) {
    throw new Error(`Harness source is missing scripts/repair.py: ${path.dirname(script)}`);
  }
  const completed = spawnSync(interpreter.command, [...interpreter.args, script, ...repairArgs(mode, options)], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
  });
  if (completed.error) throw completed.error;
  return completed;
}

function parsePlan(output) {
  try {
    return JSON.parse(output);
  } catch (_) {
    return null;
  }
}

function summarizePlan(output) {
  const plan = parsePlan(output);
  if (!plan) {
    process.stdout.write(output);
    return null;
  }
  const counts = plan.actions.reduce((all, action) => {
    all[action.kind] = (all[action.kind] || 0) + 1;
    return all;
  }, {});
  const actions = Object.entries(counts).map(([kind, count]) => `${kind}=${count}`).join(', ');
  console.log(`状态: ${plan.status} | Tier ${plan.tier} | 项目: ${plan.project_root}`);
  console.log(`版本: ${plan.installed_version} → ${plan.source_version}（${plan.version_relation}）`);
  if (plan.migration_manifest_errors && plan.migration_manifest_errors.length) {
    console.log(`迁移清单错误: ${plan.migration_manifest_errors.join('；')}`);
  }
  console.log(`计划: ${actions || '无动作'}`);
  if (plan.git_add) console.log('Git: 新建的根入口文件将执行 git add（不提交）');
  if (plan.identity_relation === 'drift') {
    const drift = plan.content_drift || {};
    const differing = [...(drift.missing || []), ...(drift.modified || [])];
    console.log(`一致性: ${plan.identity_relation}（已记录 ${String(plan.installed_fingerprint).slice(0, 12)} / Kit ${String(plan.source_fingerprint).slice(0, 12)}）`);
    if (differing.length) {
      const shown = differing.slice(0, 5).join(', ');
      console.log(`  内容不一致: ${shown}${differing.length > 5 ? ` (+${differing.length - 5})` : ''}`);
    }
  } else if (plan.identity_relation === 'unknown' && plan.status !== 'fresh') {
    console.log('一致性: unknown（未记录安装时的 Kit 内容，下次 apply 会记录）');
  }
  if (plan.migration_required) {
    const moves = plan.actions.filter((action) => action.kind === 'move' || action.kind === 'move-tree').length;
    const removals = plan.actions.filter((action) => action.kind === 'remove').length;
    console.log(`布局迁移: 本工程仍使用 0.6 之前的布局，本次将搬移 ${moves} 项、删除 ${removals} 项`);
    console.log('  搬移会保留项目自有内容，目标已存在时不会被覆盖；删除项已在计划中逐条列出');
  }
  if (plan.release_migrations && plan.release_migrations.length) {
    console.log(`发布迁移: ${plan.release_migrations.length} 项，需按清单人工确认`);
  }
  if (plan.legacy_markers && plan.legacy_markers.length) {
    console.log(`保留旧入口: ${plan.legacy_markers.join(', ')}`);
  }
  return plan;
}

function askForConfirmation(prompt = '按 y 应用以上计划，其他键取消: ') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return Promise.resolve(false);
  const interfaceHandle = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    interfaceHandle.question(prompt, (answer) => {
      interfaceHandle.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

function printPlaceholderHint(output) {
  if (/placeholder|占位/.test(output || '')) {
    console.error('全新安装的占位符需由 Agent 或人工按项目事实填写后再通过检查；填写后重新运行 hek check。');
  }
}

function printIdentityHint(output) {
  if (/kit content drift|kit identity missing/.test(output || '')) {
    console.error('Kit 内容与安装记录不一致：版本号相同不代表内容一致。请用目标 Kit 重新运行 `hek init --project --apply`，让安装与记录重新对齐。');
  }
}

async function selectInitProjects(options, interactive) {
  if (options.projectRoot) {
    if (options.all) throw new Error('init --all 与 --project-root 不能同时使用。');
    return { projectRoot: path.resolve(options.projectRoot), projects: null };
  }
  if (!options.all && (!interactive || options.json)) return { projects: null };
  const listed = invoke('list-init-projects', {}, true);
  if (listed.status !== 0) throw new Error(listed.stderr.trim() || '无法读取工作区仓库。');
  const { project_root: projectRoot, projects } = JSON.parse(listed.stdout);
  if (options.all) {
    if (!projects.length) throw new Error('请在包含 Git 仓库的工作区目录中运行 hek init --all。');
    return { projects, workspaceRoot: projectRoot };
  }
  if (projects.length < 2) return { projectRoot: projects[0]?.path || projectRoot, projects: null };
  if (!interactive || options.json) throw new Error('检测到多个 Git 仓库，请在终端中选择，或为批量任务指定 --all。');
  const items = projects.map((project) => ({
    value: project,
    label: path.basename(project.path),
    hint: project.installed ? `已安装 HEK ${project.version || '（版本未知）'}` : '未安装',
  }));
  const selected = await selectWithArrows('选择要初始化的 Git 仓库（默认全选）', items, 0, { multiple: true });
  if (selected.length) console.log(`✓ 已选择 ${selected.length} 个仓库：${selected.map((item) => item.label).join('、')}`);
  return { projects: selected.map((item) => item.value), workspaceRoot: projectRoot };
}

const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

function normalizedSlug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function derivedId(baseName, prefix) {
  const slug = normalizedSlug(baseName);
  if (WORKSPACE_ID_PATTERN.test(slug)) return slug;
  const digest = crypto.createHash('sha256').update(String(baseName)).digest('hex').slice(0, 8);
  return `${prefix}-${digest}`;
}

function defaultUnitId(projectPath) {
  return derivedId(path.basename(path.resolve(projectPath)), 'unit');
}

function defaultUnitKind(projectPath) {
  const resolved = path.resolve(projectPath);
  if (
    fs.existsSync(path.join(resolved, 'pom.xml'))
    || fs.existsSync(path.join(resolved, 'build.gradle'))
    || fs.existsSync(path.join(resolved, 'build.gradle.kts'))
  ) return 'backend';
  if (fs.existsSync(path.join(resolved, 'package.json'))) return 'frontend';
  if (fs.existsSync(path.join(resolved, 'pyproject.toml'))) return 'library';
  return 'backend';
}

function defaultWorkspaceId(workspaceRoot) {
  return derivedId(path.basename(path.resolve(workspaceRoot)), 'workspace');
}

// Resolve identity flags for all selected targets. Single-repo init accepts a
// plain `--unit-id <id>`; multi-repo init accepts `<repo>=<value>` mappings or
// derives one draft identity per repository when no unit-id is supplied.
function resolveIdentityTargets(options, projectPaths, workspaceMode = false) {
  const fields = [
    { flag: '--unit-id', array: 'unitIds', prop: 'unitId', unique: true },
    { flag: '--unit-kind', array: 'unitKinds', prop: 'unitKind' },
    { flag: '--repo-url', array: 'repoUrls', prop: 'repoUrl' },
  ];
  const batch = workspaceMode || projectPaths.length > 1;
  const perTarget = projectPaths.map(() => ({}));
  if (batch) {
    if (!(options.unitIds || []).length) {
      projectPaths.forEach((projectPath, index) => {
        perTarget[index].unitId = defaultUnitId(projectPath);
      });
    }
    if (!(options.unitKinds || []).length) {
      projectPaths.forEach((projectPath, index) => {
        perTarget[index].unitKind = defaultUnitKind(projectPath);
      });
    }
  }
  const matchesRepo = (projectPath, repo) => {
    const resolved = path.resolve(projectPath);
    const key = String(repo).replace(/[\\/]+$/, '').toLowerCase();
    return path.basename(resolved).toLowerCase() === key || resolved.toLowerCase() === key;
  };
  for (const field of fields) {
    const values = options[field.array] || (options[field.prop] ? [options[field.prop]] : []);
    let shared;
    const mapped = new Map();
    for (const raw of values) {
      const value = String(raw);
      const separator = value.indexOf('=');
      const repo = separator > 0 ? value.slice(0, separator) : null;
      const assigned = separator > 0 ? value.slice(separator + 1) : value;
      if (!assigned) throw new Error(`${field.flag} requires a non-empty value`);
      if (!repo) {
        if (batch && field.unique) {
          throw new Error(`多仓初始化请使用 ${field.flag} <仓库目录>=<值> 为每个仓库分别指定。`);
        }
        shared = assigned;
        continue;
      }
      const index = projectPaths.findIndex((projectPath) => matchesRepo(projectPath, repo));
      if (index < 0) throw new Error(`${field.flag} 指定的仓库不在本次初始化范围：${repo}`);
      if (mapped.has(index)) throw new Error(`${field.flag} 重复指定仓库：${repo}`);
      mapped.set(index, assigned);
    }
    if (batch && field.unique && values.length > 0) {
      const missing = projectPaths
        .filter((_, index) => !mapped.has(index))
        .map((projectPath) => path.basename(projectPath));
      if (missing.length) {
        throw new Error(`请为以下仓库指定 ${field.flag} <仓库目录>=<值>：${missing.join('、')}`);
      }
    }
    perTarget.forEach((target, index) => {
      const value = mapped.has(index) ? mapped.get(index) : shared;
      if (value !== undefined) target[field.prop] = value;
    });
  }
  return perTarget;
}

function withIdentity(options, identity = {}) {
  const next = { ...options };
  for (const prop of ['unitId', 'unitKind', 'repoUrl', 'unitIds', 'unitKinds', 'repoUrls']) delete next[prop];
  return { ...next, ...identity };
}

function prepareInit(options) {
  const planned = invoke('plan', { ...options, json: true, forwardAgent: true }, true);
  const status = planned.status ?? 2;
  const plan = parsePlan(planned.stdout);
  if (status !== 0) {
    if (!options.json) process.stdout.write(planned.stdout || '');
    process.stderr.write(planned.stderr || '');
  } else if (!options.json) {
    summarizePlan(planned.stdout);
  }
  return {
    options,
    planned,
    plan,
    projectRoot: plan?.project_root || path.resolve(options.projectRoot || '.'),
    status,
  };
}

function reportInitBatch(runs, { json }, extra = {}) {
  if (json) {
    const projects = runs.map((run) => ({
      project_root: run.projectRoot,
      exit_code: run.status,
      ...(run.receipt ? { receipt: run.receipt } : { plan: run.plan }),
      ...(run.error ? { error: run.error } : {}),
    }));
    const payload = { projects };
    if (extra.workspaceRoot) payload.workspace_root = extra.workspaceRoot;
    if (extra.routing) payload.routing = extra.routing;
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log('\n批量初始化结果');
    for (const run of runs) {
      const result = run.outcome || (run.status === 0 ? '计划已生成' : '计划失败');
      console.log(`  ${run.projectRoot}  ${result}`);
    }
  }
  if (runs.some((run) => run.status === 130)) return 130;
  const runFailure = runs.find((run) => run.status !== 0)?.status;
  if (runFailure) return runFailure;
  if (extra.routing && !['written', 'preview', 'unchanged'].includes(extra.routing.status)) return 2;
  return 0;
}

async function runInit(options) {
  if (options.all && options.planId) throw new Error('逐仓确认计划时请指定一个 --project-root。');
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  const { projects, projectRoot, workspaceRoot } = await selectInitProjects(options, interactive);
  if (projects?.length === 0) {
    console.log('未选择仓库，已取消初始化。');
    return 0;
  }
  if (!options.projectRoot && projectRoot) options = { ...options, projectRoot };
  const selectedPaths = projects ? projects.map((project) => project.path) : [options.projectRoot || process.cwd()];
  let identities;
  try {
    identities = resolveIdentityTargets(options, selectedPaths, Boolean(projects && workspaceRoot));
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (projects && workspaceRoot && !options.workspaceId && identities.some((identity) => identity.unitId)) {
    // A federated workspace shares one workspace_id; default it to the workspace
    // directory name instead of letting each unit fall back to its own name.
    try {
      options = { ...options, workspaceId: defaultWorkspaceId(workspaceRoot) };
    } catch (error) {
      console.error(error.message);
      return 2;
    }
  }

  if (options.direct && (options.agent || process.env.HEK_AGENT)) {
    console.error('已指定 --direct：忽略 --agent/HEK_AGENT，执行确定性安装。');
  }
  if (options.direct && options.open && !options.noOpen) {
    console.error('已指定 --direct：忽略 --open。');
  }
  const requestedAgent = options.agent || process.env.HEK_AGENT;
  if (!options.direct && requestedAgent && !findAgent(requestedAgent)) {
    console.error(`不支持的 AI Agent: ${requestedAgent}。使用 --list-agents 查看选项。`);
    return 2;
  }
  if (options.json && !options.direct && (options.agent || process.env.HEK_AGENT || options.open)) {
    console.error('--json 机器模式不启动 Agent：仅忽略 --open，保留 --agent/HEK_AGENT 作为初始化目标。');
  }
  if (options.open && !options.direct && !options.noOpen && !options.agent && !process.env.HEK_AGENT && !interactive && !options.json) {
    console.error('错误: 非交互环境使用 --open 时必须通过 --agent 或 HEK_AGENT 指定要打开的 Agent。');
    return 2;
  }

  if (projects?.length > 1 && options.planId) {
    console.error('逐仓确认计划时请指定一个 --project-root。');
    return 2;
  }

  if (interactive && !options.json && !options.tier) {
    options.tier = await selectTier();
  }

  if (interactive && !options.json && !options.direct && !requestedAgent) {
    try {
      const selectedAgent = await selectAgent(options);
      if (selectedAgent) options.agent = selectedAgent.id;
    } catch (error) {
      console.error(`Agent 选择失败: ${error.message}`);
      return 2;
    }
  }

  if (interactive && !options.json && options.gitAdd === undefined) {
    options.gitAdd = await selectGitAdd();
  }

  const targets = projects
    ? projects.map((project, index) => withIdentity({ ...options, projectRoot: project.path }, identities[index]))
    : [withIdentity(options, identities[0])];
  const runs = targets.map(prepareInit);
  const ready = runs.filter((run) => run.status === 0);
  if (options.plan || !ready.length) {
    if (projects) return reportInitBatch(runs, options);
    if (options.json) process.stdout.write(runs[0].planned.stdout || '');
    return runs[0].status;
  }
  let deferredAgent = null;
  let agentFirst = null;
  if (!options.direct && !options.json && interactive) {
    const agent = findAgent(options.agent || requestedAgent);
    if (agent && !options.noOpen) {
      if (agent.kind === 'manual') deferredAgent = agent;
      else agentFirst = agent;
    }
  }

  if (!options.direct && !options.json && !interactive && requestedAgent) {
    try {
      deferredAgent = await selectAgent(options);
    } catch (error) {
      console.error(`Agent 选择失败: ${error.message}`);
      return 2;
    }
    if (!options.open) deferredAgent = null;
  }

  const prompt = projects ? `按 y 应用以上 ${ready.length} 个仓库的计划，其他键取消: ` : undefined;
  const confirmed = agentFirst || options.yes || options.apply || (!options.json && await askForConfirmation(prompt));
  if (!confirmed) {
    if (options.json) {
      console.error('未执行写入：--json 模式需要 --yes 才会应用（hek init --project --yes）。');
      if (projects) {
        ready.forEach((run) => { run.status = 2; });
        return reportInitBatch(runs, options);
      }
      process.stdout.write(runs[0].planned.stdout);
      return 2;
    }
    if (!interactive) {
      console.error('未执行写入：非交互环境请使用 hek init --project --yes。');
      return 2;
    }
    console.log('已取消，未修改项目。');
    return 0;
  }

  for (const [index, run] of ready.entries()) {
    if (projects && !options.json) console.log(`\n初始化 ${run.projectRoot}`);
    run.status = agentFirst
      ? openAgent(agentFirst, run.projectRoot, buildAgentPrompt(run.projectRoot, run.options))
      : applyInit(run, deferredAgent, Boolean(projects));
    if (run.status === 130) {
      for (const remaining of ready.slice(index)) {
        remaining.status = 130;
        remaining.outcome = '已取消';
      }
      break;
    }
    run.outcome = run.status !== 0 ? `失败（退出码 ${run.status}）` : (agentFirst ? 'Agent 会话已结束' : '初始化完成');
  }
  let routing = null;
  if (projects && workspaceRoot) {
    const repoPaths = projects
      .map((project) => project.path)
      .filter((repo) => fs.existsSync(path.join(repo, '.hek', 'project', 'identity.yaml')));
    if (repoPaths.length) {
      const routeAgent = findAgent(options.agent || requestedAgent);
      const routingArgs = [
        'route', '--root', workspaceRoot,
        ...repoPaths.flatMap((repo) => ['--repo', repo]),
        '--write', '--json',
      ];
      if (routeAgent) routingArgs.push('--agent', routeAgent.id);
      if (options.force) routingArgs.push('--force');
      const completed = invokeWorkspaceScript(routingArgs, options, true);
      routing = parsePlan(completed.stdout);
      if (!routing) {
        routing = {
          schema_version: 1,
          kind: 'workspace-routing',
          status: 'blocked',
          files: [],
          errors: [completed.stderr.trim() || 'workspace routing failed'],
        };
      }
      if (completed.status !== 0) routing.status = 'blocked';
      if (!options.json) {
        if (routing.files && routing.files.length) {
          console.log('\n工作区根路由文件');
          routing.files.forEach((entry) => console.log(`  ${entry.status} ${entry.path}`));
        }
        (routing.errors || []).forEach((error) => console.error(`  路由失败: ${error}`));
      }
    }
  }
  return projects ? reportInitBatch(runs, options, { workspaceRoot, routing }) : runs[0].status;
}

function applyInit(run, deferredAgent, batch) {
  const { options, projectRoot } = run;
  const approved = { ...options, planId: options.planId || run.plan?.plan_id };
  if (options.json) {
    const modes = options.noCheck ? ['apply'] : ['apply', 'check'];
    const receipt = invoke(modes, { ...approved, json: true, forwardAgent: true }, true);
    run.receipt = parsePlan(receipt.stdout);
    if (!batch) process.stdout.write(receipt.stdout || '');
    process.stderr.write(receipt.stderr || '');
    if (receipt.status !== 0) printPlaceholderHint(receipt.stdout);
    if (receipt.status !== 0) printIdentityHint(receipt.stdout);
    return receipt.status ?? (receipt.signal === 'SIGINT' ? 130 : 2);
  }

  const applied = invoke('apply', approved);
  if (applied.status !== 0) return applied.status ?? (applied.signal === 'SIGINT' ? 130 : 2);
  let checkStatus = 0;
  if (!options.noCheck) {
    const checked = invoke('check', options, true);
    process.stdout.write(checked.stdout || '');
    process.stderr.write(checked.stderr || '');
    checkStatus = checked.status ?? (checked.signal === 'SIGINT' ? 130 : 2);
    if (checkStatus !== 0) printPlaceholderHint(checked.stdout);
    if (checkStatus !== 0) printIdentityHint(checked.stdout);
  }
  if (checkStatus === 130) return checkStatus;
  if (deferredAgent && !options.noOpen) {
    const agentStatus = openAgent(deferredAgent, projectRoot, buildAgentPrompt(projectRoot, options));
    if (options.noCheck) return agentStatus;
    // Re-check after the agent closes so the exit code reflects the post-fill
    // state instead of the pre-agent placeholder failure.
    const rechecked = invoke('check', { ...options, json: true }, true);
    process.stdout.write(rechecked.stdout || '');
    process.stderr.write(rechecked.stderr || '');
    const finalStatus = rechecked.status ?? (rechecked.signal === 'SIGINT' ? 130 : 2);
    if (finalStatus !== 0) printPlaceholderHint(rechecked.stdout);
    if (finalStatus !== 0) printIdentityHint(rechecked.stdout);
    return finalStatus !== 0 ? finalStatus : agentStatus;
  }
  return checkStatus;
}

function summarizeUninstallPlan(output) {
  const plan = parsePlan(output);
  if (!plan) {
    process.stdout.write(output);
    return null;
  }
  const counts = (plan.removals || []).reduce((all, removal) => {
    all[removal.kind] = (all[removal.kind] || 0) + 1;
    return all;
  }, {});
  const actions = Object.entries(counts).map(([kind, count]) => `${kind}=${count}`).join(', ');
  console.log(`状态: uninstall | 项目: ${plan.project_root}`);
  console.log(`已安装版本: ${plan.installed_version} → Kit ${plan.source_version}`);
  console.log(`计划来源: ${plan.receipt_source}${plan.keep_project_facts ? ' | 保留项目事实' : ''}`);
  console.log(`计划: ${actions || '无动作'}`);
  console.log('只删除 Harness 安装的文件，保留安装前已存在或安装后被修改的文件。');
  return plan;
}

function summarizeUninstallReceipt(output) {
  const receipt = parsePlan(output);
  if (!receipt) {
    process.stdout.write(output);
    return null;
  }
  const counts = (receipt.results || []).reduce((all, entry) => {
    all[entry.result] = (all[entry.result] || 0) + 1;
    return all;
  }, {});
  const summary = Object.entries(counts).map(([kind, count]) => `${kind}=${count}`).join(', ');
  console.log(`卸载完成: ${summary || '无动作'}`);
  const retained = (receipt.results || []).filter((entry) => (
    String(entry.result).startsWith('kept')
    || (Array.isArray(entry.preserved) && entry.preserved.length > 0)
  ));
  if (retained.length) {
    console.log(`已保留 ${retained.length} 个被修改、符号链接或属于项目事实的文件：`);
    retained.slice(0, 20).forEach((entry) => {
      const detail = entry.preserved && entry.preserved.length
        ? `${entry.target} (${entry.result}: ${entry.preserved.join(', ')})`
        : `${entry.target} (${entry.result})`;
      console.log(`  - ${detail}`);
    });
  }
  console.log(`回执: ${LAYOUT.uninstallReceipt}`);
  return receipt;
}

async function runUninstall(options) {
  const invocation = { ...options, uninstall: true, forwardAgent: true };
  const planned = invoke('plan', { ...invocation, json: true }, true);
  if (planned.status !== 0) {
    process.stdout.write(planned.stdout || '');
    process.stderr.write(planned.stderr || '');
    return planned.status || 2;
  }
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  if (!options.json) summarizeUninstallPlan(planned.stdout);

  if (options.plan) {
    if (options.json) process.stdout.write(planned.stdout);
    else console.log('只读计划，未删除任何文件。');
    return 0;
  }

  const confirmed = options.yes || options.apply
    || (!options.json && await askForConfirmation('按 y 删除以上文件，其他键取消: '));
  if (!confirmed) {
    if (options.json) {
      process.stdout.write(planned.stdout);
      console.error('未执行删除：--json 模式需要 --yes 才会卸载（harness-engineering-kit uninstall --yes）。');
      return 2;
    }
    if (!interactive) {
      console.error('未执行删除：非交互环境请使用 harness-engineering-kit uninstall --yes。');
      return 2;
    }
    console.log('已取消，未删除任何文件。');
    return 0;
  }

  const applied = invoke('apply', { ...invocation, json: true, planId: options.planId || parsePlan(planned.stdout)?.plan_id }, true);
  if (options.json) {
    process.stdout.write(applied.stdout || '');
    process.stderr.write(applied.stderr || '');
  } else if (applied.status !== 0) {
    const receipt = parsePlan(applied.stdout);
    const errors = receipt && Array.isArray(receipt.errors) ? receipt.errors.join('；') : (applied.stderr || '').trim();
    console.error(`卸载失败：${errors || '未知错误'}`);
  } else {
    summarizeUninstallReceipt(applied.stdout);
  }
  return typeof applied.status === 'number' ? applied.status : 2;
}

function summarizeDiagnosis(output) {
  const diagnosis = parsePlan(output);
  if (!diagnosis) {
    process.stdout.write(output);
    return null;
  }
  const environment = diagnosis.environment || {};
  console.log(`状态: ${diagnosis.status} | Agent: ${diagnosis.agent} | Tier ${diagnosis.tier}`);
  console.log(`版本: 已安装 ${diagnosis.installed_version} → Kit ${diagnosis.source_version}（${diagnosis.version_relation}）`);
  console.log(
    `环境: python=${(environment.python || {}).version || '缺失'}`
    + ` | node=${(environment.node || {}).version || '缺失'}`
    + ` | openspec=${(environment.openspec || {}).version || '缺失'}`,
  );
  if (diagnosis.identity_relation === 'drift') {
    console.log(`一致性: ${diagnosis.identity_relation}（已记录 ${String(diagnosis.installed_fingerprint).slice(0, 12)} / Kit ${String(diagnosis.source_fingerprint).slice(0, 12)}）`);
  }
  const findings = Array.isArray(diagnosis.findings) ? diagnosis.findings : [];
  const counts = findings.reduce((all, finding) => {
    all[finding.severity] = (all[finding.severity] || 0) + 1;
    return all;
  }, {});
  const summary = Object.entries(counts).map(([severity, count]) => `${severity}=${count}`).join(', ');
  console.log(`发现: ${summary || '无'}`);
  findings.slice(0, 20).forEach((finding) => {
    const suffix = finding.count > 1 ? ` (+${finding.count - 1})` : '';
    console.log(`  - [${finding.severity}] ${finding.id}: ${finding.detail}${suffix}`);
    if (finding.remedy) console.log(`      补救: ${finding.remedy}`);
  });
  if (Array.isArray(diagnosis.errors)) diagnosis.errors.forEach((error) => console.error(`错误: ${error}`));
  return diagnosis;
}

function summarizeRepairReceipt(output) {
  const receipt = parsePlan(output);
  if (!receipt) {
    process.stdout.write(output);
    return null;
  }
  const results = Array.isArray(receipt.results) ? receipt.results : [];
  const counts = results.reduce((all, entry) => {
    all[entry.result] = (all[entry.result] || 0) + 1;
    return all;
  }, {});
  const summary = Object.entries(counts).map(([kind, count]) => `${kind}=${count}`).join(', ');
  console.log(`修复完成: ${summary || '无动作'} | 状态: ${receipt.status}`);
  results
    .filter((entry) => ['created', 'updated', 'generated'].includes(String(entry.result)))
    .slice(0, 20)
    .forEach((entry) => console.log(`  - ${entry.kind} ${entry.target} → ${entry.result}`));
  const failed = results.filter((entry) => String(entry.result) === 'failed');
  if (failed.length) {
    console.error(`失败 ${failed.length} 项，可重试或按补救说明手工处理：`);
    failed.slice(0, 10).forEach((entry) => console.error(`  - ${entry.target}: ${entry.error || '未知错误'}`));
  }
  const residual = receipt.verification && Array.isArray(receipt.verification.findings)
    ? receipt.verification.findings
    : [];
  const blocking = residual.filter((finding) => finding.severity === 'repairable' || finding.severity === 'manual');
  if (blocking.length) {
    console.log(`修复后仍有 ${blocking.length} 项未解决：`);
    blocking.slice(0, 10).forEach((finding) => (
      console.log(`  - [${finding.severity}] ${finding.id}: ${finding.remedy || finding.detail}`)
    ));
  }
  console.log(`回执: ${LAYOUT.repairReceipt}`);
  return receipt;
}

async function runRepair(options, readOnly = false) {
  const diagnosis = invokeRepair('diagnose', { ...options, json: true }, true);
  if (!parsePlan(diagnosis.stdout)) {
    process.stdout.write(diagnosis.stdout || '');
    process.stderr.write(diagnosis.stderr || '');
    return diagnosis.status || 2;
  }
  if (!options.json) summarizeDiagnosis(diagnosis.stdout);

  if (readOnly || options.plan) {
    if (options.json) process.stdout.write(diagnosis.stdout);
    else console.log('只读诊断，未修改任何文件。');
    return typeof diagnosis.status === 'number' ? diagnosis.status : 0;
  }

  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  const confirmed = options.yes || options.apply
    || (!options.json && await askForConfirmation('按 y 修复以上可修复项，其他键取消: '));
  if (!confirmed) {
    if (options.json) {
      process.stdout.write(diagnosis.stdout);
      console.error('未执行修复：--json 模式需要 --yes 才会应用（harness-engineering-kit repair --yes）。');
      return 2;
    }
    if (!interactive) {
      console.error('未执行修复：非交互环境请使用 harness-engineering-kit repair --yes。');
      return 2;
    }
    console.log('已取消，未修改项目。');
    return 0;
  }

  const applied = invokeRepair('apply', { ...options, json: true, planId: options.planId || parsePlan(diagnosis.stdout).plan_id }, true);
  if (options.json) {
    process.stdout.write(applied.stdout || '');
    process.stderr.write(applied.stderr || '');
  } else {
    summarizeRepairReceipt(applied.stdout);
    if (applied.stderr) process.stderr.write(applied.stderr);
  }
  return typeof applied.status === 'number' ? applied.status : 2;
}

async function main(argv = process.argv.slice(2)) {
  const parsed = { command: null, options: {} };
  try {
    parseArgs(argv, parsed);
  } catch (error) {
    if (parsed.command === 'ui') {
      return require('./ui').reply(parsed.options.subcommand || 'help', 'error', null, [error.message], 2);
    }
    console.error(`错误: ${error.message}`);
    console.error(usage());
    return 2;
  }
  if (parsed.command === 'ui') {
    if (parsed.options.subcommand === 'serve' && !parsed.options.help && !parsed.options.version) {
      return require('./workbench/server').start(parsed.options);
    }
    return require('./ui').run(parsed.options, { packageRoot, version: metadata.version, findPython });
  }
  if (parsed.options.version || parsed.command === 'version') {
    console.log(metadata.version);
    return 0;
  }
  if (parsed.options.help || parsed.command === 'help') {
    console.log(usage());
    return 0;
  }
  try {
    if (parsed.options.listAgents || parsed.command === 'agents') {
      printAgents(parsed.options.json);
      return 0;
    }
    if (!parsed.command) {
      console.log(usage());
      return 0;
    }
    if (parsed.command === 'init') return await runInit(parsed.options);
    if (parsed.command === 'uninstall') return await runUninstall(parsed.options);
    if (parsed.command === 'repair') return await runRepair(parsed.options);
    if (parsed.command === 'doctor') return await runRepair(parsed.options, true);
    if (parsed.command === 'handoff') return runHandoff(parsed.options);
    if (parsed.command === 'workspace') return runWorkspace(parsed.options);
    if (parsed.command === 'plan') return invoke('plan', { ...parsed.options, json: true, forwardAgent: true }).status || 0;
    if (parsed.command === 'check') return invoke('check', { ...parsed.options, forwardAgent: true }).status || 0;
    throw new Error(`unknown command: ${parsed.command}`);
  } catch (error) {
    console.error(`Harness CLI failed: ${error.message}`);
    return 2;
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; });
}

module.exports = {
  AGENTS,
  AGENT_PROMPT_PREFIX,
  DEFAULT_AGENT_PROMPT,
  TIER_CHOICES,
  agentMenuItems,
  agentArguments,
  availableAgents,
  buildAgentPrompt,
  commandAvailable,
  findAgent,
  findPython,
  handoffPayload,
  main,
  parseArgs,
  invokeRepair,
  repairArgs,
  runRepair,
  runUninstall,
  runWorkspace,
  selectAgent,
  selectTier,
  selectWithArrows,
  summarizeUninstallPlan,
  summarizeUninstallReceipt,
  summarizeDiagnosis,
  summarizeRepairReceipt,
  usage,
  workspaceArgs,
};
