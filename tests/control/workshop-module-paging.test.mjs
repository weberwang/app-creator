import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { readModulePage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-module-overview.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { STAGES } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { mount } from './workshop-refresh-view-harness.mjs';

const stageId = 'scene-production';

test('阶段 5 的轻量修复与设计提案都能读取 V0，不为轻量模块补造 V1 或向其他阶段开放 V0', async t => {
  const { repo, workPath } = await createFixture();
  t.after(() => rm(repo, { recursive: true, force: true }));
  assert.throws(() => readAppWorkshopStage(repo, { stageId, workItemPath: workPath, visualStage: 'V0' }), /没有模块阶段/);
  for (const args of [{ type: 'MODULE', mode: 'light', id: 'fix' }, { type: 'PAGE', 'design-intent': 'proposal', id: 'design' }]) {
    const { metadata: { workItemPath } } = await initializeWork({ repo, args: { stack: 'flutter', objective: '限定交付', ...args } });
    const target = { stageId, workItemPath };
    const original = await readWork(repo, workItemPath);
    const summary = readAppWorkshopStage(repo, { ...target, moduleOverview: true }).moduleOverview
      .find(item => item.workItemPath === workItemPath);
    assert.equal(summary.productionAnalysis.status, 'missing');
    assert.match(summary.nextStep, /V0/);
    const detail = readAppWorkshopStage(repo, { ...target, visualStage: 'V0' });
    assert.equal(detail.productionAnalysis.status, 'missing');
    assert.ok(detail.requirementExploration.module);
    assert.deepEqual(detail.reviews, []);
    if (args.mode === 'light') {
      assert.equal(summary.visualStage, undefined);
      assert.throws(() => readAppWorkshopStage(repo, { ...target, visualStage: 'V1' }), /没有模块阶段/);
      assert.equal(readAppWorkshopStage(repo, target).workItemPath, workItemPath);
    } else assert.equal(summary.visualStage, 'V1');
    assert.deepEqual(await readWork(repo, workItemPath), original);
  }
});

/** 每个工作项绑定单独方案，借此区分只读摘要、读取当前页和提前加载其他页。 */
async function moduleFixture(t) {
  const { repo, workPath } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const template = await readWork(repo, workPath);
  const workItems = [];
  for (const [id, state] of [['a', 'COMPLETE'], ['b', 'PROPOSAL'], ['c', 'PROPOSAL'], ['d', 'BLOCKED'], ['e', 'REVIEW'],
    ['f', 'REVIEW']]) {
    const projectId = id === 'f' ? 'foreign' : template.projectId;
    const path = '.workflow-control/work-items/' + id + '.json';
    const modulePlanRef = await frozenReview(repo, await putJson(repo, 'plans/' + id + '.json', { workItemId: id }));
    await putJson(repo, path, { ...template, globalState: state, workItemId: id, projectId,
      visual: { ...template.visual, stage: 'V1', modulePlanRef } });
    workItems.push({ path, id, title: id, stageId, projectId, stack: template.stack, visualStage: 'V1', state, updatedAt: 1 });
  }
  return { repo, dashboard: { current: workItems[0], workItems } };
}

/** 统计真实读取路径，防止仅在全部加载完毕后对结果做分页。 */
function observedPage(repo, dashboard, options) {
  const read = fs.readFileSync;
  const files = new Set();
  /** 仅记录本次同步读取，测试退出前恢复共享的内置模块。 */
  fs.readFileSync = function track(path, ...args) {
    files.add(path);
    return read.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  try { return { ...readModulePage(repo, dashboard, options), files }; }
  finally { fs.readFileSync = read; syncBuiltinESMExports(); }
}

test('阶段 5 在同项目内按修改时间倒序分页，同时间顺序稳定且只打开本页方案', async t => {
  const { repo, dashboard } = await moduleFixture(t);
  // 外部项目更新时间最晚。本项目已完成项最新，待审项最早，中间两项时间相同。
  const times = { a: 5, b: 2, c: 2, d: 4, e: 1, f: 6 };
  for (const item of dashboard.workItems) item.updatedAt = times[item.id];
  dashboard.workItems[1].hasModuleChanges = true;
  const first = observedPage(repo, dashboard, { limit: 2, focusPath: dashboard.workItems[5].path });
  assert.deepEqual(first.modulePage, { offset: 0, limit: 2, total: 5 });
  assert.deepEqual(first.moduleOverview.map(row => row.workItemId), ['a', 'd']);
  assert.ok(first.moduleOverview.every(row => row.productionAnalysis?.partial && !row.productionAnalysis.quality));
  for (const { path, id } of dashboard.workItems) {
    const expected = ['a', 'd'].includes(id);
    assert.equal(first.files.has(join(repo, path)), expected, path);
    assert.equal(first.files.has(join(repo, 'plans', id + '.json')), expected, id);
  }
  const focusPath = dashboard.workItems[2].path;
  dashboard.workItems.reverse();
  const middle = readModulePage(repo, dashboard, { limit: 2, focusPath });
  assert.deepEqual(middle.modulePage, { offset: 2, limit: 2, total: 5 });
  assert.deepEqual(middle.moduleOverview.map(row => row.workItemId), ['b', 'c']);
  const last = readModulePage(repo, dashboard, { limit: 2, offset: 6 });
  assert.deepEqual(last.modulePage, { offset: 4, limit: 2, total: 5 });
  assert.deepEqual(last.moduleOverview.map(row => row.workItemId), ['e']);
});

test('阶段 5 默认只读过去 72 小时的工作项，旧项可聚焦，更新后回到首位', async t => {
  const { repo, dashboard } = await moduleFixture(t);
  const [done, , , , review] = dashboard.workItems;
  const args = { stageId, workItemPath: done.path, moduleOverview: true, view: 'summary' };
  // 明确设置文件时间，避免依赖文件系统的写入间隔和时间精度。
  const next = Math.floor(Date.now() / 1000);
  const before = next - 72 * 3600 - 10;
  for (const name of fs.readdirSync(join(repo, '.workflow-control/work-items'))) {
    fs.utimesSync(join(repo, '.workflow-control/work-items', name), before, before);
  }
  const empty = readAppWorkshopStage(repo, args);
  assert.equal(empty.modulePage.recentCount, 0);
  assert.ok(empty.modulePage.total > 0);
  assert.deepEqual(empty.moduleOverview, []);
  assert.equal(readAppWorkshopStage(repo, { ...args, focusPath: done.path }).moduleOverview[0].workItemId, done.id);
  assert.equal(readAppWorkshopStage(repo, { ...args, limit: 1 }).moduleOverview.length, 1);
  const within = before + 70;
  fs.utimesSync(join(repo, done.path), within, within);
  fs.utimesSync(join(repo, review.path), next, next);
  const recent = readAppWorkshopStage(repo, args);
  assert.deepEqual(recent.moduleOverview.map(row => row.workItemId), [review.id, done.id]);
  assert.equal(recent.modulePage.recentCount, 2);
  assert.equal(recent.modulePage.recentUntil, (within + 72 * 3600) * 1000);
  fs.utimesSync(join(repo, done.path), next + 10, next + 10);
  assert.equal(readAppWorkshopStage(repo, args).moduleOverview[0].workItemId, done.id);
  assert.equal(readAppWorkshopStage(repo, { ...args, offset: 1 }).moduleOverview[0].workItemId, review.id);
});

test('待审入口不置顶，聚焦时仍核对工作项身份，防止打开已替换的方案', async t => {
  const { repo, dashboard } = await moduleFixture(t);
  const [, stale, pending] = dashboard.workItems;
  dashboard.reviewEntries = [{ stageId, workItemPath: stale.path, decision: 'PENDING', current: false },
    { stageId, workItemPath: pending.path, decision: 'PENDING', visualStage: 'V0' }];
  const replaced = await readWork(repo, pending.path);
  await putJson(repo, pending.path, { ...replaced, projectId: 'foreign' });
  assert.equal(readModulePage(repo, dashboard, { limit: 1 }).moduleOverview[0].workItemId, 'a');
  const page = observedPage(repo, dashboard, { limit: 1, focusPath: pending.path });
  assert.equal(page.modulePage.offset, 2);
  assert.equal(page.moduleOverview[0].workItemId, pending.id);
  assert.equal(page.moduleOverview[0].unavailable, true);
  assert.equal(page.files.has(join(repo, replaced.visual.modulePlanRef.path)), false);
});

test('模块分页拒绝越界的页长及无效偏移，空项目不尝试读取工作项', () => {
  assert.deepEqual(readModulePage('', { current: null }, { offset: 10 }), {
    moduleOverview: [], modulePage: { offset: 0, limit: 10, total: 0 },
  });
  for (const invalid of [{ offset: -1 }, { limit: 0 }, { limit: 31 }, { limit: 1.5 }]) {
    assert.throws(() => readModulePage('', { current: null }, invalid), /模块偏移量/);
  }
});

/** 按渲染顺序遍历当前预览，避免使用重绘前已经脱离列表的入口。 */
function previewNodes(root) {
  return [root, ...root.children.flatMap(previewNodes)];
}

test('从居中待办进入后只补齐前后两段，过期入口不会重复开卡', async () => {
  const calls = [];
  const current = { path: 'first.json', stageId, projectId: 'project' };
  const entry = { id: 'focus', stageId, workItemPath: '1.json', title: '原稿', decision: 'PENDING', openable: true };
  const ui = mount({ current, workItems: [current], stages: [{ id: stageId, label: '模块制作' }],
    focusReviewId: entry.id, reviewEntries: [entry] }, {}, {
    /** 读取时原待办已经完成，仍按用户点入的位置返回目录。 */
    read_app_workshop_stage({ offset, limit, focusPath }) {
      const start = focusPath === entry.workItemPath ? 1 : offset;
      calls.push([start, limit, focusPath]);
      return { stageId, modulePage: { offset: start, total: 4, limit },
        moduleOverview: Array.from({ length: limit }, (_, i) => ({
          workItemPath: (start + i) + '.json', title: '模块' + (start + i), state: 'COMPLETE', reviews: [],
        })) };
    },
  });
  await ui.settle();
  const root = ui.get('workshop-preview-content');
  previewNodes(root).find(node => node.textContent === '加载剩余全部').emit('click');
  await ui.settle();
  assert.deepEqual(calls, [[1, 1, '1.json'], [0, 1, undefined], [2, 2, undefined]]);
  assert.deepEqual(previewNodes(root).filter(node => node.className === 'workshop-preview-title').map(node => node.textContent),
    ['模块0', '模块1', '模块2', '模块3']);
  assert.deepEqual(ui.opens, []);
});

test('阶段 5 至 8 自动补齐最近三天，手动展开不重读，跨项目恢复近期范围', async () => {
  const calls = [];
  const stages = STAGES.slice(4).map((id, index) => ({ id, number: index + 5, label: id, status: 'current' }));
  const current = { path: 'p.json', stageId, projectId: 'p' };
  const ui = mount({ current, workItems: [current], stages, refreshRevision: undefined }, {}, {
    /** 每次只返回请求窗口，标题标明所属项目和阶段，防止复用上一目录。 */
    read_app_workshop_stage({ stageId: id, view, moduleOverview, workItemPath, offset = 0, limit: requested }) {
      const recentCount = workItemPath === 'q.json' ? 1 : [32, 0, 2, 3][STAGES.indexOf(id) - 4];
      const limit = requested ?? Math.min(30, recentCount);
      calls.push({ id, view, moduleOverview, workItemPath, offset, limit, requested });
      const page = { offset, limit, total: 33, ...(requested === undefined && { recentCount }) };
      const items = Array.from({ length: Math.min(limit, page.total - offset) }, (_, index) => ({
        path: id + '/' + (offset + index) + '.json', title: workItemPath + '/' + id + '/' + (offset + index),
      }));
      if (id === stageId) return { stageId: id, modulePage: page,
        moduleOverview: items.map(({ path, title }) => ({ workItemPath: path, title, state: 'COMPLETE', reviews: [] })) };
      // 发布平台是整份目录的元数据，每个窗口都带回同一个平台。
      if (id === 'release') page.platforms = [{ id: 'android', label: '安卓' }];
      return { stageId: id, stagePage: { ...page, items } };
    },
  });
  /** 核对挂载的全部标题与入口数量，包含重复项和跨阶段残留。 */
  function checkList(id, count, path) {
    const nodes = previewNodes(ui.get('workshop-preview-content'));
    const titles = nodes.filter(node => node.className === 'workshop-preview-title').map(node => node.textContent);
    const expected = Array.from({ length: count }, (_, index) => path + '/' + id + '/' + index);
    if (id === 'release') expected.push('安卓');
    assert.deepEqual(titles, expected);
    const buttons = nodes.filter(node => node.textContent === '加载剩余全部');
    assert.equal(buttons.length, count < 33 ? 1 : 0);
    return buttons[0];
  }
  await ui.settle();
  assert.equal(calls.length, 0);
  for (const [index, { id }] of stages.entries()) {
    const start = calls.length;
    ui.get('workshop-stages').children[index].children[0].emit('click');
    await ui.settle();
    assert.equal(calls.length, start + (index === 0 ? 2 : 1));
    assert.equal(calls[start].requested, undefined);
    checkList(id, [32, 0, 2, 3][index], current.path).emit('click');
    await ui.settle();
    // 检查连续偏移和每批上限，允许末批按剩余数收窄窗口。
    let cursor = 0;
    for (const call of calls.slice(start)) {
      assert.equal(call.id, id);
      assert.equal(call.view, 'summary');
      assert.equal(Boolean(call.moduleOverview), id === stageId);
      assert.equal(call.offset, cursor);
      if (call.requested === undefined && call.limit === 0) continue;
      assert.ok(Number.isInteger(call.limit) && call.limit > 0 && call.limit <= 30);
      assert.ok(cursor < 33);
      cursor = Math.min(33, cursor + call.limit);
    }
    assert.equal(cursor, 33);
    checkList(id, 33, current.path);
  }
  const before = calls.length;
  ui.latest.current = { path: 'q.json', stageId: 'release', projectId: 'q' };
  ui.latest.workItems = [ui.latest.current];
  ui.get('workshop-refresh').emit('click');
  await ui.settle();
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1).requested, undefined);
  checkList('release', 1, ui.latest.current.path);
  assert.deepEqual(ui.opens, []);
});
