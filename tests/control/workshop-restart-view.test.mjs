import assert from 'node:assert/strict';
import test from 'node:test';
import { projectPanel } from './workshop-card-client-fixture.mjs';
import { mount } from './workshop-refresh-view-harness.mjs';

/** 保留真实外层协议和总览门禁，模拟断线时还有其他请求未结束。 */
async function disconnectedPanel(busy = false) {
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
  const pending = busy && raw('tools/call', { name: 'submit_stage5_review', arguments: {} });
  panel.deliver({ id: first.id, result: { isError: true, content: [{ type: 'text', text: '工坊服务连接已中断' }] } });
  await ui.settle();
  return { ui, panel, raw, first, pending, restart: ui.get('workshop-restart'), check: ui.get('workshop-reconnect'),
    status: ui.get('workshop-connection') };
}

test('点击只向当前对话发送一次固定命令，手动检查时才按原身份打开审阅', async () => {
  const { ui, panel, raw, first, restart, check, status } = await disconnectedPanel();
  assert.equal(restart.hidden, false);
  assert.equal(check.hidden, false);
  assert.equal(ui.get('workshop-copy-restart').hidden, false);
  const command = ui.get('workshop-restart-command');
  assert.equal(command.hidden, false);
  const original = command.textContent;
  // 点击时不重新从 DOM、项目或用户输入中拼接命令。
  command.textContent = '伪造命令';
  const sending = restart.emit('click');
  restart.emit('click');
  check.emit('click');
  ui.window.emit('focus');
  assert.equal(restart.disabled && check.disabled, true);
  const start = panel.requests.at(-1);
  assert.equal(start.id, first.id + 1);
  assert.equal(start.method, 'ui/message');
  const text = start.params.content[0].text;
  assert.deepEqual(structuredClone(start.params), { role: 'user', content: [{ type: 'text', text }] });
  assert.deepEqual(text.split('\n').slice(1), [original]);
  assert.match(text, /PowerShell.*执行.*重启命令/);
  assert.doesNotMatch(text, /伪造命令|D:\/项目|pending|work\.json/);
  await assert.rejects(raw('ui/message', structuredClone(start.params)), /恢复插件连接/);
  await assert.rejects(raw('ui/message', start.params), /恢复插件连接/);
  panel.deliver({ id: start.id, result: {} });
  await sending;
  assert.equal(panel.requests.at(-1), start);
  assert.equal(ui.updates.blocked(), true);
  assert.match(status.textContent, /已发送.*执行完毕.*检查连接/);
  const operation = check.emit('click');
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
  restart.emit('click');
  assert.equal(panel.requests.at(-1), open);
});

test('手动执行命令后检查连接，原窗口保留输入且不重放提交', async () => {
  const ui = mount();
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
  const operation = ui.get('workshop-reconnect').emit('click');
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
  const { ui, panel, pending, restart, check, status } = await disconnectedPanel(true);
  const start = panel.requests.at(-1);
  assert.equal(start.params.name, 'submit_stage5_review');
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
  // 只有原操作已结算，且用户再次检查仍然断线，才显示重启命令。
  panel.deliver({ id: start.id, result: {} });
  await pending;
  const checking = check.emit('click');
  const probe = panel.requests.at(-1);
  assert.equal(probe.params.name, 'read_workshop_refresh');
  panel.deliver({ id: probe.id, error: { code: -32000, message: 'Transport closed' } });
  await checking;
  assert.match(status.textContent, /仍未连接.*PowerShell/);
  assert.equal(ui.get('workshop-copy-restart').hidden, false);
});

test('包内没有可用命令时只提供插件设置指引和手动检查', async () => {
  const ui = mount({}, {}, {}, '');
  ui.reads[0].reject(new Error('Transport closed'));
  await ui.settle();
  assert.match(ui.get('workshop-connection').textContent, /插件.*关闭再启用.*检查连接/);
  assert.equal(ui.get('workshop-restart').hidden, true);
  assert.equal(ui.get('workshop-copy-restart').hidden, true);
  assert.equal(ui.get('workshop-restart-command').hidden, true);
  assert.equal(ui.get('workshop-reconnect').hidden, false);
});

test('宿主拒收命令或回执不明时保留离线复制入口，不自动重发或检查连接', async () => {
  for (const result of [{ isError: true }, { error: '拒收' }, null, false, []]) {
    const { ui, panel, restart, check, status } = await disconnectedPanel();
    const operation = restart.emit('click');
    const start = panel.requests.at(-1);
    panel.deliver({ id: start.id, result });
    await operation;
    assert.equal(panel.requests.at(-1), start);
    assert.equal(ui.updates.blocked(), true);
    assert.equal(restart.disabled || check.disabled || restart.hidden || check.hidden, false);
    assert.match(status.textContent, result?.isError || result?.error ? /未被接收.*PowerShell/ : /无法确认.*核对当前对话/);
    assert.equal(ui.get('workshop-copy-restart').hidden, false);
  }
});

test('卸载后忽略重启回执，原卡退役后不再允许检查或重启', async () => {
  for (const unload of [true, false]) {
    const { ui, panel, restart, check, status } = await disconnectedPanel();
    const operation = (unload ? restart : check).emit('click');
    const start = panel.requests.at(-1);
    if (unload) ui.window.emit('pagehide');
    panel.deliver({ id: start.id, result: unload ? {} : { structuredContent: { revision: 7, retired: true } } });
    await operation;
    assert.equal(ui.updates.blocked(), true);
    assert.equal(restart.hidden && check.hidden, true);
    if (!unload) {
      assert.equal(status.hidden, false);
      assert.match(status.textContent, /最新工坊/);
    }
    restart.emit('click');
    check.emit('click');
    assert.equal(panel.requests.at(-1), start);
  }
});
