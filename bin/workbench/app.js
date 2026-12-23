'use strict';

const $ = (id) => document.getElementById(id);
const titles = { projects: '仓库', federation: '联邦', changes: '变更治理', environment: '运行环境' };
const writeOperations = new Set(['init', 'repair', 'uninstall']);
const labels = {
  ok: '完成', preview: '预览就绪', blocked: '阻断', error: '失败', 'plan-changed': '计划已变更，请重新预览',
  'partially-applied': '部分成功，请查看回执', passed: '通过', failed: '失败', pass: '通过', unknown: '待校验',
  missing: '缺失', available: '可用', unreadable: '无法读取',
};
const state = { view: 'projects', projects: [], unavailable: [], selected: new Set(), edits: new Map(), plans: [], busy: false, stop: false, generation: 0 };

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function notice(message, error = false) {
  $('notice').textContent = message;
  $('notice').dataset.error = String(error);
}

function nameOf(project) {
  return project.split(/[\\/]/).pop();
}

async function api(operation, options = {}) {
  const response = await fetch('/api/operation', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HEK-Session': state.session.token },
    body: JSON.stringify({ operation, ...options }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.errors?.join(' ') || '无法读取 HEK 结果');
  return result;
}

function addList(parent, items) {
  if (!items?.length) return;
  const list = element('ul');
  for (const item of items) list.append(element('li', item));
  parent.append(list);
}

function details(parent, title, value) {
  const view = element('details');
  view.append(element('summary', title), element('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));
  parent.append(view);
}

function textInput(container, text, value, update) {
  const label = element('label', text);
  const input = element('input');
  input.value = value;
  input.addEventListener('input', () => { update(input.value.trim()); resetPlans(); });
  label.append(input);
  container.append(label);
}

function resetPlans() {
  state.plans = [];
  $('apply').hidden = true;
  $('operation-results').replaceChildren();
}

function renderForm() {
  const kind = $('operation').value;
  $('tier-field').hidden = !['init', 'repair', 'uninstall', 'doctor', 'handoff'].includes(kind);
  $('workspace-field').hidden = kind !== 'init';
  $('keep-field').hidden = kind !== 'uninstall';
  $('git-add-field').hidden = kind !== 'init';
  $('identity-fields').replaceChildren();
  if (kind === 'init') {
    for (const project of state.selected) {
      const defaults = { unitId: '', unitKind: 'backend', repoUrl: '' };
      const id = nameOf(project).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      if (id.length >= 2) defaults.unitId = id.slice(0, 64);
      const draft = state.edits.get(project) || defaults;
      state.edits.set(project, draft);
      const block = element('div', undefined, 'identity-row');
      const fields = element('div', undefined, 'form-grid');
      block.append(element('h3', nameOf(project)), fields);
      textInput(fields, '单元 ID', draft.unitId, (value) => { draft.unitId = value; });
      const label = element('label', '单元类型');
      const select = element('select');
      for (const kind of ['backend', 'frontend', 'mobile', 'library', 'docs', 'infra']) select.append(new Option(kind, kind));
      select.value = draft.unitKind;
      select.addEventListener('change', () => { draft.unitKind = select.value; resetPlans(); });
      label.append(select);
      fields.append(label);
      textInput(fields, '仓库 URL（可选）', draft.repoUrl, (value) => { draft.repoUrl = value; });
      $('identity-fields').append(block);
    }
  }
  $('selection-count').textContent = state.selected.size ? `已选择 ${state.selected.size} 个仓库` : '请选择仓库';
  $('run').disabled = state.busy || state.selected.size === 0;
  $('run').textContent = writeOperations.has(kind) ? '生成预览' : '运行所选操作';
}

function renderProjects() {
  const rows = $('project-list');
  rows.replaceChildren();
  $('project-count').textContent = `${state.projects.length} 个 Git 仓库 · 一键接入使用轻量配置`;
  $('select-all').disabled = state.busy || state.projects.length === 0;
  $('select-all').checked = state.projects.length > 0 && state.selected.size === state.projects.length;
  $('select-all').indeterminate = state.selected.size > 0 && !$('select-all').checked;
  if (!state.projects.length) {
    const cell = element('td', '当前目录未发现 Git 仓库');
    cell.colSpan = 5;
    rows.append(element('tr'));
    rows.firstChild.append(cell);
  }
  for (const project of state.projects) {
    const row = element('tr');
    const check = element('input');
    check.type = 'checkbox';
    check.setAttribute('aria-label', `选择 ${nameOf(project.path)}`);
    check.checked = state.selected.has(project.path);
    check.disabled = state.busy;
    check.addEventListener('change', () => {
      if (check.checked) state.selected.add(project.path);
      else state.selected.delete(project.path);
      resetPlans();
      renderProjects();
    });
    const checkbox = element('td');
    checkbox.append(check);
    const repo = element('td');
    repo.append(element('strong', nameOf(project.path)), element('small', project.path));
    if (project.external) repo.append(element('small', '已添加的外部项目'));
    const status = project.onboarding_check?.status || 'unknown';
    const controls = element('td');
    const actions = element('div', undefined, 'project-actions');
    controls.append(actions);
    if (!project.installed) {
      actions.append(projectButton('一键接入', () => runProjectAction('quick-onboard', project.path), 'primary'));
    }
    if (project.external) {
      actions.append(projectButton('移出列表', () => runProjectAction('remove-project', project.path), 'secondary'));
    }
    row.append(checkbox, repo, element('td', project.project_version || '未接入'),
      element('td', labels[status] || status), controls);
    rows.append(row);
  }
  const unavailable = $('unavailable-projects');
  unavailable.hidden = !state.unavailable.length;
  unavailable.replaceChildren();
  for (const project of state.unavailable) {
    const row = element('div', undefined, 'result');
    row.append(element('p', `仓库当前不可用 · ${project}`),
      projectButton('移出列表', () => runProjectAction('remove-project', project), 'secondary'));
    unavailable.append(row);
  }
  renderForm();
}

function projectButton(label, action, className) {
  const button = element('button', label, className);
  button.type = 'button';
  button.disabled = state.busy;
  button.addEventListener('click', action);
  return button;
}

async function refreshProjects() {
  const result = await api('projects');
  state.projects = result.data?.projects || [];
  state.unavailable = result.data?.unavailable || [];
  state.selected = new Set(state.projects.map((item) => item.path).filter((project) => state.selected.has(project)));
  renderProjects();
  const selected = $('change-project').value;
  $('change-project').replaceChildren(...state.projects.map(({ path }) => new Option(nameOf(path), path)));
  if (state.projects.some(({ path }) => path === selected)) $('change-project').value = selected;
  return result.errors;
}

function resultCard(project, result) {
  const card = element('article', undefined, 'result');
  card.append(element('h3', nameOf(project)), element('span', labels[result.status] || result.status, 'badge'));
  addList(card, result.errors);
  const data = result.data;
  if (!data) return card;
  if (result.operation === 'doctor') {
    card.append(element('p', `内容一致性：${data.identity_relation || '未知'}`));
    addList(card, data.findings?.map((item) => [item.detail, item.remedy].filter(Boolean).join(' · ')));
  }
  for (const receipt of data.receipts || []) {
    card.append(element('p', `${receipt.path} · ${labels[receipt.status] || receipt.status}`));
    if (receipt.data) details(card, '展开回执', receipt.data);
  }
  if (data.prompt) details(card, '交接提示', data.prompt);
  const actions = data.results || data.actions || data.repairs || data.removals;
  if (Array.isArray(actions)) addList(card, actions.map((item) => `${item.kind || item.result || ''}  ${item.target || ''}${item.reason ? ` · ${item.reason}` : ''}`));
  details(card, '完整结果', data);
  return card;
}

function setBusy(value, stoppable = true) {
  state.busy = value;
  $('refresh').disabled = value;
  document.querySelectorAll('#operation-form input, #operation-form select').forEach((input) => { input.disabled = value; });
  $('apply').disabled = value;
  $('stop').hidden = !value || !stoppable;
  $('stop').disabled = false;
  $('select-all').disabled = value || state.projects.length === 0;
  document.querySelectorAll('#project-list input, #project-list button, #add-project-form button, #external-path, #unavailable-projects button')
    .forEach((input) => { input.disabled = value; });
  $('run').disabled = value || state.selected.size === 0;
}

async function runProjectAction(operation, project) {
  if (state.busy || !project) return;
  const quick = ['quick-onboard', 'add-and-onboard'].includes(operation);
  resetPlans();
  setBusy(true, false);
  $('quick-result').hidden = true;
  notice(quick ? `正在接入 ${nameOf(project)}` : '正在更新仓库清单');
  try {
    const result = await api(operation, { project });
    if (quick) {
      $('quick-result').replaceChildren(resultCard(result.project || project, result));
      $('quick-result').hidden = false;
    }
    const errors = await refreshProjects();
    if (operation.startsWith('add-')) $('external-path').value = '';
    if (errors?.length) notice(errors.join(' '), true);
    else if (result.status === 'partially-applied') notice('项目文件已安装，部分校验尚未通过。可展开结果查看待补齐的项目事实。', true);
    else if (quick) notice(result.status === 'ok' ? '项目接入完成' : '项目接入未完成，请查看仓库清单下的结果', result.status !== 'ok');
    else notice(operation === 'add-project' ? '已添加项目' : '已移出列表');
  } catch (error) {
    reportError(error);
  } finally {
    setBusy(false, false);
  }
}

async function runBatch(apply) {
  if (state.busy || !state.selected.size) return;
  const kind = $('operation').value;
  const preview = writeOperations.has(kind);
  const jobs = apply ? state.plans : [...state.selected].map((project) => ({
    project, agent: $('agent').value, tier: $('tier').value,
    ...(kind === 'init' && state.edits.get(project)?.unitId ? { ...state.edits.get(project), workspaceId: $('workspace-id').value.trim() } : {}),
    ...(kind === 'init' ? { gitAdd: $('git-add').checked } : {}),
    keepProjectFacts: $('keep-facts').checked,
  }));
  if (!jobs.length) return;
  if (apply && !window.confirm(`应用 ${jobs.length} 个仓库的预览？\n${jobs.map((job) => job.project).join('\n')}`)) return;
  resetPlans();
  setBusy(true);
  state.stop = false;
  let completed = 0;
  try {
    for (const job of jobs) {
      if (state.stop) break;
      notice(`${apply ? '正在应用' : '正在读取'} ${nameOf(job.project)} · ${completed + 1}/${jobs.length}`);
      const operation = apply ? `${kind}-apply` : preview ? `${kind}-plan` : kind;
      let result;
      try { result = await api(operation, job); }
      catch (error) { result = { status: 'error', errors: [error.message] }; }
      if (!apply && result.data?.can_apply) state.plans.push({ ...job, planId: result.data.plan_id });
      $('operation-results').append(resultCard(job.project, result));
      completed += 1;
    }
    if (apply) await refreshProjects();
    notice(state.stop ? `已停止后续任务，完成 ${completed}/${jobs.length}` : `已处理 ${completed} 个仓库，请查看逐仓结果`);
  } catch (error) {
    notice(error.message, true);
  } finally {
    setBusy(false);
    $('apply').hidden = state.plans.length === 0;
  }
}

async function renderFederation(generation) {
  const result = await api('workspace-status');
  if (state.generation !== generation) return;
  const data = result.data;
  const target = $('federation-data');
  target.replaceChildren();
  $('federation-status').textContent = data?.workspace_id ? `${data.workspace_id} · ${labels[result.status] || result.status}` : '当前目录没有已聚合的联邦';
  addList(target, result.errors);
  for (const edge of data?.consumers || []) {
    const row = element('div', undefined, 'edge');
    row.append(element('strong', edge.unit_id), element('span', `→ ${edge.contract} →`),
      element('span', `${edge.provider || '未解析'} · ${edge.published || '版本未知'} · ${edge.state}`));
    target.append(row);
  }
  if (!data?.consumers?.length) target.append(element('p', '暂无契约关系', 'muted'));
  addList(target, data?.units?.map((unit) => `${unit.unit_id} · ${unit.unit_kind} · ${unit.kit_version || '版本未知'}`));
  addList(target, data?.diagnostics?.map((entry) => `${entry.code} · ${entry.message}`));
}

async function loadChanges() {
  const project = $('change-project').value;
  $('change-id').replaceChildren();
  $('change-data').replaceChildren();
  $('check-gate').disabled = true;
  if (!project) return;
  const generation = ++state.generation;
  const result = await api('changes', { project });
  if (generation !== state.generation || project !== $('change-project').value) return;
  addList($('change-data'), result.errors);
  for (const change of result.data?.changes || []) {
    $('change-id').append(new Option(`${change.name} · ${change.completedTasks}/${change.totalTasks}`, change.name));
  }
  $('check-gate').disabled = !$('change-id').value;
  if (!result.errors?.length && !$('change-id').value) $('change-data').append(element('p', '暂无变更', 'muted'));
}

async function inspectChange() {
  const generation = ++state.generation;
  const result = await api('change', { project: $('change-project').value, change: $('change-id').value, phase: $('phase').value });
  if (generation !== state.generation) return;
  const target = $('change-data');
  target.replaceChildren();
  const data = result.data;
  const progress = data?.openspec?.taskProgress;
  if (progress) target.append(element('h3', `OpenSpec 任务 ${progress.completedTasks}/${progress.totalTasks}`));
  if (data?.gate) target.append(element('p', `HEK ${data.gate.phase} 门禁 · ${labels[data.gate.status] || data.gate.status}`, 'badge'));
  if (data?.remedies?.length) {
    addList(target, data.remedies.map((entry) => `${entry.finding} · ${entry.action}${entry.path ? ` · ${entry.path}` : ''}`));
  } else addList(target, result.errors);
  if (data?.evidence?.length) {
    const artifacts = element('details');
    artifacts.append(element('summary', '证据与治理材料'));
    addList(artifacts, data.evidence.map((entry) => `${entry.present ? '存在' : '缺失'} · ${entry.path}`));
    target.append(artifacts);
  }
}

async function renderEnvironment(generation) {
  const [environment, agents] = await Promise.all([api('environment'), api('agents')]);
  if (state.generation !== generation) return;
  const target = $('environment-data');
  target.replaceChildren();
  const data = environment.data;
  addList(target, environment.errors);
  if (data) {
    target.append(element('p', `应用 ${state.session.app_version} · Kit ${data.kit_version}`));
    for (const name of ['git', 'node', 'python', 'openspec']) {
      const tool = data[name];
      const card = element('article', undefined, 'result');
      card.append(element('h3', `${name} · ${tool.version || (tool.ok ? '可用' : '不可用')}`));
      if (tool.path) card.append(element('p', tool.path, 'muted'));
      if (tool.remedy) card.append(element('p', tool.remedy));
      target.append(card);
    }
  }
  addList(target, agents.data?.map((agent) => `${agent.label} · ${agent.installed ? '已安装' : agent.available ? '手动交接' : '命令不可用'}`));
}

async function openView(view) {
  const generation = ++state.generation;
  state.view = view;
  $('view-title').textContent = titles[view];
  for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.id !== view;
  for (const button of document.querySelectorAll('nav button')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (!state.busy) notice('');
  if (view === 'federation') await renderFederation(generation);
  if (view === 'changes') await loadChanges();
  if (view === 'environment') await renderEnvironment(generation);
}

const reportError = (error) => notice(error.message, true);
document.querySelectorAll('nav button').forEach((button) => button.addEventListener('click', () => openView(button.dataset.view).catch(reportError)));
$('refresh').addEventListener('click', async () => {
  try {
    const errors = await refreshProjects();
    await openView(state.view);
    if (errors?.length) notice(errors.join(' '), true);
  } catch (error) { reportError(error); }
});
$('select-all').addEventListener('change', () => {
  state.selected = new Set($('select-all').checked ? state.projects.map((project) => project.path) : []);
  resetPlans();
  renderProjects();
});
$('operation-form').addEventListener('submit', (event) => { event.preventDefault(); runBatch(false).catch(reportError); });
for (const id of ['operation', 'agent', 'tier', 'keep-facts', 'git-add', 'workspace-id']) {
  $(id).addEventListener(id === 'workspace-id' ? 'input' : 'change', () => { resetPlans(); renderForm(); });
}
$('apply').addEventListener('click', () => runBatch(true).catch(reportError));
$('add-project-form').addEventListener('submit', (event) => {
  event.preventDefault();
  runProjectAction(event.submitter?.value || 'add-project', $('external-path').value.trim()).catch(reportError);
});
$('stop').addEventListener('click', () => { state.stop = true; $('stop').disabled = true; notice('当前请求完成后停止后续任务'); });
$('change-project').addEventListener('change', () => loadChanges().catch(reportError));
for (const id of ['change-id', 'phase']) $(id).addEventListener('change', () => { state.generation += 1; $('change-data').replaceChildren(); });
$('change-form').addEventListener('submit', (event) => { event.preventDefault(); inspectChange().catch(reportError); });

async function initialize() {
  const response = await fetch('/api/session');
  if (!response.ok) throw new Error('无法连接工作台，请重新启动 HEK UI');
  state.session = await response.json();
  $('workspace-root').textContent = state.session.root;
  $('app-version').textContent = `v${state.session.app_version}`;
  const [errors, agents] = await Promise.all([refreshProjects(), api('agents')]);
  for (const agent of agents.data || []) $('agent').append(new Option(agent.label, agent.id));
  notice(errors?.join(' ') || '', Boolean(errors?.length));
}

initialize().catch(reportError);
