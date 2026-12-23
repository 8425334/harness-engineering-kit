const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const test = require('node:test');

const cli = path.resolve(__dirname, '../bin/harness-engineering-kit.js');

test('workbench limits repositories to its launch and registered projects and confirms writes', { timeout: 45000 }, async (t) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hek workbench 测试 '));
  const workspace = path.join(fixture, 'workspace');
  const repo = path.join(workspace, 'alpha repo');
  const external = path.join(fixture, 'external');
  const nested = path.join(external, 'nested');
  const sibling = path.join(fixture, 'sibling');
  for (const project of [repo, external, nested, sibling]) {
    fs.mkdirSync(project, { recursive: true });
    const git = spawnSync('git', ['init', '-q', project], { encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
  }
  const userData = path.join(fixture, 'user-data');
  let stopServer;
  t.after(async () => {
    if (stopServer) await stopServer();
    fs.rmSync(fixture, { recursive: true, force: true });
  });
  async function startServer() {
    const child = spawn(process.execPath, [cli, 'ui', 'serve', '--project-root', workspace], {
      env: { ...process.env, LOCALAPPDATA: userData, XDG_DATA_HOME: userData },
      stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    });
    const stream = createInterface({ input: child.stdout });
    stopServer = async () => {
      stream.close();
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    };
    const [line] = await once(stream, 'line', { signal: AbortSignal.timeout(10000) });
    const origin = new URL(line.match(/http:\/\/127\.0\.0\.1:\d+\//)[0]).origin;
    const session = await (await fetch(`${origin}/api/session`)).json();
    return { origin, session };
  }
  let { origin, session } = await startServer();
  const landing = await fetch(origin);
  assert.equal(landing.status, 200);
  assert.match(await landing.text(), /HEK 工作台/);
  assert.match(landing.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const asset of ['app.js', 'style.css']) assert.equal((await fetch(`${origin}/${asset}`)).status, 200);
  async function call(input, headers = {}) {
    return fetch(`${origin}/api/operation`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-HEK-Session': session.token, ...headers },
      body: JSON.stringify(input),
    });
  }
  assert.equal((await call({ operation: 'projects' }, { Origin: 'https://example.invalid' })).status, 403);
  assert.equal((await call({ operation: 'projects' }, { 'X-HEK-Session': 'expired' })).status, 403);
  assert.equal((await call({ operation: 'init-plan', project: external })).status, 400);
  const projects = await (await call({ operation: 'projects' })).json();
  assert.deepEqual(projects.data.projects.map((item) => item.path), [fs.realpathSync.native(repo)]);

  const project = { project: repo, agent: 'claude', tier: '1', gitAdd: true };
  const missing = await (await call({ ...project, operation: 'init-apply' })).json();
  assert.equal(missing.status, 'confirmation-required');
  const first = await (await call({ ...project, operation: 'init-plan' })).json();
  assert.equal(first.data.can_apply, true, JSON.stringify(first));
  const applied = await (await call({ ...project, operation: 'init-apply', planId: first.data.plan_id })).json();
  assert.ok(['ok', 'partially-applied'].includes(applied.status), JSON.stringify(applied));
  assert.ok(fs.existsSync(path.join(repo, '.hek', 'state', 'onboarding.json')));
  const staged = spawnSync('git', ['-C', repo, 'diff', '--cached', '--name-only'], { encoding: 'utf8' });
  assert.deepEqual(staged.stdout.trim().split(/\r?\n/), ['CLAUDE.md']);
  const stale = await (await call({ ...project, operation: 'init-apply', planId: first.data.plan_id })).json();
  assert.equal(stale.status, 'plan-changed');

  const receiptDir = path.join(repo, '.hek', 'state');
  fs.mkdirSync(receiptDir, { recursive: true });
  const receipt = path.join(receiptDir, 'repair.json');
  const contents = '{"status":"partially-repaired","results":[{"result":"failed"}]}';
  fs.writeFileSync(receipt, contents);
  const reports = await (await call({ ...project, operation: 'receipts' })).json();
  assert.equal(reports.data.receipts[1].data.status, 'partially-repaired');
  assert.equal(fs.readFileSync(receipt, 'utf8'), contents);

  const invalid = await call({ operation: 'add-project', project: path.join(external, '.git') });
  assert.equal(invalid.status, 400);
  assert.equal((await call({ operation: 'add-project', project: nested })).status, 400);
  const added = await (await call({ operation: 'add-project', project: external })).json();
  assert.equal(added.status, 'ok');
  assert.equal(fs.existsSync(path.join(external, '.hek')), false);
  const inventory = await (await call({ operation: 'projects' })).json();
  assert.deepEqual(inventory.data.projects.filter((item) => item.external).map((item) => item.path), [fs.realpathSync.native(external)]);
  const onboarded = await (await call({ operation: 'quick-onboard', project: external })).json();
  assert.ok(['ok', 'partially-applied'].includes(onboarded.status), JSON.stringify(onboarded));
  assert.ok(fs.existsSync(path.join(external, '.hek', 'state', 'onboarding.json')));
  const second = await (await call({ operation: 'quick-onboard', project: external })).json();
  assert.equal(second.status, 'blocked');

  await stopServer();
  ({ origin, session } = await startServer());
  const restarted = await (await call({ operation: 'projects' })).json();
  assert.deepEqual(restarted.data.projects.filter((item) => item.external).map((item) => item.path), [fs.realpathSync.native(external)]);
  assert.equal((await call({ operation: 'receipts', project: sibling })).status, 400);
  await call({ operation: 'remove-project', project: fs.realpathSync.native(external) });
  assert.equal((await call({ operation: 'receipts', project: external })).status, 400);
  assert.ok(fs.existsSync(path.join(external, '.hek', 'state', 'onboarding.json')));
});
