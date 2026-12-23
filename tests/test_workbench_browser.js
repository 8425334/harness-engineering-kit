const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const test = require('node:test');
const { chromium } = require('playwright-core');

test('browser workbench previews, confirms, stops the batch and resumes with current state', { timeout: 90000 }, async (t) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hek 浏览器测试 '));
  const workspace = path.join(fixture, 'workspace');
  const external = path.join(fixture, '外部 项目');
  for (const repo of [path.join(workspace, 'alpha'), path.join(workspace, 'beta'), external]) {
    fs.mkdirSync(repo, { recursive: true });
    const git = spawnSync('git', ['init', '-q', repo], { encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
  }
  const openspec = path.resolve(__dirname, '../openspec');
  const planning = path.join(workspace, 'alpha', 'openspec');
  fs.mkdirSync(planning, { recursive: true });
  fs.copyFileSync(path.join(openspec, 'config.yaml'), path.join(planning, 'config.yaml'));
  fs.cpSync(path.join(openspec, 'schemas'), path.join(planning, 'schemas'), { recursive: true });
  const example = 'workbench-fixture';
  const change = path.join(planning, 'changes', example);
  fs.mkdirSync(path.join(change, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(change, '.openspec.yaml'), 'schema: harness-engineering\n');
  fs.writeFileSync(path.join(change, 'governance.json'), JSON.stringify({ change_id: example, project_root: '.', events: [] }));
  fs.writeFileSync(path.join(change, 'tasks.md'), '## 1. Verification\n\n- [x] 1.1 Test the fixture\n');
  fs.writeFileSync(path.join(change, 'evidence', 'verification.md'), '# Test fixture\n');
  const data = path.join(fixture, 'user-data');
  const child = spawn(process.execPath, [path.resolve(__dirname, '../bin/harness-engineering-kit.js'),
    'ui', 'serve', '--project-root', workspace], {
    env: { ...process.env, LOCALAPPDATA: data, XDG_DATA_HOME: data }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  const lines = createInterface({ input: child.stdout });
  let browser;
  t.after(async () => {
    if (browser) await browser.close();
    lines.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    fs.rmSync(fixture, { recursive: true, force: true });
  });
  const [startup] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  browser = await chromium.launch({ executablePath: process.env.HEK_TEST_BROWSER || undefined });
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(startup.match(/http:\/\/127\.0\.0\.1:\d+\//)[0]);
  await page.getByRole('checkbox', { name: '选择 alpha' }).waitFor();
  await page.getByRole('button', { name: '运行环境' }).click();
  await page.getByText(/应用 .*Kit/).waitFor();
  await page.getByRole('button', { name: '仓库', exact: true }).click();
  await page.getByRole('checkbox', { name: '选择所有仓库' }).check();
  await page.getByLabel('操作', { exact: true }).selectOption('init');
  await page.locator('#git-add').check();
  await page.getByRole('button', { name: '生成预览' }).click();
  await page.getByText('预览就绪').last().waitFor();

  const firstWrite = page.waitForRequest((request) => request.postDataJSON()?.operation === 'init-apply');
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/operation', async (route) => {
    if (route.request().postDataJSON()?.operation === 'init-apply') await hold;
    await route.continue();
  });
  await page.getByRole('button', { name: '应用已确认的预览' }).click();
  await firstWrite;
  await page.getByRole('button', { name: '停止后续任务' }).click();
  release();
  await page.getByText('已停止后续任务，完成 1/2').waitFor();
  assert.match(await page.locator('#project-list tr').nth(0).innerText(), /1\.0\.0/);
  assert.doesNotMatch(await page.locator('#project-list tr').nth(1).innerText(), /1\.0\.0/);
  const staged = spawnSync('git', ['-C', path.join(workspace, 'alpha'), 'diff', '--cached', '--name-only'], { encoding: 'utf8' });
  assert.match(staged.stdout, /CLAUDE\.md/);

  await page.reload();
  await page.getByRole('checkbox', { name: '选择 beta' }).check();
  await page.getByLabel('操作', { exact: true }).selectOption('init');
  await page.getByRole('button', { name: '生成预览' }).click();
  await page.getByRole('button', { name: '应用已确认的预览' }).click();
  await page.getByText('已处理 1 个仓库，请查看逐仓结果').waitFor();
  assert.match(await page.locator('#project-list tr').nth(1).innerText(), /1\.0\.0/);

  await page.getByLabel('操作', { exact: true }).selectOption('receipts');
  await page.getByRole('button', { name: '运行所选操作' }).click();
  await page.getByText(/\.hek\/state\/repair\.json · 缺失/).waitFor();

  await page.getByRole('button', { name: '变更治理' }).click();
  await page.getByRole('button', { name: '检查门禁' }).click();
  await page.getByText(/OpenSpec 任务 \d+\/\d+/).waitFor();
  await page.getByText('HEK ARCHIVE 门禁 · 阻断').waitFor();
  await page.getByText(/review-evidence\.json must be a valid JSON object/).waitFor();
  await page.getByText('证据与治理材料').click();
  await page.getByText(`存在 · openspec/changes/${example}/evidence/verification.md`).waitFor();

  const gamma = path.join(workspace, 'gamma');
  fs.mkdirSync(gamma, { recursive: true });
  spawnSync('git', ['init', '-q', gamma], { encoding: 'utf8' });
  await page.getByRole('button', { name: '仓库', exact: true }).click();
  await page.getByRole('button', { name: '刷新数据' }).click();
  await page.getByRole('checkbox', { name: '选择 gamma' }).waitFor();
  await page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: '选择 gamma' }) })
    .getByRole('button', { name: '一键接入', exact: true }).click();
  await page.locator('#quick-result').waitFor();
  assert.ok(fs.existsSync(path.join(gamma, '.hek', 'state', 'onboarding.json')));
  await page.getByLabel('Git 仓库根目录的绝对路径').fill(external);
  await page.getByRole('button', { name: '添加并一键接入', exact: true }).click();
  await page.getByRole('checkbox', { name: '选择 外部 项目' }).waitFor();
  assert.ok(fs.existsSync(path.join(external, '.hek', 'state', 'onboarding.json')));
  await page.reload();
  const externalRow = page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: '选择 外部 项目' }) });
  await externalRow.getByRole('button', { name: '移出列表' }).click();
  await externalRow.waitFor({ state: 'detached' });
  assert.ok(fs.existsSync(path.join(external, '.hek', 'state', 'onboarding.json')));
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
});
