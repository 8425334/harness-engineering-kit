'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

function resolveExistingPrefix(directory) {
  try {
    return fs.realpathSync.native(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(directory);
    if (parent === directory) throw error;
    return path.join(resolveExistingPrefix(parent), path.basename(directory));
  }
}

function userDataDirectory() {
  const base = (process.platform === 'win32' ? process.env.LOCALAPPDATA : process.env.XDG_DATA_HOME)
    || path.join(os.homedir(), '.local', 'share');
  return resolveExistingPrefix(path.resolve(base, 'hek'));
}

function localProjectDirectory(projectRoot) {
  const root = fs.realpathSync.native(projectRoot);
  const key = createHash('sha256').update(root).digest('hex');
  const directory = resolveExistingPrefix(path.join(userDataDirectory(), 'projects', key));
  const relative = path.relative(root, directory);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
    throw new Error('本地配置必须位于仓库目录之外。');
  }
  return directory;
}

function readLocalVersion(projectRoot) {
  try {
    const directory = localProjectDirectory(projectRoot);
    if (!fs.lstatSync(path.join(directory, 'AGENTS.md')).isFile()) return null;
    const state = path.join(directory, 'installation.json');
    if (!fs.lstatSync(state).isFile()) return null;
    const installed = JSON.parse(fs.readFileSync(state, 'utf8'));
    return typeof installed?.version === 'string' ? installed.version : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function fileState(filename) {
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat) return 'absent';
  if (!stat.isFile()) return `type:${stat.mode}`;
  return createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
}

function planLocalInit(projectRoot, sourceRoot, agent) {
  projectRoot = fs.realpathSync.native(projectRoot);
  const marker = fs.statSync(path.join(projectRoot, '.git'), { throwIfNoEntry: false });
  if (!marker?.isDirectory() && !marker?.isFile()) {
    throw new Error(`请选择 Git 仓库根目录：${projectRoot}`);
  }
  const directory = localProjectDirectory(projectRoot);
  const version = fs.readFileSync(path.join(sourceRoot, 'VERSION'), 'utf8').trim();
  const guidance = path.join(sourceRoot, 'core', 'harness-engineering.md');
  const template = path.join(sourceRoot, 'templates', 'local-agents.md');
  for (const file of [guidance, template]) fs.accessSync(file, fs.constants.R_OK);
  const plan = {
    schema_version: 1,
    mode: 'local',
    read_only: true,
    project_root: projectRoot,
    entry: path.join(directory, 'AGENTS.md'),
    source_root: sourceRoot,
    template,
    guidance,
    installed_version: readLocalVersion(projectRoot),
    source_version: version,
    agent: agent?.id || null,
  };
  const files = [template, guidance, plan.entry, path.join(directory, 'installation.json')];
  plan.plan_id = createHash('sha256').update(JSON.stringify([plan, files.map(fileState)])).digest('hex');
  return plan;
}

function applyLocalInit(plan) {
  const directory = localProjectDirectory(plan.project_root);
  if (path.join(directory, 'AGENTS.md') !== plan.entry) {
    throw new Error('本地配置目录已变更，请重新运行 hek init。');
  }
  const current = planLocalInit(plan.project_root, plan.source_root, { id: plan.agent });
  if (current.plan_id !== plan.plan_id) {
    const error = new Error('本地接入计划已变更，请重新预览。');
    error.code = 'plan.changed';
    throw error;
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let entryAction = 'created';
  try {
    fs.copyFileSync(plan.template, plan.entry, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!fs.lstatSync(plan.entry).isFile()) throw new Error(`本地入口不是普通文件：${plan.entry}`);
    entryAction = 'preserved';
  }

  const pending = path.join(directory, `.${randomUUID()}.json`);
  try {
    fs.writeFileSync(pending, JSON.stringify({ version: plan.source_version, project_root: plan.project_root }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(pending, path.join(directory, 'installation.json'));
  } finally {
    fs.rmSync(pending, { force: true });
  }
  return { ...plan, read_only: false, entry_action: entryAction };
}

function localAgentPrompt(plan, prompt) {
  return [
    '以当前仓库的原生指令为准。',
    `请读取此仓库的本机个人指令文件「${plan.entry}」，并将其作为补充。`,
    `需要 Harness 方法论时，从「${plan.guidance}」开始阅读。`,
    '本次是本地接入。只加载这些资料，不要执行项目模式初始化或为此次接入写入仓库。等待用户提出具体任务。',
    prompt,
  ].filter(Boolean).join(' ');
}

module.exports = { applyLocalInit, localAgentPrompt, planLocalInit, readLocalVersion, userDataDirectory };
