import assert from 'node:assert/strict';
import test from 'node:test';
import { mount } from './workshop-refresh-view-harness.mjs';

/** 驱动真实父卡代理。修复消息和业务写入使用不同通道，只有测试提供的回执能推进状态。 */
function reviewFixture() {
  const ui = mount();
  const messages = [], actions = [];
  const state = { code: 'VERIFICATION_STALE', sent: {}, success: false };
  ui.bridge.request = async (method, params) => {
    if (method === 'ui/message') {
      messages.push(params.content[0].text);
      return state.sent;
    }
    const name = params.arguments.name;
    actions.push(name);
    if (state.success || name.startsWith('read_')) return { structuredContent: { decision: state.pending ? 'PENDING' : 'APPROVED' } };
    return { isError: true, content: [{ type: 'text', text: 'private 原始错误' }],
      structuredContent: { diagnostic: { code: state.code, version: '3.8.7', tool: name,
        frames: ['runtime/workflow.mjs:18', 'C:/private/path.mjs:1', 'runtime/../private.mjs:77'],
        stack: 'private', arguments: { token: 'private' } } } };
  };
  const panel = ui.get('workshop-preview').next;
  const bar = panel.children[0].previous;
  /** 获取真实导航中的修复控件，不读取沙箱表单。 */
  function find(name) {
    const form = bar.children.find(row => row.className === 'workshop-repair-form');
    return [...bar.children, ...form.children].find(row => row.className === 'workshop-repair-' + name);
  }
  /** 只改变父工坊绑定的审阅身份。 */
  async function open(id) {
    ui.view.open({ html: '<main></main>', snapshot: { editorSession: 'private-session', stage: 'V4',
      decision: 'PENDING', revision: 7, reviewVersion: 'private-version', token: 'private-token', workItemPath: 'work.json' } }, id);
    await ui.send('ui/notifications/initialized');
  }
  /** 模拟点击原按钮，及用户随后对失败请求编号发起求助。 */
  async function fail() {
    await ui.send('tools/call', { name: 'submit_stage5_review', arguments: { feedback: 'private 表单内容' } });
    await ui.send('ui/notifications/workshop-repair', { id: 1, diagnostic: { tool: 'private' } });
    assert.equal(find('form').hidden, false);
  }
  /** 从聊天消息中读取发送时冻结的脱敏摘要。 */
  async function send() {
    await find('send').emit('click');
    const text = messages.at(-1);
    return JSON.parse(text.slice(text.indexOf('{')));
  }
  return { ...ui, actions, messages, state, open, fail, sendRepair: send, find };
}

test('同一操作确认求助后仍失败才升级，原操作恢复后重新计数，保留诊断与复验条件', async () => {
  const ui = reviewFixture();
  await ui.open('r1');
  for (const [index, level] of ['定向排查', '扩大排查', '独立重新诊断'].entries()) {
    await ui.fail();
    assert.ok(ui.find('summary').textContent.includes(level));
    const fault = await ui.sendRepair();
    assert.equal(fault.level, level);
    assert.equal(fault.attempt, index + 1);
    assert.equal(fault.previousRequests.length, index);
    assert.equal(fault.failure, '工程验证依据已变化');
    assert.equal(fault.diagnostic.tool, 'submit_stage5_review');
    assert.equal(fault.diagnostic.version, '3.8.7');
    assert.deepEqual(fault.diagnostic.frames, ['runtime/workflow.mjs:18']);
    assert.equal(fault.diagnostic.state.revision, 7);
    assert.equal(fault.diagnostic.state.submissionObserved, false);
    assert.match(fault.firstCheck, /实际差异/);
    assert.match(fault.verify, /提交回执.*只生效一次/);
    assert.doesNotMatch(ui.messages.at(-1), /private|原始错误|表单内容/);
    assert.match(ui.find('status').textContent, /待原操作复验/);
    await ui.send('ui/notifications/workshop-repair', { id: 1 });
    assert.equal(ui.find('form').hidden, true);
  }
  assert.equal(ui.actions.length, 3);
  assert.match(ui.messages[1], /排除无效方案/);
  assert.match(ui.messages[2], /工坊架构和校验规则/);
  ui.state.pending = true;
  ui.state.success = true;
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  ui.state.success = false;
  await ui.fail();
  assert.equal((await ui.sendRepair()).attempt, 4);
  ui.state.pending = false;
  ui.state.success = true;
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  assert.equal(ui.find('status').hidden, true);
  // 已签发决定的旧窗口不能继续提交，下一次从同一入口打开新的待审卡。
  await ui.open('r1');
  ui.state.success = false;
  await ui.fail();
  assert.equal((await ui.sendRepair()).attempt, 1);
});

test('送达不确定不升级，切卡、拒绝重试和不同故障各自隔离', async () => {
  const ui = reviewFixture();
  await ui.open('a');
  await ui.fail();
  for (const result of [undefined, { isError: true }, {}]) {
    ui.state.sent = result;
    assert.equal((await ui.sendRepair()).attempt, 1);
  }
  await ui.open('b');
  await ui.fail();
  assert.equal((await ui.sendRepair()).attempt, 1);
  await ui.open('a');
  await ui.fail();
  assert.equal((await ui.sendRepair()).attempt, 2);
  ui.state.code = 'BUSY';
  await ui.fail();
  const next = await ui.sendRepair();
  assert.equal(next.attempt, 1);
  assert.match(next.firstCheck, /持有进程/);
  ui.state.code = 'VERIFICATION_STALE';
  await ui.fail();
  assert.equal((await ui.sendRepair()).attempt, 3);
  assert.equal(ui.actions.length, 5);
});

test('原操作已经恢复时，迟到的求助回执不会重新挂起或升级故障', async () => {
  const ui = reviewFixture();
  await ui.open('late');
  await ui.fail();
  let finish;
  ui.state.sent = new Promise(resolve => { finish = resolve; });
  const pending = ui.sendRepair();
  ui.state.success = true;
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  finish({});
  await pending;
  assert.equal(ui.find('status').hidden, true);
  await ui.open('late');
  ui.state.success = false;
  await ui.fail();
  assert.equal((await ui.sendRepair()).attempt, 1);
});

test('阶段总览按原操作和工作项追踪求助，不用后台刷新代替开卡复验', async () => {
  const { window, document } = mount();
  const calls = [];
  const host = document.createElement('main');
  const button = document.createElement('button');
  const diagnosis = window.workshopReviewShell.dashboardRepair(async (method, params) => {
    assert.equal(method, 'ui/message');
    calls.push(params.content[0].text);
    return {};
  }, 'D:/project', host);
  diagnosis.select('release', 'release.json');
  const name = 'open_workshop_inline_review', args = { reviewId: 'check', token: 'private' };
  for (const attempt of [1, 2, 1]) {
    const action = diagnosis.capture(button);
    diagnosis.failed(action, name, args, { message: 'private', diagnostic: { code: 'EACCES', tool: name } });
    button.next.emit('click');
    const form = button.next.next;
    await form.children.find(item => item.className === 'workshop-repair-send').emit('click');
    const text = calls.at(-1);
    assert.doesNotMatch(text, /private/);
    const report = JSON.parse(text.slice(text.indexOf('{')));
    assert.equal(report.attempt, attempt);
    assert.equal(report.stage, 'release');
    assert.match(report.verify, /打开同一审阅/);
    diagnosis.succeeded(action, name, args, { snapshot: {} });
    diagnosis.succeeded(attempt === 2 ? action : undefined, name, args, { html: '<main></main>', snapshot: { editorSession: 'new' } });
  }
});
