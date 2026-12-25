import assert from 'node:assert/strict';
import test from 'node:test';
import { mount } from './workshop-refresh-view-harness.mjs';

const stageId = 'scene-production';
const projectId = 'p';
const projectPath = 'D:/project';
const duplicate = { workItemPath: 'work/copy.json', title: '旧菜单', version: 'v1', eligible: true,
  recommendation: 'delete', reason: '入口已合并到首页。' };
const retained = { workItemPath: 'work/home.json', title: '首页', version: 'v2', eligible: true,
  recommendation: 'keep', reason: '承接菜单功能。' };
const protectedItem = { workItemPath: 'work/root.json', title: '场景', version: 'v3', eligible: false,
  blockedReason: '有其他工作项依赖场景。' };

/** 只遍历仍挂载的节点，避免误点已取消对话框中的确认按钮。 */
function descendants(node) {
  return node.isConnected ? [node, ...node.children.flatMap(descendants)] : [];
}

/** 使用真实概览，模拟工具和对话传输。所有删除结果仅影响本次测试内的数据。 */
async function overview({ assessed = true, localHost = false, items = [duplicate, retained, protectedItem],
  preview, apply, forward } = {}) {
  const calls = [], messages = [], stages = [];
  const workItems = items.map(({ workItemPath: path, title }) => ({ path, title, stageId, projectId }));
  const ui = mount({ current: workItems[0], workItems, selection: 'selected', refreshRevision: undefined,
    stages: [{ id: stageId, number: 5, label: '模块制作', status: 'current' }, { id: 'release', label: '发布' }] }, {}, {
    /** 刻意改变列表顺序，确保按路径关联建议和模块。 */
    read_app_workshop_stage(args) {
      stages.push(args);
      if (!args.moduleOverview) return { ...args, reviews: [], outputs: [] };
      return { stageId, deletionReview: { projectId, assessed, items },
        moduleOverview: items.slice().reverse().map(({ title, workItemPath }) =>
          ({ title, workItemPath, reviews: [], state: 'COMPLETE' })) };
    },
    /** 记录所有预览参数，模拟后端展示影响。 */
    preview_workshop_item_deletion(args) {
      calls.push(structuredClone(args));
      if (preview) return preview(args);
      return { ...args, title: items.find((item) => item.workItemPath === args.workItemPath).title,
        warnings: ['确认前请检查依赖。'], token: 'preview-' + calls.length };
    },
    /** 不接受预览以外的隐式授权。 */
    apply_workshop_item_deletion(args) {
      calls.push(structuredClone(args));
      return apply(args);
    },
  });
  Object.assign(ui.window.workshopCardClient, { localHost,
    /** 模拟聊天宿主，记录原始消息以核对定位字段。 */
    forward(rawRequest, payload) {
      assert.equal(typeof rawRequest, 'function');
      messages.push(payload);
      return forward?.();
    },
  });
  const create = ui.document.createElement;
  /** 最小补齐浏览器原生对话框，保留正式按钮和取消事件。 */
  ui.document.createElement = (tag) => {
    const node = create();
    if (tag === 'dialog') {
      node.showModal = () => { node.open = true; };
      node.close = () => { node.open = false; };
    }
    return node;
  };
  ui.get('workshop-stages').children[0].children[0].emit('click');
  await ui.settle();
  const content = ui.get('workshop-preview-content');
  /** 精确区分手动入口、建议入口和二次确认。 */
  const buttons = (label) => descendants(content).filter((node) => node.type === 'button' && node.textContent === label);
  /** 只观察渲染到页面的文本。 */
  const text = () => descendants(content).map((node) => node.textContent).join(' ');
  return { ...ui, calls, messages, stages, buttons, text };
}

test('未评估时只向对话发送固定分析指令及项目定位，失败可重试，成功不重复发送', async () => {
  let failed = true;
  const ui = await overview({ assessed: false, forward: () => ({ isError: failed }) });
  const button = ui.buttons('请 Codex 分析')[0];
  assert.equal(ui.buttons('预览删除').length, 0);
  await button.emit('click');
  assert.match(ui.text(), /分析请求发送失败/);
  failed = false;
  await button.emit('click');
  await button.emit('click');
  assert.equal(ui.messages.length, 2);
  const { role, content, _workshopFeedbackOnly } = ui.messages[1];
  assert.equal(role, 'user');
  assert.equal(_workshopFeedbackOnly, true);
  assert.equal(content.length, 1);
  const [instruction, location] = content[0].text.split('\n');
  assert.match(instruction, /review_workshop_cleanup\(mode=inspect\).*现有实现.*依赖.*重叠.*mode=recommend.*refresh_app_workshop.*未授权删除/u);
  assert.doesNotMatch(instruction, /旧菜单|承接菜单功能/);
  assert.deepEqual(JSON.parse(location), { projectPath, projectId });
  assert.deepEqual(ui.calls, []);
});

test('本机只提供手动操作，没有建议时明确提示，受保护模块展示原因', async () => {
  const ui = await overview({ localHost: true, items: [retained, protectedItem] });
  assert.match(ui.text(), /暂无建议删除/);
  assert.match(ui.text(), /不可删除.*有其他工作项依赖场景/);
  assert.equal(ui.buttons('请 Codex 重新分析').length, 0);
  assert.equal(ui.buttons('删除工作项').length, 1);
  await ui.buttons('删除工作项')[0].emit('click');
  assert.deepEqual(ui.calls, [{ projectPath, projectId, workItemPath: retained.workItemPath, version: retained.version }]);
  assert.match(ui.text(), /建议保留.*承接菜单功能/);
  ui.buttons('取消')[0].emit('click');
  assert.equal(ui.buttons('确认删除').length, 0);
  assert.deepEqual(ui.messages, []);
  assert.equal(ui.calls.length, 1);
});

test('建议逐项核对，取消后旧令牌失效，确认只提交一次并通过新路径回到阶段 5 概览', async () => {
  const ui = await overview({ apply: () => ({ deletedPath: duplicate.workItemPath, archivePath: 'archive/copy.json',
    nextWorkItemPath: retained.workItemPath }) });
  assert.match(ui.text(), /建议删除以下 1 项.*旧菜单.*入口已合并到首页/);
  assert.equal(ui.buttons('删除工作项').length, 2);
  const preview = ui.buttons('预览删除')[0];
  await preview.emit('click');
  assert.match(ui.text(), /仅将这条工作项记录移入归档.*保留代码、素材与证据.*不回退已确认阶段.*确认前请检查依赖/);
  const expired = ui.buttons('确认删除')[0];
  ui.buttons('取消')[0].emit('click');
  await preview.emit('click');
  await expired.emit('click');
  assert.equal(ui.calls.length, 2);
  assert.deepEqual(ui.calls[0], { projectPath, projectId, workItemPath: duplicate.workItemPath, version: duplicate.version });
  ui.get('workshop-stages').children[1].children[0].emit('click');
  await ui.buttons('删除工作项')[0].emit('click');
  const confirm = ui.buttons('确认删除')[0];
  await Promise.all([confirm.emit('click'), confirm.emit('click')]);
  assert.equal(ui.calls.length, 3);
  assert.deepEqual(ui.calls[2], { projectPath, token: 'preview-2' });
  assert.deepEqual(ui.refreshes, [retained.workItemPath]);
  assert.deepEqual(ui.stages.map((args) => args.moduleOverview), [true, true]);
  assert.equal(ui.stages.at(-1).workItemPath, retained.workItemPath);
  assert.match(ui.get('workshop-notice').textContent, /已删除.*旧菜单.*archive\/copy.json/);
  await preview.emit('click');
  assert.equal(ui.calls.length, 3);
});

test('取消尚未完成的预览后，迟到的结果不能覆盖另一项的预览', async () => {
  let resolveFirst;
  const ui = await overview({ preview: ({ workItemPath }) => workItemPath === duplicate.workItemPath
    ? new Promise((resolve) => { resolveFirst = resolve; })
    : { ...retained, token: 'second', warnings: [] } });
  const first = ui.buttons('预览删除')[0].emit('click');
  ui.buttons('取消')[0].emit('click');
  await ui.buttons('删除工作项')[0].emit('click');
  resolveFirst({ ...duplicate, token: 'first', warnings: [] });
  await first;
  assert.equal(ui.buttons('确认删除').length, 1);
  assert.match(ui.text(), /删除工作项「首页」/);
  assert.doesNotMatch(ui.text(), /删除工作项「旧菜单」/);
  ui.buttons('取消')[0].emit('click');
  assert.equal(ui.calls.length, 2);
});

test('预览不匹配或提交失败都原地提示，失败令牌不可复用', async () => {
  const changed = await overview({ preview: () => ({ ...retained, token: 'wrong', warnings: [] }) });
  await changed.buttons('预览删除')[0].emit('click');
  assert.equal(changed.buttons('确认删除').length, 0);
  assert.match(changed.text(), /工作项已变化/);
  const ui = await overview({ apply: () => { throw new Error('工作项版本已过期，请重新预览。'); } });
  await ui.buttons('预览删除')[0].emit('click');
  const confirm = ui.buttons('确认删除')[0];
  await confirm.emit('click');
  await confirm.emit('click');
  assert.match(ui.text(), /工作项版本已过期/);
  assert.equal(ui.calls.length, 2);
  assert.equal(ui.buttons('确认删除').length, 0);
  assert.equal(ui.get('workshop-refresh').disabled, false);
  assert.deepEqual(ui.refreshes, []);
});

test('未保存的跟踪输入阻止预览，无后继工作项时刷新不再绑定旧路径', async () => {
  const ui = await overview({ assessed: false, items: [duplicate],
    apply: () => ({ deletedPath: duplicate.workItemPath, archivePath: 'archive/copy.json' }) });
  const note = { value: '待保存的复验记录' };
  ui.get('workshop-tracking').querySelectorAll = () => [note];
  const manual = ui.buttons('删除工作项')[0];
  await manual.emit('click');
  assert.match(ui.text(), /未保存的输入/);
  assert.deepEqual(ui.calls, []);
  note.value = '';
  ui.latest.current = undefined;
  ui.latest.workItems = [];
  await manual.emit('click');
  await ui.buttons('确认删除')[0].emit('click');
  assert.deepEqual(ui.refreshes, [undefined]);
  assert.equal(ui.stages.at(-1).workItemPath, undefined);
  assert.equal(ui.stages.at(-1).moduleOverview, true);
});
