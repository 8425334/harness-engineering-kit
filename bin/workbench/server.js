'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { operations, reply } = require('../ui');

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

const staticFiles = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const optionFlags = {
  agent: '--agent', tier: '--tier', unitId: '--unit-id', unitKind: '--unit-kind',
  workspaceId: '--workspace-id', repoUrl: '--repo-url', planId: '--plan-id', phase: '--phase', change: '--change',
};
const workspaceOperations = new Set(['projects', 'workspace', 'workspace-status']);
const cli = path.join(__dirname, '..', 'harness-engineering-kit.js');
const version = require('../../package.json').version;
const runGit = promisify(execFile);

function respond(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function invoke(args, writes) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [cli, 'ui', ...args], {
      windowsHide: true, timeout: writes ? 0 : 120000, maxBuffer: 12 * 1024 * 1024,
    }, (error, stdout) => {
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(error?.killed ? 'HEK operation timed out.' : 'HEK returned no result. Recheck the repository and its receipts.'));
      }
    });
  });
}

async function readRequest(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8192) throw new Error('Request exceeds the size limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function launchRepository(root, project) {
  return project === root || (!fs.existsSync(path.join(root, '.git')) && path.dirname(project) === root);
}

function projectInScope(root, project, registered) {
  if (typeof project !== 'string' || !path.isAbsolute(project)) throw new Error('Select a repository.');
  const resolved = fs.realpathSync.native(project);
  if ((!launchRepository(root, resolved) && !registered.has(resolved)) || !fs.existsSync(path.join(resolved, '.git'))) {
    throw new Error('请选择已发现的 Git 仓库，或先添加外部项目。');
  }
  return resolved;
}

function repositoryRegistry(root) {
  const scope = createHash('sha256').update(root).digest('hex');
  const directory = () => path.join(userDataDirectory(), 'workbenches', scope);
  const filename = (repo) => `${createHash('sha256').update(repo).digest('hex')}.json`;
  return {
    entries() {
      const base = directory();
      const repos = new Set();
      if (!fs.existsSync(base)) return repos;
      for (const file of fs.readdirSync(base, { withFileTypes: true })) {
        if (!file.isFile() || !/^[0-9a-f]{64}\.json$/.test(file.name)) continue;
        try {
          const value = JSON.parse(fs.readFileSync(path.join(base, file.name), 'utf8'));
          if (typeof value === 'string' && path.isAbsolute(value) && filename(value) === file.name) repos.add(value);
        } catch (error) {
          if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
        }
      }
      return repos;
    },
    add(repo) {
      const base = directory();
      const relative = path.relative(repo, base);
      if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
        throw new Error('工作台清单须保存在项目仓库之外。');
      }
      fs.mkdirSync(base, { recursive: true, mode: 0o700 });
      const pending = path.join(base, `.${randomUUID()}.tmp`);
      try {
        fs.writeFileSync(pending, JSON.stringify(repo), { flag: 'wx', mode: 0o600 });
        fs.renameSync(pending, path.join(base, filename(repo)));
      } finally {
        fs.rmSync(pending, { force: true });
      }
    },
    remove(repo) {
      fs.rmSync(path.join(directory(), filename(repo)), { force: true });
    },
  };
}

async function validateRepository(project) {
  if (typeof project !== 'string' || project.length > 2048 || !path.isAbsolute(project) || project.includes('\0')) {
    throw new Error('请输入本机 Git 仓库根目录的绝对路径。');
  }
  let repo;
  try {
    repo = fs.realpathSync.native(project);
    const args = ['-C', repo, 'rev-parse', '--show-toplevel'];
    const { stdout } = await runGit('git', args, { windowsHide: true, timeout: 5000 });
    if (fs.realpathSync.native(stdout.trimEnd()) !== repo || !fs.existsSync(path.join(repo, '.git'))) throw new Error();
  } catch {
    throw new Error('无法读取该目录的 Git 仓库。请确认路径是仓库根目录，并且 Git 可用。');
  }
  const parent = path.dirname(repo);
  if (parent !== repo) {
    const enclosing = await runGit('git', ['-C', parent, 'rev-parse', '--is-inside-work-tree'],
      { windowsHide: true, timeout: 5000 }).catch((error) => {
      if (error.code !== 128) throw error;
      return null;
    });
    if (enclosing?.stdout.trim() === 'true') throw new Error('该仓库位于另一个 Git 仓库内，请选择独立仓库根目录。');
  }
  return repo;
}

async function quickOnboard(project) {
  if (await validateRepository(project) !== project) throw new Error('仓库路径已变更，请重新选择项目。');
  const options = ['--project-root', project, '--tier', '1'];
  const plan = await invoke(['init-plan', ...options], false);
  if (!plan.data?.can_apply) return plan;
  if (plan.data.status !== 'fresh') {
    return { ...plan, status: 'blocked', exit_code: 2, errors: ['一键接入只用于首次项目接入。现有项目请使用接入与维护中的预览。'] };
  }
  return invoke(['init-apply', ...options, '--plan-id', plan.data.plan_id], true);
}

function operationArguments(input, root, registered) {
  if (!input || typeof input !== 'object' || !operations.includes(input.operation)) throw new Error('Unknown workbench operation.');
  const args = [input.operation];
  if (workspaceOperations.has(input.operation)) {
    if (input.operation === 'projects' || registered.size === 0) args.push('--project-root', root);
    else {
      const hasLocalRepo = fs.existsSync(path.join(root, '.git')) || fs.readdirSync(root, { withFileTypes: true })
        .some((entry) => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, '.git')));
      if (hasLocalRepo) args.push('--root', root);
    }
    for (const project of registered) args.push('--root', project);
  } else if (!['agents', 'environment'].includes(input.operation)) args.push('--project-root', projectInScope(root, input.project, registered));
  for (const [key, flag] of Object.entries(optionFlags)) {
    const value = input[key];
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || value.length > 2048 || value.startsWith('-') || value.includes('\0')) {
      throw new Error(`Invalid value for ${flag}.`);
    }
    args.push(`${flag}=${value}`);
  }
  if (input.keepProjectFacts === true && input.operation.startsWith('uninstall-')) args.push('--keep-project-facts');
  if (input.gitAdd === true && input.operation.startsWith('init-')) args.push('--git-add');
  return args;
}

function workbench(root) {
  const token = randomBytes(32).toString('hex');
  const activeWrites = new Set();
  const registry = repositoryRegistry(root);
  const server = http.createServer(async (request, response) => {
    const host = `127.0.0.1:${server.address()?.port}`;
    const origin = `http://${host}`;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (request.headers.host !== host || request.headers['sec-fetch-site'] === 'cross-site'
        || (request.headers.origin && request.headers.origin !== origin)) {
      respond(response, 403, { errors: ['Use the local workbench address.'] });
      return;
    }
    if (request.method === 'GET' && Object.hasOwn(staticFiles, request.url)) {
      const [filename, type] = staticFiles[request.url];
      response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      response.end(fs.readFileSync(path.join(__dirname, filename)));
      return;
    }
    if (request.method === 'GET' && request.url === '/api/session') {
      respond(response, 200, { token, root, app_version: version });
      return;
    }
    if (request.method !== 'POST' || request.url !== '/api/operation') {
      respond(response, 404, { errors: ['Unknown workbench route.'] });
      return;
    }
    if (request.headers.origin !== origin || request.headers['x-hek-session'] !== token
        || request.headers['content-type'] !== 'application/json') {
      respond(response, 403, { errors: ['The workbench session could not be verified. Reload the page.'] });
      return;
    }
    let input;
    try {
      input = await readRequest(request);
      const registered = registry.entries();
      if (input?.operation === 'remove-project') {
        if (registered.has(input.project)) registry.remove(input.project);
        respond(response, 200, { status: 'ok' });
        return;
      }
      const adding = ['add-project', 'add-and-onboard'].includes(input?.operation);
      if (adding) {
        input.project = await validateRepository(input.project);
        if (!launchRepository(root, input.project) && !registered.has(input.project)) registry.add(input.project);
        registered.add(input.project);
        if (input.operation === 'add-project') {
          respond(response, 200, { status: 'ok', data: { project: input.project } });
          return;
        }
      }
      const available = new Set([...registered].filter((project) => {
        try { return projectInScope(root, project, registered) === project; } catch { return false; }
      }));
      const quick = ['quick-onboard', 'add-and-onboard'].includes(input?.operation);
      const args = quick ? null : operationArguments(input, root, available);
      const writes = quick || input.operation.endsWith('-apply');
      const project = quick ? projectInScope(root, input.project, available) : writes ? args[2] : null;
      if (project && activeWrites.has(project)) {
        respond(response, 409, { errors: ['A write is already running for this repository.'] });
        return;
      }
      if (project) activeWrites.add(project);
      try {
        const result = quick ? await quickOnboard(project) : await invoke(args, writes);
        if (input.operation === 'projects' && Array.isArray(result.data?.projects)) {
          result.data.projects = result.data.projects.filter(({ path: projectPath }) => {
            try { return !!projectInScope(root, projectPath, available); } catch { return false; }
          });
          for (const item of result.data.projects) item.external = !launchRepository(root, item.path);
          result.data.unavailable = [...registered].filter((item) => !available.has(item));
        }
        if (writes) console.log(`${new Date().toISOString()} ${input.operation} ${result.status}`);
        respond(response, 200, quick ? { ...result, project } : result);
      } finally {
        if (project) activeWrites.delete(project);
      }
    } catch (error) {
      respond(response, 400, { operation: input?.operation, errors: [error.message] });
    }
  });
  return server;
}

async function start(options) {
  let root;
  try {
    if (options.positionals?.length || options.rest?.length) throw new Error('Usage: hek ui serve [--project-root <directory>]');
    root = fs.realpathSync.native(options.projectRoot || process.cwd());
    if (!fs.statSync(root).isDirectory()) throw new Error('Select a directory.');
  } catch (error) {
    return reply('serve', 'error', null, [error.message], 2);
  }
  return new Promise((resolve) => {
    const server = workbench(root);
    const stop = () => {
      server.close(() => resolve(0));
      server.closeIdleConnections?.();
    };
    server.once('error', (error) => resolve(reply('serve', 'error', null, [error.message], 2)));
    server.once('close', () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    });
    server.listen(0, '127.0.0.1', () => {
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      console.log(`HEK UI ${version}  http://127.0.0.1:${server.address().port}/`);
    });
  });
}

module.exports = { start };
