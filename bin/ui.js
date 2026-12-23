'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawnSync } = require('node:child_process');
const { readLocalVersion } = require('./local-init');

const operations = [
  'environment', 'projects', 'agents', 'doctor', 'check', 'workspace', 'workspace-status',
  'changes', 'change', 'receipts', 'handoff', 'local-plan', 'local-apply', 'init-plan', 'init-apply',
  'repair-plan', 'repair-apply', 'uninstall-plan', 'uninstall-apply',
];
const pythonEnvironment = { PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', OPENSPEC_TELEMETRY: '0' };

function locateCommand(name) {
  if (process.platform === 'win32') {
    const extensions = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
    for (const entry of [process.cwd(), ...(process.env.PATH || '').split(path.delimiter)]) {
      if (!entry) continue;
      const directory = entry.replace(/^"(.*)"$/, '$1');
      for (const extension of extensions) {
        const candidate = path.resolve(directory, `${name}${extension.toLowerCase()}`);
        try {
          if (fs.statSync(candidate).isFile()) return candidate;
        } catch {
          // A missing or inaccessible PATH entry does not prevent other probes.
        }
      }
    }
    return null;
  }
  const result = spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'hek', name], {
    encoding: 'utf8', timeout: 5000, windowsHide: true,
  });
  return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : null;
}

function environment(root, version, findPython) {
  let python;
  try {
    const runtime = findPython();
    const probe = spawnSync(runtime.command, [...runtime.args, '-c', 'import sys; print(sys.executable)'], {
      timeout: 5000, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...pythonEnvironment },
    });
    python = { path: probe.status === 0 ? probe.stdout.trim() : runtime.command, version: runtime.version, ok: true };
  } catch (error) {
    python = { path: null, version: null, ok: false, remedy: error.message };
  }
  const gitProbe = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  const git = { path: locateCommand('git'), version: /git version (\S+)/.exec(gitProbe.stdout || '')?.[1] || null, ok: gitProbe.status === 0 };
  if (!git.ok) git.remedy = 'Install Git and add it to PATH.';
  const node = { path: process.execPath, version: process.versions.node, ok: Number(process.versions.node.split('.')[0]) >= 18 };
  const windows = process.platform === 'win32';
  const probe = spawnSync(windows ? 'openspec --version' : 'openspec', windows ? [] : ['--version'], {
    shell: windows, timeout: 5000, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...pythonEnvironment },
  });
  const specVersion = /\b(\d+)\.(\d+)\.(\d+)\b/.exec(probe.stdout || '');
  const specOk = probe.status === 0 && specVersion && (Number(specVersion[1]) > 1 || (specVersion[1] === '1' && Number(specVersion[2]) >= 12));
  const openspec = { path: locateCommand('openspec'), version: specVersion?.[0] || null, ok: Boolean(specOk) };
  if (!openspec.ok) openspec.remedy = 'Install @fission-ai/openspec@1.12.0 with Node.js 20.19 or newer.';
  return { kit_version: version, kit_root: root, git, node, python, openspec };
}

function execute(executable, args, cwd, writes) {
  return new Promise((resolve) => {
    execFile(executable, args, {
      cwd, timeout: writes ? 0 : 60000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, ...pythonEnvironment },
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  });
}

function commandFor(operation, options, projectRoot) {
  const target = projectRoot ? ['--project-root', projectRoot] : [];
  const agent = options.agent ? ['--agent', options.agent] : [];
  const tier = options.tier ? ['--tier', options.tier] : [];
  if (operation === 'agents') return ['agents'];
  if (operation === 'doctor') return ['doctor', ...target, ...agent, ...tier];
  if (operation === 'check') return ['check', '--read-only', ...target, ...agent];
  if (operation === 'handoff') return ['handoff', ...target, ...agent, ...tier];
  if (operation === 'workspace' || operation === 'workspace-status') {
    const roots = options.root || (projectRoot ? [projectRoot] : []);
    return ['workspace', operation === 'workspace' ? 'verify' : 'status',
      ...roots.flatMap((root) => ['--root', path.resolve(root)]), ...(options.depth ? ['--depth', options.depth] : [])];
  }

  const [kind, step] = operation.split('-');
  const confirmation = step === 'apply' ? ['--yes', '--plan-id', options.planId] : ['--plan'];
  if (kind === 'local') return ['init', ...target, ...agent, ...confirmation];
  if (kind === 'init') {
    const identity = [
      ['--unit-id', options.unitId], ['--workspace-id', options.workspaceId],
      ['--unit-kind', options.unitKind], ['--repo-url', options.repoUrl],
    ].flatMap(([flag, value]) => value ? [flag, value] : []);
    return ['init', '--project', ...target, ...agent, ...tier, ...identity, ...confirmation];
  }
  if (kind === 'repair') return ['repair', ...target, ...agent, ...tier, ...confirmation];
  return ['uninstall', ...target, ...agent, ...tier, ...confirmation, ...(options.keepProjectFacts ? ['--keep-project-facts'] : [])];
}

function reply(operation, status, data, errors, exitCode) {
  console.log(JSON.stringify({ schema_version: 1, operation, status, data, errors, exit_code: exitCode }));
  return exitCode;
}

async function run(options, { packageRoot, version, findPython }) {
  const operation = options.help ? 'help' : options.version ? 'version' : options.subcommand || 'help';
  const writes = operation.endsWith('-apply');
  try {
    if (operation === 'help') return reply(operation, 'ok', { operations }, [], 0);
    if (operation === 'version') return reply(operation, 'ok', { kit_version: version }, [], 0);
    if (!operations.includes(operation) || options.positionals?.length || options.rest?.length) {
      throw new Error(`Unsupported HEK UI operation: ${operation}`);
    }
    if (operation === 'environment') return reply(operation, 'ok', environment(packageRoot, version, findPython), [], 0);
    const projectRoot = options.projectRoot ? fs.realpathSync.native(options.projectRoot) : null;
    const needsExplicitProject = /^(local|init|repair|uninstall)-|^(changes?|check|doctor|handoff|receipts)$/.test(operation);
    if (needsExplicitProject && !projectRoot) throw new Error('Pass the selected repository with --project-root.');
    if (needsExplicitProject && !fs.existsSync(path.join(projectRoot, '.git'))) {
      throw new Error('Select a Git repository root.');
    }
    if (writes && !/^[0-9a-f]{64}$/.test(options.planId || '')) {
      return reply(operation, 'confirmation-required', null, ['Pass --plan-id from the current preview.'], 2);
    }
    const query = ['projects', 'changes', 'change', 'receipts'].includes(operation);
    const localWrite = operation === 'local-apply';
    const runtime = query || localWrite ? findPython() : { command: process.execPath, args: [] };
    let args;
    if (query) {
      args = [...runtime.args, path.join(packageRoot, 'scripts', 'ui_query.py'), operation, '--root', projectRoot || process.cwd()];
      if (operation === 'projects') {
        for (const extra of options.root || []) args.push('--additional-root', path.resolve(extra));
      }
      if (options.change) args.push('--change', options.change);
      if (options.phase) args.push('--phase', options.phase);
    } else if (localWrite) {
      args = [...runtime.args, path.join(packageRoot, 'scripts', 'project_operation.py'), '--node', process.execPath,
        '--project-root', projectRoot, '--plan-id', options.planId];
      if (options.agent) args.push('--agent', options.agent);
    } else {
      args = [path.join(packageRoot, 'bin', 'harness-engineering-kit.js'), ...commandFor(operation, options, projectRoot), '--json'];
    }
    const { error, stdout, stderr } = await execute(runtime.command, args, process.cwd(), writes);
    const exitCode = error ? (error.signal === 'SIGINT' ? 130 : typeof error.code === 'number' ? error.code : 2) : 0;
    let data;
    try {
      data = JSON.parse(stdout);
    } catch {
      const status = error?.killed ? 'timeout' : exitCode === 130 ? 'cancelled' : 'error';
      return reply(operation, status, null, [stderr.trim() || error?.message || 'Missing machine-readable result.'], exitCode || 2);
    }
    if (operation === 'projects' && Array.isArray(data.projects)) {
      for (const project of data.projects) project.local_version = readLocalVersion(project.path);
    }
    const errors = data.errors || data.check?.failures || data.gate?.errors || [];
    const plan = operation.endsWith('-plan');
    if (plan) {
      const actionable = operation === 'repair-plan' ? data.repairs?.length : exitCode === 0;
      data.can_apply = Boolean(data.plan_id && !data.blocked && actionable);
    }
    let status = operation.endsWith('-plan') ? 'preview' : 'ok';
    if (exitCode === 130) status = 'cancelled';
    else if (data.error_code === 'plan.changed') status = 'plan-changed';
    else if (data.error_code || data.status === 'error') status = 'error';
    else if (writes && exitCode && Array.isArray(data.results)) status = 'partially-applied';
    else if (plan && data.can_apply) status = 'preview';
    else if (data.blocked) status = 'blocked';
    else if (exitCode) status = 'blocked';
    return reply(operation, status, data, errors, exitCode);
  } catch (error) {
    return reply(operation, 'error', null, [error.message], 2);
  }
}

module.exports = { operations, reply, run };
