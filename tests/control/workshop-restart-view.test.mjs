import assert from 'node:assert/strict';
import test from 'node:test';
import { projectPanel } from './workshop-card-client-fixture.mjs';
import { mount } from './workshop-refresh-view-harness.mjs';

/** 保留真实外层协议和总览门禁，模拟守护入口报告服务线程中断。 */
async function disconnectedPanel() {
  let ui, raw;
  const panel = await projectPanel(host => {
    raw = host.rawRequest;
    ui = mount(host.snapshot, host);
    return ui.updates;
  });
  await panel.ready();
  panel.result({ project: { path: 'D:/项目' }, stages: [], workItems: [], editorSession: 'original', refreshRevision: 7,
    focusReviewId: 'pending', reviewEntries: [{ id: 'pending', workItemPath: 'work.json', openable: true }] });
  const first = panel.requests.at(-1);
  panel.deliver({ id: first.id, result: { isError: true, content: [{ type: 'text', text: '工坊服务连接已中断' }] } });
  await ui.settle();
  return { ui, panel, raw, first, restart: ui.get('workshop-restart'), check: ui.get('workshop-reconnect'),
    status: ui.get('workshop-connection') };
}

test('点击重启只发一次空参请求，自动按原身份检查并等候原审阅打开', async () => {
  const { ui, panel, raw, first, restart, check, status } = await disconnectedPanel();
  assert.equal(restart.hidden, false);
  assert.equal(check.hidden, false);
  assert.equal(ui.get('workshop-copy-restart').hidden, true);
  const forged = { name: 'restart_workshop_service', arguments: {} };
  await assert.rejects(raw('tools/call', forged), /恢复插件连接/);
  const operation = restart.emit('click');
  restart.emit('click');
  check.emit('click');
  ui.window.emit('focus');
  assert.equal(restart.disabled && check.disabled, true);
  await assert.rejects(raw('tools/call', forged), /恢复插件连接/);
  await assert.rejects(raw('tools/call', { ...forged, arguments: { projectPath: 'D:/其他' } }), /恢复插件连接/);
  await assert.rejects(raw('ui/message', forged), /恢复插件连接/);
  const start = panel.requests.at(-1);
  assert.equal(start.id, first.id + 1);
  assert.equal(start.method, 'tools/call');
  assert.deepEqual(JSON.parse(JSON.stringify(start.params)), forged);
  panel.deliver({ id: start.id, result: { structuredContent: { ready: true, restarted: true } } });
  await ui.settle();
  const probe = panel.requests.at(-1);
  assert.equal(probe.id, start.id + 1);
  assert.deepEqual(probe.params, first.params);
  assert.equal(ui.updates.blocked(), true);
  assert.match(status.textContent, /正在检查/);
  await assert.rejects(raw('tools/call', { name: 'submit_stage5_review' }), /恢复插件连接/);
  restart.emit('click');
  check.emit('click');
  panel.deliver({ id: probe.id, result: { structuredContent: { revision: 8, reconnected: true } } });
  await ui.settle();
  const open = panel.requests.at(-1);
  assert.equal(open.id, probe.id + 1);
  assert.equal(open.params.name, 'open_workshop_inline_review');
  assert.equal(open.params.arguments.reviewId, 'pending');
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /正在检查/);
  panel.deliver({ id: open.id, result: { structuredContent: { html: '原稿', snapshot: { editorSession: 'child' } } } });
  await operation;
  assert.equal(ui.view.active, true);
  assert.equal(ui.updates.blocked(), false);
  assert.equal(status.hidden && restart.hidden && check.hidden, true);
  await assert.rejects(raw('tools/call', forged), /恢复插件连接/);
  assert.equal(panel.requests.at(-1), open);
});

test('断线后服务已就绪也要重新检查，原窗口保留输入且不重放提交', async () => {
  const ui = mount({}, {}, { restart_workshop_service: () => ({ ready: true, restarted: false }) });
  ui.reads[0].resolve({ revision: 0 });
  await ui.settle();
  const calls = [];
  ui.bridge.request = async (_, params) => {
    if (params.name === 'set_workshop_review_editing') return {};
    calls.push(params.arguments.name);
    throw new Error('Transport closed');
  };
  /** 新凭据只更新相同送审版本，保留持有表单的沙箱。 */
  const card = id => ({ html: '意见', snapshot: { editorSession: id, token: id, reconnectKey: 'draft', reviewVersion: 'same' } });
  ui.view.open(card('old'), 'draft', async () => card('renewed'));
  const frame = ui.get('workshop-preview').next.children.at(-1);
  const messages = [];
  frame.contentWindow.postMessage = message => messages.push(message);
  await ui.send('ui/notifications/initialized');
  await ui.send('ui/notifications/workshop-editing');
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  const operation = ui.get('workshop-restart').emit('click');
  await ui.settle();
  assert.equal(ui.reads.length, 2);
  ui.reads[1].resolve({ revision: 1, reconnected: true });
  await operation;
  assert.equal(ui.get('workshop-preview').next.children.at(-1), frame);
  assert.equal(messages.at(-1).method, 'ui/notifications/workshop-reconnected');
  assert.equal(messages.at(-1).params.editorSession, 'renewed');
  assert.deepEqual(calls, ['submit_stage5_review']);
  assert.equal(ui.refreshes.length + ui.timers.size, 0);
});

test('仍有操作未完成时只允许等待后手动检查，避免强制中断写入', async () => {
  const { ui, panel, restart, check, status } = await disconnectedPanel();
  const operation = restart.emit('click');
  const start = panel.requests.at(-1);
  panel.deliver({ id: start.id, result: { isError: true,
    content: [{ type: 'text', text: '工坊仍有操作未完成，请稍后检查连接并核对结果。' }] } });
  await operation;
  assert.equal(ui.updates.blocked(), true);
  assert.match(status.textContent, /仍有操作未完成.*输入已保留.*稍后.*检查连接.*核对/);
  assert.doesNotMatch(status.textContent, /关闭|重启|插件|命令/);
  assert.equal(check.disabled || check.hidden, false);
  assert.equal(restart.hidden, true);
  assert.equal(ui.get('workshop-copy-restart').hidden, true);
  assert.equal(ui.get('workshop-restart-command').hidden, true);
  restart.emit('click');
  ui.window.emit('focus');
  assert.equal(panel.requests.at(-1), start);
  // 此后手动检查确认通道也已关闭，才提示用户从插件设置恢复。
  const checking = check.emit('click');
  const probe = panel.requests.at(-1);
  assert.equal(probe.params.name, 'read_workshop_refresh');
  panel.deliver({ id: probe.id, error: { code: -32000, message: 'Transport closed' } });
  await checking;
  assert.match(status.textContent, /仍未连接.*关闭再启用/);
  assert.equal(ui.get('workshop-copy-restart').hidden, false);
});

test('重启工具报错、返回无效回执或版本检查失败时保留降级入口', async () => {
  for (const result of [{ isError: true, content: [{ type: 'text', text: '重启失败' }] },
    { structuredContent: { ready: false, restarted: true } }, { structuredContent: { ready: true, restarted: true } }]) {
    const { ui, panel, restart, check, status } = await disconnectedPanel();
    const operation = restart.emit('click');
    const start = panel.requests.at(-1);
    panel.deliver({ id: start.id, result });
    await ui.settle();
    if (result.structuredContent?.ready) {
      const probe = panel.requests.at(-1);
      assert.equal(probe.params.name, 'read_workshop_refresh');
      panel.deliver({ id: probe.id, result: { structuredContent: { revision: 1 } } });
    } else assert.equal(panel.requests.at(-1), start);
    await operation;
    assert.equal(ui.updates.blocked(), true);
    assert.equal(restart.disabled || check.disabled || restart.hidden || check.hidden, false);
    assert.match(status.textContent, /仍未连接.*关闭再启用/);
    assert.equal(ui.get('workshop-copy-restart').hidden, false);
  }
});

test('卸载后忽略重启回执，原卡退役后不再允许检查或重启', async () => {
  for (const unload of [true, false]) {
    const { ui, panel, restart, check, status } = await disconnectedPanel();
    const operation = restart.emit('click');
    const start = panel.requests.at(-1);
    if (unload) ui.window.emit('pagehide');
    panel.deliver({ id: start.id, result: { structuredContent: { ready: true, restarted: true } } });
    await ui.settle();
    const last = panel.requests.at(-1);
    if (unload) assert.equal(last, start);
    else panel.deliver({ id: last.id, result: { structuredContent: { revision: 7, retired: true } } });
    await operation;
    assert.equal(ui.updates.blocked(), true);
    assert.equal(restart.hidden && check.hidden, true);
    if (!unload) {
      assert.equal(status.hidden, false);
      assert.match(status.textContent, /最新工坊/);
    }
    restart.emit('click');
    check.emit('click');
    assert.equal(panel.requests.at(-1), last);
  }
});
