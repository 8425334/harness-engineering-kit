const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd || root,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env || {}) },
  });
}

// Node refuses to spawn the .cmd shim that npm installs on Windows (EINVAL), and
// shell:true neither escapes arguments nor avoids a deprecation warning. Running
// npm's own CLI through the current interpreter sidesteps all three problems.
const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

function runNpm(args, options = {}) {
  if (fs.existsSync(npmCli)) {
    return run(process.execPath, [npmCli, ...args], options);
  }
  return run('npm', args, { ...options, shell: process.platform === 'win32' });
}

test('published package installs and runs without repository-only files', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-package-'));
  try {
    const npmEnv = { npm_config_cache: path.join(directory, 'npm-cache') };
    const packed = runNpm(['pack', '--json', '--pack-destination', directory], { env: npmEnv });
    assert.equal(packed.status, 0, packed.stderr);
    const packResults = JSON.parse(packed.stdout);
    assert.equal(packResults.length, 1);

    const includedFiles = new Set(packResults[0].files.map((entry) => entry.path));
    for (const required of [
      'bin/harness-engineering-kit.js',
      'bin/workbench/server.js',
      'bin/workbench/index.html',
      'bin/workbench/app.js',
      'bin/workbench/style.css',
      'scripts/onboard.py',
      'scripts/verify_skill.py',
      'templates/engineering/SKILL.md',
      'templates/engineering/manifest.yaml',
      'templates/GEMINI.md.template',
      'templates/openspec-schema/schema.yaml',
      'VERSION',
    ]) {
      assert.ok(includedFiles.has(required), `package is missing ${required}`);
    }
    assert.ok(![...includedFiles].some((file) => file.startsWith('tests/')), 'package must not ship its test suite');

    const archive = path.join(directory, packResults[0].filename);
    const consumer = path.join(directory, 'consumer');
    fs.mkdirSync(consumer);
    // Pin the project root. Without its own package.json npm walks up from the
    // temp directory and, if any ancestor has one, installs there instead --
    // silently reporting "up to date" while leaving node_modules absent.
    fs.writeFileSync(
      path.join(consumer, 'package.json'),
      `${JSON.stringify({ name: 'hek-consumer', version: '1.0.0', private: true }, null, 2)}\n`,
    );
    const installed = runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', archive], {
      cwd: consumer,
      env: npmEnv,
    });
    assert.equal(installed.status, 0, installed.stderr);

    const packageRoot = fs.realpathSync(path.join(consumer, 'node_modules', 'harness-engineering-kit'));
    const cli = path.join(packageRoot, 'bin', 'harness-engineering-kit.js');
    const version = run(process.execPath, [cli, '--version'], { cwd: consumer });
    assert.equal(version.status, 0, version.stderr);
    assert.equal(version.stdout.trim(), fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim());

    const target = path.join(directory, 'target-project');
    fs.mkdirSync(target);
    const planned = run(process.execPath, [
      cli, 'plan', '--project-root', target, '--source-root', packageRoot, '--tier', '1', '--json',
    ], { cwd: target });
    assert.equal(planned.status, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout);
    assert.equal(plan.status, 'fresh');
    assert.equal(fs.realpathSync.native(plan.source_root), fs.realpathSync.native(packageRoot));
    assert.ok(plan.actions.some((action) => action.target === '.hek/project/agent-policy.yaml'));
    const ui = run(process.execPath, [cli, 'ui', 'projects', '--project-root', target], { cwd: target });
    assert.equal(ui.status, 0, ui.stderr || ui.stdout);
    assert.equal(JSON.parse(ui.stdout).schema_version, 1);
    const server = spawn(process.execPath, [cli, 'ui', 'serve', '--project-root', target], {
      cwd: consumer, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    });
    const lines = createInterface({ input: server.stdout });
    try {
      const [startup] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
      const url = startup.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
      assert.ok(url, startup);
      const response = await fetch(url);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /HEK 工作台/);
    } finally {
      lines.close();
      if (server.exitCode === null && server.signalCode === null) {
        const exited = once(server, 'exit');
        server.kill();
        await exited;
      }
    }
    const removed = runNpm(['uninstall', '--ignore-scripts', '--no-audit', '--no-fund', 'harness-engineering-kit'], {
      cwd: consumer, env: npmEnv,
    });
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(fs.existsSync(packageRoot), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
