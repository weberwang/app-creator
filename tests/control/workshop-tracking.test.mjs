import assert from 'node:assert/strict';
import { rm, readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { callTrackingTool, trackingTools } from '../../skills/app-workflow-control/scripts/runtime/workshop-tracking.mjs';

/** 使用真实工作项身份，所有跟踪文件只写入本次测试创建的临时项目。 */
async function trackingFixture(t) {
  const { repo, workPath } = await createFixture();
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const scope = { projectPath: repo, projectId: work.projectId, workItemPath: workPath };
  return { repo, workPath, work, scope,
    read: (action, args) => callTrackingTool('read_workshop_tracking', { ...scope, action, ...args }),
    save: (action, args) => callTrackingTool('save_workshop_tracking', { ...scope, action, ...args }) };
}

test('问题修复须经复验；过期提交不覆盖已保存的处理历史', async (t) => {
  const { read, save, repo, workPath, work } = await trackingFixture(t);
  const initial = await read('list');
  const saved = await save('issue', { version: initial.version, note: '回到首页后数据丢失', blocking: true });
  const [{ id, blocking }] = saved.records;
  assert.equal(blocking, true);
  await assert.rejects(save('issue', { version: initial.version, note: '重复操作' }), /记录已变化/);
  await assert.rejects(save('transition', { id, version: saved.version, status: 'resolved', note: '跳过复验' }), /不允许/);
  let result = saved;
  for (const status of ['retest', 'open', 'retest', 'resolved', 'open']) {
    result = await save('transition', { id, version: result.version, status, note: '测试 ' + status });
    assert.equal(result.records[0].status, status);
  }
  assert.equal((await read('list')).records[0].history.length, 6);
  assert.deepEqual(await readWork(repo, workPath), work);
});

test('变更预览按项目和阶段过滤，过期影响范围不能用于登记', async (t) => {
  const { read, save, repo, work, scope } = await trackingFixture(t);
  const stageId = 'requirements-scope';
  const { version } = await read('list');
  await putJson(repo, '.workflow-control/work-items/other.json', { ...work, workItemId: 'other', projectId: 'other' });
  const plan = await read('impact', { stageId });
  assert.equal(plan.stages[0].id, stageId);
  assert.deepEqual(plan.targets.map(({ id }) => id), [work.workItemId]);
  assert.deepEqual((await read('impact', { stageId: 'release' })).targets, []);
  await putJson(repo, '.workflow-control/work-items/next.json', { ...work, workItemId: 'next' });
  const change = { stageId, note: '增加离线处理', version };
  await assert.rejects(save('change', { ...change, preview: plan.preview }), /重新预览/);
  const updated = await read('impact', { stageId });
  const result = await save('change', { ...change, preview: updated.preview });
  assert.equal(result.records[0].impact.targets.length, 2);
  const other = { projectId: 'other', workItemPath: '.workflow-control/work-items/other.json' };
  assert.deepEqual((await read('list', other)).records, []);
  await assert.rejects(read('list', { projectId: 'other' }), /不一致/);
  await assert.rejects(read('list', { ...scope, workItemPath: '../wrong.json' }), /不能包含/);
  await assert.rejects(read('issue'), /未知/);
});

test('对比基准重新读取实际预览，允许同路径编辑但不覆盖并发保存的基准', async (t) => {
  const { read, save, repo, work, workPath } = await trackingFixture(t);
  const planningRef = await put(repo, 'plan.md', '# 调整前');
  await putJson(repo, workPath, { ...work, planningRef });
  const initial = await read('compare');
  assert.match(initial.current.text, /调整前/);
  await save('baseline', { version: initial.version });
  const first = await read('compare');
  await put(repo, planningRef, '# 调整后');
  const second = await read('compare');
  assert.match(second.previous.text, /调整前/);
  assert.match(second.current.text, /调整后/);
  await save('baseline', { version: second.version });
  await assert.rejects(save('baseline', { version: first.version }), /重新加载/);
  const workItemPath = '.workflow-control/work-items/next.json';
  await putJson(repo, workItemPath, { ...work, workItemId: 'next' });
  assert.equal((await read('compare', { workItemPath })).previous, undefined);
});

test('跟踪工具仅对卡片可见，面板展开后才读取，并将输入提交至当前工作项', async () => {
  assert.ok(trackingTools.every((tool) => tool._meta.ui.visibility.join() === 'app'));
  const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-tracking.js', import.meta.url), 'utf8');
  const window = {};
  /** 最小节点实现用于检查挂载时机和可见工作项范围。 */
  function createElement(tag) {
    return { tag, children: [], dataset: {}, append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; }, prepend(node) { this.children.unshift(node); },
      querySelectorAll(selector) { return this.children.filter((node) => selector.includes(node.tag)); },
      addEventListener(name, fn) { this[name] = fn; }, setAttribute() {} };
  }
  runInNewContext(script, { window, document: { createElement } });
  const root = createElement();
  const current = { projectId: 'A', path: 'first.json' };
  const calls = [];
  window.mountWorkshopTracking({ root, snapshot: { current, workItems: [current, { projectId: 'B' }] },
    callTool: async (name, args) => { calls.push({ name, args }); return { version: 'current', records: [] }; } });
  const [panel] = root.children;
  assert.equal(panel.children[1].children[0].children.length, 1);
  assert.equal(calls.length, 0);
  panel.open = true;
  panel.toggle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[0].name, 'read_workshop_tracking');
  const [note, form] = panel.children.at(-1).children;
  note.value = '提交问题';
  await form.children[1].click();
  assert.equal(calls[1].name, 'save_workshop_tracking');
  assert.equal(calls[1].args.note, note.value);
  assert.equal(calls[1].args.workItemPath, current.path);
  assert.equal(calls[1].args.version, 'current');
});
