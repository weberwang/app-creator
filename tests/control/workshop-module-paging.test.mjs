import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { readModulePage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-module-overview.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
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

test('阶段 5 重新读取时，刚修改的工作项从后页移到首页首位', async t => {
  const { repo, dashboard } = await moduleFixture(t);
  const [done, , , , review] = dashboard.workItems;
  const args = { stageId, workItemPath: done.path, moduleOverview: true, view: 'summary', limit: 1 };
  // 明确设置文件时间，避免依赖文件系统的写入间隔和时间精度。
  const next = Date.now() / 1000 + 10;
  fs.utimesSync(join(repo, review.path), next, next);
  assert.equal(readAppWorkshopStage(repo, args).moduleOverview[0].workItemId, review.id);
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

test('阶段 5 翻页请求真实偏移，末页按实际条数显示范围并可原路返回', async () => {
  const calls = [];
  const workItems = Array.from({ length: 11 }, (_, index) => ({
    path: 'work/' + index + '.json', title: '模块' + index, stageId, projectId: 'p', state: 'COMPLETE',
  }));
  const ui = mount({ current: workItems[0], workItems, refreshRevision: undefined,
    stages: [{ id: stageId, number: 5, label: '模块制作', status: 'current' }] }, {}, {
    /** 工具只返回当前窗口，确保翻页不能依赖本地持有其余模块。 */
    read_app_workshop_stage({ offset = 0, limit = 10 }) {
      calls.push(offset);
      return { stageId, modulePage: { offset, limit, total: workItems.length },
        moduleOverview: workItems.slice(offset, offset + limit).map(({ path, title, state }) =>
          ({ workItemPath: path, title, state, reviews: [] })) };
    },
  });
  /** 读取每次重绘后挂载的分页栏，避免触发已离开页面的按钮。 */
  const controls = () => ui.get('workshop-preview-content').children.at(-1).children;
  ui.get('workshop-stages').children[0].children[0].emit('click');
  await ui.settle();
  assert.equal(controls()[0].disabled, true);
  assert.equal(controls()[1].textContent, '第 1–10 项，共 11 项');
  controls()[2].emit('click');
  await ui.settle();
  assert.deepEqual(calls, [0, 10]);
  assert.equal(controls()[1].textContent, '第 11 项，共 11 项');
  assert.equal(controls()[2].disabled, true);
  controls()[0].emit('click');
  await ui.settle();
  assert.equal(controls()[1].textContent, '第 1–10 项，共 11 项');
});
