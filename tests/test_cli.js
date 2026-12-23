const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PassThrough } = require('node:stream');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'bin', 'harness-engineering-kit.js');
const cliModule = require(cli);

// Installed layout. These are end-to-end expectations for observable CLI
// output, so they are stated literally here rather than imported. The
// authoritative definition is scripts/layout.py, pinned by tests/test_layout.py.
const HEK = {
  version: '.hek/VERSION',
  receipt: '.hek/state/onboarding.json',
  uninstallReceipt: '.hek/state/uninstall.json',
  repairReceipt: '.hek/state/repair.json',
  policy: '.hek/project/agent-policy.yaml',
  core: '.hek/kit/core',
  contextIndex: '.hek/context/ai.json',
};

function run(args, options = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: options.cwd || root,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env || {}) },
  });
}

function runInteractiveInit(args, replies, { cwd, env }) {
  const script = `
    const { PassThrough } = require('node:stream');
    const input = new PassThrough();
    input.isTTY = true;
    input.setRawMode = () => {};
    Object.defineProperty(process, 'stdin', { value: input });
    process.stdout.isTTY = true;
    const replies = ${JSON.stringify(replies)};
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...args) => {
      if (replies[0] && String(chunk).includes(replies[0][0])) {
        const [, keys] = replies.shift();
        setImmediate(() => input.write(keys));
      }
      return write(chunk, ...args);
    };
    require(${JSON.stringify(cli)}).main(${JSON.stringify(args)})
      .then((status) => { process.exitCode = status; });
  `;
  return spawnSync(process.execPath, ['-e', script], {
    cwd,
    env: { ...process.env, NO_COLOR: '1', ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
}

test('prints help and version', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /harness-engineering-kit init/);
  assert.match(help.stdout, /harness-engineering-kit uninstall/);
  assert.match(help.stdout, /harness-engineering-kit handoff/);

  const version = run(['--version']);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim());
});

test('exposes the hek npm alias and agent listing', () => {
  const packageMetadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(packageMetadata.bin.hek, 'bin/harness-engineering-kit.js');

  const listed = run(['agents', '--json']);
  assert.equal(listed.status, 0);
  const agents = JSON.parse(listed.stdout);
  assert.deepEqual(agents.map((agent) => agent.id), ['claude', 'codex', 'opencode', 'cursor', 'gemini', 'workbuddy', 'trae-work']);
  assert.ok(agents.every((agent) => typeof agent.installed === 'boolean'));
});

test('lists agents without a subcommand', () => {
  const listed = run(['--list-agents']);
  assert.equal(listed.status, 0);
  assert.match(listed.stdout, /可用的 AI Agent/);
  assert.doesNotMatch(listed.stdout, /Usage:/);
});

test('UI reports a missing Python interpreter as machine-readable data', () => {
  const unavailable = { env: { HARNESS_PYTHON: 'hek-test-missing-python' } };
  const environment = run(['ui', 'environment'], unavailable);
  assert.equal(environment.status, 0, environment.stderr);
  assert.equal(JSON.parse(environment.stdout).data.python.ok, false);
  const doctor = run(['ui', 'doctor', '--project-root', root], unavailable);
  assert.equal(doctor.status, 2);
  assert.match(JSON.parse(doctor.stdout).errors[0], /Python 3/);
});

test('UI keeps help, version and invalid arguments in the JSON contract', () => {
  assert.ok(JSON.parse(run(['ui', '--help']).stdout).data.operations.includes('environment'));
  assert.equal(JSON.parse(run(['ui', '--version']).stdout).operation, 'version');
  const invalid = run(['ui', 'init-plan', '--tier=3']);
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stderr, '');
  const result = JSON.parse(invalid.stdout);
  assert.equal(result.schema_version, 1);
  assert.equal(result.operation, 'init-plan');
  assert.equal(result.exit_code, 2);
  assert.match(result.errors[0], /--tier must be 1 or 2/);
});

test('UI locates the OpenSpec launcher on a path containing spaces', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hek launcher '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const windows = process.platform === 'win32';
  const shim = path.join(directory, windows ? 'openspec.cmd' : 'openspec');
  fs.writeFileSync(shim, windows ? '@echo 1.12.0\r\n' : '#!/bin/sh\necho 1.12.0\n', { mode: 0o755 });
  const result = run(['ui', 'environment'], { env: { PATH: `${directory}${path.delimiter}${process.env.PATH}` } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).data.openspec, { path: shim, version: '1.12.0', ok: true });
});

test('UI binds confirmation to the preview and keeps check reads separate from the receipt', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-ui-项目 '));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  fs.mkdirSync(path.join(project, '.git'));
  const args = ['--project-root', project, '--tier', '1', '--agent', 'workbuddy'];
  const preview = run(['ui', 'init-plan', ...args]);
  assert.equal(preview.status, 0, preview.stderr || preview.stdout);
  const plan = JSON.parse(preview.stdout);
  assert.equal(plan.status, 'preview');
  assert.equal(plan.data.can_apply, true);
  assert.equal(JSON.parse(run(['ui', 'init-apply', ...args]).stdout).status, 'confirmation-required');
  fs.writeFileSync(path.join(project, 'AGENTS.md'), '# Existing instructions\n');
  const stale = run(['ui', 'init-apply', ...args, '--plan-id', plan.data.plan_id]);
  assert.equal(stale.status, 2, stale.stderr || stale.stdout);
  assert.equal(JSON.parse(stale.stdout).status, 'plan-changed');
  assert.equal(fs.existsSync(path.join(project, '.hek')), false);
  const fresh = JSON.parse(run(['ui', 'init-plan', ...args]).stdout);
  const applied = run(['ui', 'init-apply', ...args, '--plan-id', fresh.data.plan_id]);
  assert.equal(applied.status, 2, applied.stderr || applied.stdout);
  assert.equal(JSON.parse(applied.stdout).status, 'partially-applied');
  const receipt = path.join(project, '.hek', 'state', 'onboarding.json');
  const stored = fs.readFileSync(receipt, 'utf8');
  const checked = run(['ui', 'check', '--project-root', project]);
  const check = JSON.parse(checked.stdout).data.check;
  assert.equal(check.status, 'failed');
  assert.ok(check.failures.every((failure) => !/missing native root adapter: (CLAUDE|GEMINI)\.md/.test(failure)));
  assert.equal(fs.readFileSync(receipt, 'utf8'), stored);
});

test('supports --option=value arguments', () => {
  const parsed = cliModule.parseArgs(['init', '--agent=claude', '--tier=1', '--prompt=hello world']);
  assert.equal(parsed.options.agent, 'claude');
  assert.equal(parsed.options.tier, '1');
  assert.equal(parsed.options.prompt, 'hello world');
  assert.equal(cliModule.parseArgs(['init', '--git-add']).options.gitAdd, true);
  assert.throws(() => cliModule.parseArgs(['init', '--json=true']));
  assert.throws(() => cliModule.parseArgs(['init', '--tier=3']));
});

test('parses agent and opening controls', () => {
  const parsed = cliModule.parseArgs(['init', '--agent', 'codex', '--no-open', '--prompt', 'hello']);
  assert.equal(parsed.command, 'init');
  assert.equal(parsed.options.agent, 'codex');
  assert.equal(parsed.options.noOpen, true);
  assert.equal(parsed.options.prompt, 'hello');
});

test('resolves manual desktop agent aliases without a CLI', () => {
  assert.equal(cliModule.findAgent('workbuddy').kind, 'manual');
  assert.equal(cliModule.findAgent('trae work').id, 'trae-work');
  assert.equal(cliModule.findAgent('trae_work').id, 'trae-work');
  assert.equal(cliModule.findAgent('work-buddy').id, 'workbuddy');
  assert.equal(cliModule.commandAvailable(null), false);
});

test('uses the OpenCode run subcommand for agent prompts', () => {
  const agent = cliModule.findAgent('opencode');
  assert.equal(agent.kind, 'terminal');
  assert.deepEqual(cliModule.agentArguments(agent, '/tmp/project', 'onboard'), ['run', 'onboard']);
  assert.deepEqual(cliModule.agentArguments(cliModule.findAgent('claude'), '/tmp/project', 'onboard'), ['onboard']);
});

test('passes the selected Agent to the onboarding planner', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-plan-agent-'));
  const result = run(['plan', '--project-root', directory, '--source-root', root, '--agent', 'opencode'], { cwd: directory });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.agent, 'opencode');
  assert.deepEqual(
    plan.actions.filter((action) => action.kind === 'sync-tree').map((action) => action.target),
    ['.opencode/skills/engineering'],
  );
  assert.ok(!plan.actions.some((action) => action.target === 'CLAUDE.md'));
});

test('builds a manual handoff payload without launching an agent', () => {
  const payload = cliModule.handoffPayload('/tmp/target-project', { sourceRoot: root, agent: 'trae-work', tier: '1' }, {
    status: 'fresh',
    installed_version: 'unknown',
    source_version: '0.3.0',
    version_relation: 'fresh',
  });
  assert.equal(payload.agent.id, 'trae-work');
  assert.equal(payload.agent.transport, 'manual-copy');
  assert.match(payload.prompt, /读取项目事实/);
  assert.ok(payload.instructions.some((instruction) => instruction.includes('复制 prompt')));
});

test('handoff command prints a copyable manual prompt', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-handoff-'));
  const result = run(['handoff', '--project-root', directory, '--source-root', root, '--agent', 'workbuddy'], { cwd: directory });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Agent handoff: WorkBuddy \(manual-copy\)/);
  assert.match(result.stdout, /可复制提示词/);
  assert.match(result.stdout, /读取项目事实/);
});

test('handoff JSON is machine-readable and does not write files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-handoff-'));
  const result = run(['handoff', '--project-root', directory, '--source-root', root, '--agent', 'trae-work', '--json'], { cwd: directory });
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.agent.id, 'trae-work');
  assert.equal(payload.agent.transport, 'manual-copy');
  assert.equal(fs.existsSync(path.join(directory, 'docs')), false);
});

test('init can apply then hand off to a no-CLI Agent', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-init-handoff-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const result = run([
    'init', '--project', '--project-root', directory, '--source-root', root,
    '--agent', 'workbuddy', '--open', '--yes', '--no-check', '--tier', '1',
  ], { cwd: directory });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /WorkBuddy 不提供可调用 CLI/);
  assert.ok(fs.existsSync(path.join(directory, 'AGENTS.md')));
});

test('builds an agent-first onboarding prompt', () => {
  const prompt = cliModule.buildAgentPrompt('/tmp/target-project', { sourceRoot: root, tier: '1' });
  assert.match(prompt, /只加载当前任务需要的事实/);
  assert.match(prompt, /Tier 是本次目标范围/);
  assert.match(prompt, /升级须同步全部 Tier 1 核心资源/);
  assert.match(prompt, /--plan --json/);
  assert.match(prompt, /--apply/);
  assert.match(prompt, /授权=计划后待确认/);
  assert.match(prompt, /不做中英中转译/);
  assert.match(prompt, /不复述输入/);
  assert.ok(prompt.startsWith(cliModule.AGENT_PROMPT_PREFIX));
  assert.ok(prompt.length <= 650, `default prompt is too verbose: ${prompt.length} characters`);
  // M3: cmd.exe splits commands at newlines, so the prompt must stay single-line.
  assert.ok(!prompt.includes('\n'), 'agent prompt must be a single line');
  const custom = cliModule.buildAgentPrompt('/tmp/target-project', { sourceRoot: root, prompt: 'line1\nline2' });
  assert.equal(custom, 'line1\nline2');
});

test('keeps static prompt instructions before dynamic handoff data', () => {
  const first = cliModule.buildAgentPrompt('/tmp/project-a', { sourceRoot: root, tier: '1' });
  const second = cliModule.buildAgentPrompt('/tmp/project-b', { sourceRoot: root, tier: '2', agent: 'codex' });
  assert.ok(first.startsWith(`${cliModule.AGENT_PROMPT_PREFIX}；参数：`));
  assert.ok(second.startsWith(`${cliModule.AGENT_PROMPT_PREFIX}；参数：`));
  assert.ok(first.indexOf('/tmp/project-a') > first.indexOf('参数：'));
  assert.ok(second.indexOf('/tmp/project-b') > second.indexOf('参数：'));
});

test('json mode warns instead of failing when --agent/--open is supplied', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const result = run(['init', '--project', '--project-root', directory, '--source-root', root, '--json', '--yes', '--no-check', '--agent', 'gemini', '--open'], { cwd: directory });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /仅忽略 --open/);
  assert.equal(fs.existsSync(path.join(directory, 'GEMINI.md')), true);
  assert.equal(fs.existsSync(path.join(directory, 'AGENTS.md')), false);
  assert.equal(fs.existsSync(path.join(directory, 'CLAUDE.md')), false);
  assert.equal(fs.existsSync(path.join(directory, '.claude')), false);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.read_only, false);
  assert.equal(receipt.agent, 'gemini');
});

test('init only installs the selected native context and skill', () => {
  for (const [agent, nativeFile, absentFile, skillPath] of [
    ['claude', 'CLAUDE.md', 'AGENTS.md', '.claude/skills/engineering'],
    ['codex', 'AGENTS.md', 'CLAUDE.md', '.agents/skills/engineering'],
    ['opencode', 'AGENTS.md', 'CLAUDE.md', '.opencode/skills/engineering'],
    ['cursor', 'AGENTS.md', 'CLAUDE.md', '.cursor/skills/engineering'],
    ['gemini', 'GEMINI.md', 'AGENTS.md', '.gemini/skills/engineering'],
    ['trae-work', 'AGENTS.md', 'CLAUDE.md', '.trae/skills/engineering'],
  ]) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-agent-target-'));
    spawnSync('git', ['init', '-q'], { cwd: directory });
    const result = run([
      'init', '--project', '--project-root', directory, '--source-root', root,
      '--agent', agent, '--tier', '1', '--json', '--yes', '--no-check',
    ], { cwd: directory });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(path.join(directory, nativeFile)), true);
    assert.equal(fs.existsSync(path.join(directory, absentFile)), false);
    assert.equal(fs.existsSync(path.join(directory, skillPath)), true);
  }
});

test('check prints the gate outcome instead of a read-only plan', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const applied = run(['init', '--project', '--project-root', directory, '--source-root', root, '--tier', '1', '--direct', '--yes', '--no-check'], { cwd: directory });
  assert.equal(applied.status, 0, applied.stderr);
  const checked = run(['check', '--project-root', directory, '--source-root', root], { cwd: directory });
  assert.equal(checked.status, 2);
  assert.match(checked.stdout, /ONBOARDING CHECK FAILED/);
  assert.doesNotMatch(checked.stdout, /Read-only plan/);
});

// The CLI probes HARNESS_PYTHON by spawning it, so the assertion needs an
// interpreter that actually exists on this platform; a POSIX-only literal such
// as /usr/bin/python3 is unspawnable on Windows and silently falls back.
function resolvePythonExecutable() {
  const candidates = [
    ['python3', []],
    ['python', []],
    ['py', ['-3']],
  ];
  for (const [command, prefix] of candidates) {
    const probe = spawnSync(command, [...prefix, '-c', 'import sys; print(sys.executable)'], {
      encoding: 'utf8',
    });
    if (!probe.error && probe.status === 0) {
      const resolved = (probe.stdout || '').trim();
      if (resolved) return resolved;
    }
  }
  return null;
}

test('agent prompt uses the configured Python executable', () => {
  const executable = resolvePythonExecutable();
  assert.ok(executable, 'a Python 3 interpreter is required to assert the configured command');
  const previous = process.env.HARNESS_PYTHON;
  process.env.HARNESS_PYTHON = executable;
  try {
    const prompt = cliModule.buildAgentPrompt('/tmp/target-project', { sourceRoot: root });
    assert.ok(
      prompt.includes(`${executable} `),
      `prompt must invoke the configured interpreter ${executable}`,
    );
  } finally {
    if (previous === undefined) delete process.env.HARNESS_PYTHON;
    else process.env.HARNESS_PYTHON = previous;
  }
});

test('agent prompt names the install scope', () => {
  const light = cliModule.buildAgentPrompt('/tmp/target-project', { sourceRoot: root, tier: '1' });
  const full = cliModule.buildAgentPrompt('/tmp/target-project', { sourceRoot: root, tier: '2' });
  assert.match(light, /轻量接入/);
  assert.match(full, /完整接入/);
});

test('offers full and lightweight install scopes', () => {
  assert.deepEqual(cliModule.TIER_CHOICES.map((choice) => choice.value), ['2', '1']);
  assert.match(cliModule.TIER_CHOICES[0].label, /完整接入/);
  assert.match(cliModule.TIER_CHOICES[1].label, /轻量接入/);
  assert.match(cliModule.usage(), /lightweight/);
});

test('builds the agent menu from installed agents plus a skip entry', () => {
  const agents = [
    { id: 'claude', label: 'Claude Code', kind: 'terminal', installed: true },
    { id: 'codex', label: 'Codex', kind: 'terminal', installed: false },
    { id: 'cursor', label: 'Cursor', kind: 'desktop', installed: true },
  ];
  const items = cliModule.agentMenuItems(agents);
  assert.deepEqual(
    items.map((item) => item.label),
    ['Claude Code', 'Cursor', '跳过 Agent，使用确定性安装'],
  );
  assert.equal(items[0].value.id, 'claude');
  assert.equal(items[0].hint, 'CLI');
  assert.equal(items[1].hint, '桌面端');
  assert.equal(items[2].value, null);
});

test('includes manual agents in the interactive menu without claiming a CLI install', () => {
  const items = cliModule.agentMenuItems([
    { id: 'workbuddy', label: 'WorkBuddy', kind: 'manual', installed: false },
  ]);
  assert.equal(items[0].value.id, 'workbuddy');
  assert.equal(items[0].hint, '手动交接');
});

test('arrow-key selector moves with the down key and confirms with Enter', async () => {
  const previous = process.env.NO_COLOR;
  process.env.NO_COLOR = '1';
  try {
    const input = new PassThrough();
    input.isTTY = true;
    input.setRawMode = () => {};
    const output = new PassThrough();
    output.isTTY = true;
    let rendered = '';
    output.on('data', (chunk) => { rendered += chunk.toString(); });
    const items = [
      { value: '2', label: '完整接入（Tier 2，默认）' },
      { value: '1', label: '轻量接入（Tier 1）' },
    ];
    const selection = cliModule.selectWithArrows('选择安装范围', items, 0, { input, output });
    await new Promise((resolve) => setImmediate(resolve));
    input.write('\x1b[B');
    input.write('\r');
    assert.equal(await selection, items[1]);
    assert.match(rendered, /选择安装范围/);
    assert.match(rendered, /❯ 完整接入/);
    assert.match(rendered, /❯ 轻量接入/);
  } finally {
    if (previous === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = previous;
  }
});

test('arrow-key selector falls back to the default item without a TTY', async () => {
  const items = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
  const input = new PassThrough();
  const output = new PassThrough();
  assert.equal(await cliModule.selectWithArrows('标题', items, 1, { input, output }), items[1]);
});

test('interactive init preselects Git repositories and shows installed versions', (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-picker-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const installed = path.join(workspace, 'existing repo');
  const fresh = path.join(workspace, '新仓库');
  fs.mkdirSync(path.join(installed, '.git'), { recursive: true });
  fs.mkdirSync(path.dirname(path.join(installed, HEK.version)), { recursive: true });
  fs.writeFileSync(path.join(installed, HEK.version), '0.6.0\n');
  fs.mkdirSync(fresh);
  fs.writeFileSync(path.join(fresh, '.git'), 'gitdir: ../worktree-metadata\n');
  fs.mkdirSync(path.join(workspace, 'notes'));

  const result = runInteractiveInit(['init', '--plan', '--direct', '--tier', '1'], [
    ['选择要初始化的 Git 仓库', ' \r'],
    ['是否将新建的根入口文件上报至 Git', '\r'],
  ], { cwd: workspace });
  assert.equal(result.status, 0, result.error || result.stderr);
  assert.match(result.stdout, /\[x\] existing repo +已安装 HEK 0\.6\.0/);
  assert.match(result.stdout, /\[x\] 新仓库 +未安装/);
  assert.match(result.stdout, /\[ \] existing repo/);
  assert.match(result.stdout, /已选择 1 个仓库：新仓库/);
  assert.match(result.stdout, /✓ 不执行 Git 操作/);
  assert.doesNotMatch(result.stdout, /\[[ x]\] notes/);
  assert.equal(fs.existsSync(path.join(fresh, HEK.version)), false);
});

test('interactive init asks to stage new root entry files and defaults to no Git writes', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-git-add-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const result = runInteractiveInit(
    ['init', '--plan', '--project-root', directory, '--tier', '1', '--agent', 'claude'],
    [['是否将新建的根入口文件上报至 Git', '\r']],
    { cwd: directory },
  );
  assert.equal(result.status, 0, result.error || result.stderr);
  assert.match(result.stdout, /是否将新建的根入口文件上报至 Git/);
  assert.match(result.stdout, /\[ \] 将 HEK 新建的根入口文件/);
  assert.match(result.stdout, /✓ 不执行 Git 操作/);
});

test('init --git-add stages only newly created root entry files and never commits', (t) => {
  const staged = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hek-git-add-')), 'repo');
  const untouched = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hek-git-no-add-')), 'repo');
  t.after(() => {
    fs.rmSync(path.dirname(staged), { recursive: true, force: true });
    fs.rmSync(path.dirname(untouched), { recursive: true, force: true });
  });
  for (const directory of [staged, untouched]) {
    fs.mkdirSync(directory);
    spawnSync('git', ['init', '-q'], { cwd: directory });
  }
  fs.writeFileSync(path.join(staged, 'AGENTS.md'), '# Existing project rules\n');

  const applied = run([
    'init', '--project', '--project-root', staged, '--source-root', root,
    '--tier', '1', '--direct', '--json', '--yes', '--no-check', '--git-add',
  ], { cwd: staged });
  assert.equal(applied.status, 0, applied.stderr || applied.stdout);
  const receipt = JSON.parse(applied.stdout);
  assert.equal(receipt.git_add, true);
  assert.deepEqual(receipt.git_staged, ['CLAUDE.md', 'GEMINI.md']);
  const cached = spawnSync('git', ['-C', staged, 'diff', '--cached', '--name-only'], { encoding: 'utf8' });
  assert.equal(cached.status, 0, cached.stderr);
  assert.deepEqual(cached.stdout.trim().split(/\r?\n/).sort(), ['CLAUDE.md', 'GEMINI.md']);
  assert.equal(fs.readFileSync(path.join(staged, 'AGENTS.md'), 'utf8'), '# Existing project rules\n');
  const status = spawnSync('git', ['-C', staged, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.match(status.stdout, /\?\? AGENTS\.md/);
  assert.notEqual(spawnSync('git', ['-C', staged, 'rev-parse', '--verify', 'HEAD'], { encoding: 'utf8' }).status, 0);

  const plain = run([
    'init', '--project', '--project-root', untouched, '--source-root', root,
    '--tier', '1', '--direct', '--json', '--yes', '--no-check',
  ], { cwd: untouched });
  assert.equal(plain.status, 0, plain.stderr || plain.stdout);
  assert.equal(JSON.parse(plain.stdout).git_add, false);
  const plainCached = spawnSync('git', ['-C', untouched, 'diff', '--cached', '--name-only'], { encoding: 'utf8' });
  assert.equal(plainCached.stdout.trim(), '');
});

test('init --all refreshes selected Kit resources and continues after a blocked repository', (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-batch-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const blocked = path.join(workspace, 'a-newer');
  const existing = path.join(workspace, 'b-existing');
  const fresh = path.join(workspace, 'c-fresh');
  for (const project of [blocked, existing, fresh]) {
    fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  }
  fs.mkdirSync(path.dirname(path.join(blocked, HEK.version)), { recursive: true });
  fs.writeFileSync(path.join(blocked, HEK.version), '999.0.0\n');
  const args = ['init', '--project', '--tier', '1', '--agent', 'workbuddy', '--json', '--yes', '--no-check'];
  const initial = run([...args, '--project-root', existing], { cwd: workspace });
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const coreFile = 'harness-engineering.md';
  fs.writeFileSync(path.join(existing, HEK.core, coreFile), 'out-of-date core\n');
  fs.writeFileSync(path.join(existing, HEK.policy), 'existing project policy\n');

  const result = run([...args, '--all'], { cwd: workspace });
  assert.equal(result.status, 2, result.stdout + result.stderr);
  const { projects } = JSON.parse(result.stdout);
  assert.deepEqual(projects.map((project) => path.basename(project.project_root)), ['a-newer', 'b-existing', 'c-fresh']);
  assert.deepEqual(projects.map((project) => project.exit_code), [2, 0, 0]);
  assert.match(projects[0].receipt.errors[0], /downgrade/);
  assert.equal(fs.readFileSync(path.join(blocked, HEK.version), 'utf8'), '999.0.0\n');
  assert.equal(fs.readFileSync(path.join(existing, HEK.core, coreFile), 'utf8'),
    fs.readFileSync(path.join(root, 'core', coreFile), 'utf8'));
  assert.equal(fs.readFileSync(path.join(existing, HEK.policy), 'utf8'), 'existing project policy\n');
  assert.ok(fs.existsSync(path.join(fresh, HEK.receipt)));
  assert.equal(fs.existsSync(path.join(workspace, HEK.version)), false);
});

test('init refuses an explicit workspace container as --project-root', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-workspace-root-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'workspace');
  for (const name of ['unit-a', 'unit-b']) {
    fs.mkdirSync(path.join(workspace, name, '.git'), { recursive: true });
  }
  const result = run(['init', '--project', '--project-root', workspace, '--source-root', root, '--json'], { cwd: workspace });
  assert.equal(result.status, 2, result.stdout + result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.error_code, 'workspace.root');
  assert.match(payload.errors[0], /multiple Git units/);
  assert.equal(fs.existsSync(path.join(workspace, HEK.version)), false);
  assert.equal(fs.existsSync(path.join(workspace, '.git')), false);
});

test('multi-repo init initializes workspace root routing and unit identities in one run', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-workspace-all-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'vgoods');
  for (const name of ['rpa-runner', 'v-goods-project']) {
    fs.mkdirSync(path.join(workspace, name, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(workspace, name, '.git', 'config'),
      `[remote "origin"]\n\turl = https://example.invalid/${name}.git\n`,
    );
  }
  fs.writeFileSync(path.join(workspace, 'rpa-runner', 'package.json'), '{"name":"rpa-runner"}\n');
  fs.writeFileSync(path.join(workspace, 'v-goods-project', 'pom.xml'), '<project/>\n');
  const result = run([
    'init', '--project', '--all', '--source-root', root, '--agent', 'workbuddy',
    '--repo-url', 'rpa-runner=https://example.invalid/rpa-runner.git',
    '--repo-url', 'v-goods-project=https://example.invalid/v-goods-project.git',
    '--tier', '1', '--json', '--yes', '--no-check',
  ], { cwd: workspace });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.workspace_root, workspace);
  assert.equal(payload.routing.status, 'written');
  const ai = fs.readFileSync(path.join(workspace, 'AI.md'), 'utf8');
  assert.match(ai, /<!-- hek-workspace-routing: managed -->/);
  assert.match(ai, /`rpa-runner\/\*\*`/);
  assert.match(ai, /`v-goods-project\/\*\*`/);
  assert.match(ai, /workspace_id: `vgoods`/);
  assert.ok(fs.existsSync(path.join(workspace, 'AGENTS.md')));
  assert.equal(fs.existsSync(path.join(workspace, 'CLAUDE.md')), false);
  assert.equal(fs.existsSync(path.join(workspace, '.hek')), false);
  assert.equal(fs.existsSync(path.join(workspace, 'openspec')), false);
  const frontend = fs.readFileSync(path.join(workspace, 'rpa-runner', '.hek/project/identity.yaml'), 'utf8');
  assert.match(frontend, /unit_id: "rpa-runner"/);
  assert.match(frontend, /unit_kind: "frontend"/);
  assert.match(frontend, /workspace_id: "vgoods"/);
  const backend = fs.readFileSync(path.join(workspace, 'v-goods-project', '.hek/project/identity.yaml'), 'utf8');
  assert.match(backend, /unit_id: "v-goods-project"/);
  assert.match(backend, /unit_kind: "backend"/);
});

test('init --all drafts per-repository identity from repo=value mappings', (t) => {  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-identity-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'vgoods-ws');
  for (const name of ['alpha', 'beta']) {
    fs.mkdirSync(path.join(workspace, name, '.git'), { recursive: true });
  }
  const result = run([
    'init', '--project', '--all', '--source-root', root, '--agent', 'workbuddy', '--tier', '1',
    '--unit-id', 'alpha=alpha', '--unit-id', 'beta=beta',
    '--unit-kind', 'alpha=frontend', '--unit-kind', 'beta=backend',
    '--repo-url', 'alpha=https://example.invalid/alpha',
    '--repo-url', 'beta=https://example.invalid/beta',
    '--json', '--yes', '--no-check',
  ], { cwd: workspace });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { projects } = JSON.parse(result.stdout);
  assert.deepEqual(projects.map((project) => path.basename(project.project_root)), ['alpha', 'beta']);
  for (const [name, kind] of [['alpha', 'frontend'], ['beta', 'backend']]) {
    const identity = fs.readFileSync(path.join(workspace, name, '.hek/project/identity.yaml'), 'utf8');
    assert.match(identity, new RegExp(`unit_id: "${name}"`));
    assert.match(identity, new RegExp(`unit_kind: "${kind}"`));
    assert.match(identity, /workspace_id: "vgoods-ws"/);
    assert.match(identity, new RegExp(`repo_url: "https://example.invalid/${name}"`));
  }
});

test('multi-repo identity flags require repository mappings for every target', (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'hek-init-identity-bad-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  for (const name of ['alpha', 'beta']) {
    fs.mkdirSync(path.join(workspace, name, '.git'), { recursive: true });
  }
  const base = ['init', '--project', '--all', '--source-root', root, '--agent', 'workbuddy', '--tier', '1', '--json', '--yes'];
  const plain = run([...base, '--unit-id', 'alpha'], { cwd: workspace });
  assert.equal(plain.status, 2, plain.stdout + plain.stderr);
  assert.match(plain.stderr, /--unit-id <仓库目录>=<值>/);
  const incomplete = run([...base, '--unit-id', 'alpha=alpha'], { cwd: workspace });
  assert.equal(incomplete.status, 2, incomplete.stdout + incomplete.stderr);
  assert.match(incomplete.stderr, /beta/);
  assert.equal(fs.existsSync(path.join(workspace, 'alpha', HEK.version)), false);
  assert.equal(fs.existsSync(path.join(workspace, 'beta', HEK.version)), false);
});

test('init --json without --yes prints the plan and exits 2', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  const result = run(['init', '--project', '--project-root', directory, '--source-root', root, '--json'], { cwd: directory });
  assert.equal(result.status, 2);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.read_only, true);
  assert.match(result.stderr, /init --project --yes/);
  assert.equal(fs.existsSync(path.join(directory, '.hek')), false);
});

test('init --json --yes applies and prints one JSON receipt', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const result = run(['init', '--project', '--project-root', directory, '--source-root', root, '--json', '--yes', '--no-check'], { cwd: directory });
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.read_only, false);
  assert.ok(Array.isArray(payload.results));
  assert.ok(payload.results.some((entry) => entry.target === HEK.version));
  assert.ok(fs.existsSync(path.join(directory, HEK.version)));
});

test('init --json --yes runs the post-init check and fails closed on placeholders', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const result = run(['init', '--project', '--project-root', directory, '--source-root', root, '--json', '--yes'], { cwd: directory });
  assert.equal(result.status, 2);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.check.status, 'failed');
  assert.match(result.stderr, /占位符/);
});

test('plan delegates to the packaged Python core', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  const planned = run(['plan', '--project-root', directory, '--source-root', root, '--tier', '1'], { cwd: directory });
  assert.equal(planned.status, 0, planned.stderr);
  const payload = JSON.parse(planned.stdout);
  assert.equal(payload.status, 'fresh');
  assert.equal(payload.tier, 1);
  assert.equal(payload.source_root, root);
});

test('non-interactive init explains how to confirm', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
  const initialized = run(['init', '--project', '--project-root', directory, '--source-root', root], { cwd: directory });
  assert.equal(initialized.status, 2);
  assert.match(initialized.stderr, /init --project --yes/);
});

test('reports an unavailable configured Python executable', () => {
  const result = run(['plan'], { env: { HARNESS_PYTHON: 'definitely-not-a-python' } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Python 3 is required/);
});

test('parses the uninstall options', () => {
  const parsed = cliModule.parseArgs(['uninstall', '--keep-project-facts', '--yes']);
  assert.equal(parsed.command, 'uninstall');
  assert.equal(parsed.options.keepProjectFacts, true);
  assert.equal(parsed.options.yes, true);
  assert.equal(typeof cliModule.runUninstall, 'function');
  assert.match(cliModule.usage(), /--keep-project-facts/);
});

test('uninstall --json without --yes prints the plan and keeps files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-uninstall-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const installed = run([
    'init', '--project', '--project-root', directory, '--source-root', root,
    '--tier', '1', '--agent', 'codex', '--json', '--yes', '--no-check',
  ], { cwd: directory });
  assert.equal(installed.status, 0, installed.stderr);

  const planned = run(['uninstall', '--project-root', directory, '--source-root', root, '--json'], { cwd: directory });
  assert.equal(planned.status, 2);
  const plan = JSON.parse(planned.stdout);
  assert.equal(plan.mode, 'uninstall');
  assert.equal(plan.read_only, true);
  assert.equal(plan.receipt_source, HEK.receipt);
  assert.match(planned.stderr, /uninstall --yes/);
  assert.equal(fs.existsSync(path.join(directory, 'AGENTS.md')), true);
  assert.equal(fs.existsSync(path.join(directory, '.agents/skills/engineering')), true);
});

test('uninstall --json --yes removes installed assets and prints a receipt', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-uninstall-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const installed = run([
    'init', '--project', '--project-root', directory, '--source-root', root,
    '--tier', '1', '--agent', 'codex', '--json', '--yes', '--no-check',
  ], { cwd: directory });
  assert.equal(installed.status, 0, installed.stderr);

  const applied = run(['uninstall', '--project-root', directory, '--source-root', root, '--json', '--yes'], { cwd: directory });
  assert.equal(applied.status, 0, applied.stderr);
  const receipt = JSON.parse(applied.stdout);
  assert.equal(receipt.read_only, false);
  assert.ok(receipt.results.some((entry) => entry.result === 'removed'));
  assert.equal(fs.existsSync(path.join(directory, 'AGENTS.md')), false);
  assert.equal(fs.existsSync(path.join(directory, '.agents/skills/engineering')), false);
  assert.equal(fs.existsSync(path.join(directory, HEK.receipt)), false);
  assert.equal(fs.existsSync(path.join(directory, HEK.uninstallReceipt)), true);
});

test('uninstall --keep-project-facts preserves project configuration', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-uninstall-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const installed = run([
    'init', '--project', '--project-root', directory, '--source-root', root,
    '--tier', '1', '--agent', 'codex', '--json', '--yes', '--no-check',
  ], { cwd: directory });
  assert.equal(installed.status, 0, installed.stderr);

  const applied = run([
    'uninstall', '--project-root', directory, '--source-root', root,
    '--json', '--yes', '--keep-project-facts',
  ], { cwd: directory });
  assert.equal(applied.status, 0, applied.stderr);
  const receipt = JSON.parse(applied.stdout);
  assert.equal(receipt.keep_project_facts, true);
  assert.equal(fs.existsSync(path.join(directory, 'AGENTS.md')), true);
  assert.equal(fs.existsSync(path.join(directory, HEK.contextIndex)), true);
  assert.equal(fs.existsSync(path.join(directory, HEK.policy)), true);
  assert.equal(fs.existsSync(path.join(directory, HEK.core)), false);
});

test('uninstall explains how to confirm in a non-interactive shell', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-uninstall-'));
  const result = run(['uninstall', '--project-root', directory, '--source-root', root], { cwd: directory });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /uninstall --yes/);
});

test('uninstall without a receipt never deletes files it cannot verify', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-uninstall-'));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  fs.writeFileSync(path.join(directory, 'AGENTS.md'), '# Project rules\n');
  const contextIndex = path.join(directory, HEK.contextIndex);
  fs.mkdirSync(path.dirname(contextIndex), { recursive: true });
  fs.writeFileSync(contextIndex, '{"name":"mine"}\n');

  const applied = run([
    'uninstall', '--project-root', directory, '--source-root', root, '--json', '--yes',
  ], { cwd: directory });

  assert.equal(applied.status, 0, applied.stderr);
  const receipt = JSON.parse(applied.stdout);
  assert.equal(receipt.receipt_source, 'source-analysis');
  assert.deepEqual(receipt.results.filter((entry) => entry.result === 'removed'), []);
  assert.equal(fs.existsSync(path.join(directory, 'AGENTS.md')), true);
  assert.equal(fs.existsSync(path.join(directory, HEK.contextIndex)), true);
});

test('parses the repair and doctor commands', () => {
  const parsed = cliModule.parseArgs(['repair', '--agent', 'codex', '--yes', '--json']);
  assert.equal(parsed.command, 'repair');
  assert.equal(parsed.options.agent, 'codex');
  assert.equal(parsed.options.yes, true);
  assert.equal(typeof cliModule.runRepair, 'function');
  assert.equal(typeof cliModule.invokeRepair, 'function');
  assert.match(cliModule.usage(), /harness-engineering-kit doctor/);
  assert.match(cliModule.usage(), /harness-engineering-kit repair/);
});

function installHarnessProject(prefix) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  spawnSync('git', ['init', '-q'], { cwd: directory });
  const installed = run([
    'init', '--project', '--project-root', directory, '--source-root', root,
    '--tier', '1', '--agent', 'codex', '--json', '--yes', '--no-check',
  ], { cwd: directory });
  assert.equal(installed.status, 0, installed.stderr);
  return directory;
}

test('doctor prints a read-only diagnosis and never writes', () => {
  const directory = installHarnessProject('harness-doctor-');
  const skill = path.join(directory, '.agents/skills/engineering');
  fs.rmSync(skill, { recursive: true, force: true });

  const result = run(['doctor', '--project-root', directory, '--source-root', root, '--json'], { cwd: directory });
  assert.equal(result.status, 2);
  const diagnosis = JSON.parse(result.stdout);
  assert.equal(diagnosis.mode, 'diagnose');
  assert.equal(diagnosis.read_only, true);
  assert.equal(diagnosis.agent, 'codex');
  assert.equal(typeof diagnosis.environment.python.ok, 'boolean');
  assert.ok(diagnosis.findings.some((finding) => finding.id === 'skill-missing'));
  assert.equal(fs.existsSync(skill), false);
  assert.equal(fs.existsSync(path.join(directory, HEK.repairReceipt)), false);
});

test('doctor reports a healthy install without findings', () => {
  const directory = installHarnessProject('harness-doctor-healthy-');
  const result = run(['doctor', '--project-root', directory, '--source-root', root, '--json'], { cwd: directory });
  assert.equal(result.status, 0, result.stdout);
  const diagnosis = JSON.parse(result.stdout);
  assert.ok(diagnosis.status.startsWith('healthy'), diagnosis.status);
  assert.equal(fs.existsSync(path.join(directory, HEK.repairReceipt)), false);
});

test('repair --json without --yes prints the diagnosis and keeps files', () => {
  const directory = installHarnessProject('harness-repair-plan-');
  fs.rmSync(path.join(directory, '.agents/skills/engineering'), { recursive: true, force: true });

  const result = run(['repair', '--project-root', directory, '--source-root', root, '--json'], { cwd: directory });
  assert.equal(result.status, 2);
  const diagnosis = JSON.parse(result.stdout);
  assert.equal(diagnosis.read_only, true);
  assert.match(result.stderr, /repair --yes/);
  assert.equal(fs.existsSync(path.join(directory, '.agents/skills/engineering')), false);
});

test('repair --json --yes restores canonical assets and writes a receipt', () => {
  const directory = installHarnessProject('harness-repair-apply-');
  fs.rmSync(path.join(directory, '.agents/skills/engineering'), { recursive: true, force: true });
  fs.rmSync(path.join(directory, `${HEK.core}/change-lifecycle.md`), { force: true });

  const result = run([
    'repair', '--project-root', directory, '--source-root', root, '--json', '--yes',
  ], { cwd: directory });
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.mode, 'apply');
  assert.equal(receipt.read_only, false);
  assert.equal(receipt.status, 'repaired');
  assert.equal(receipt.verification.status, 'passed');
  assert.equal(fs.existsSync(path.join(directory, '.agents/skills/engineering/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(directory, `${HEK.core}/change-lifecycle.md`)), true);
  assert.equal(fs.existsSync(path.join(directory, HEK.repairReceipt)), true);
});
