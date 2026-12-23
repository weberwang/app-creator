import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { setImmediate as nextEventLoop } from 'node:timers/promises';
import { createWorkshopLocalEditor } from '../../skills/app-workflow-control/scripts/runtime/workshop-local-editor.mjs';
import { allowWorkshopEditorHandoff, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { workshopReviewText } from '../../skills/app-workflow-control/scripts/runtime/workshop-handoff-text.mjs';

/** 构造同源请求，让测试走真实 HTTP 边界而不打开浏览器。 */
function callEditor(url, method, params, origin = new URL(url).origin) {
  return fetch(new URL('rpc', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ method, ...(params ? { params } : {}) }),
  });
}

/** 使用原生 HTTP 请求模拟伪造 Host，覆盖普通 fetch 无法设置的头。 */
function requestWithHost(url, host) {
  return new Promise((resolve, reject) => {
    const pending = request(url, { headers: { host } }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    pending.on('error', reject);
    pending.end();
  });
}

test('编辑器复用回环服务并隔离不同审阅会话', async (t) => {
  const opened = [];
  const calls = [];
  const editor = createWorkshopLocalEditor({
    readResource: async (uri) => ({ contents: [{ text: `<!doctype html><p>${uri}</p>` }] }),
    launchBrowser: async (url) => { opened.push(url); },
    callTool: async (name, args, session) => {
      calls.push({ name, args, scope: session.scope });
      session.snapshot = { ...session.snapshot, saved: args.value };
      session.revision += 1;
      return { structuredContent: { saved: args.value } };
    },
  });
  t.after(() => editor.close());
  const firstId = editor.register({ uri: 'ui://review/first', snapshot: { title: '审阅一' }, scope: { project: '项目一' } });
  const secondId = editor.register({ uri: 'ui://review/second', snapshot: { title: '审阅二' }, scope: { project: '项目二' } });
  const [first, second] = await Promise.all([editor.open(firstId), editor.open(secondId)]);

  assert.notEqual(firstId, secondId);
  assert.notEqual(first.url, second.url);
  assert.equal(new URL(first.url).hostname, '127.0.0.1');
  assert.equal(new URL(first.url).origin, new URL(second.url).origin);
  assert.deepEqual(opened.sort(), [first.url, second.url].sort());
  assert.equal(first.opened, true);

  const frame = await fetch(new URL('frame', first.url));
  assert.equal(frame.status, 200);
  assert.match(frame.headers.get('cache-control'), /no-store/);
  assert.match(await frame.text(), /ui:\/\/review\/first/);
  const secondSnapshot = await callEditor(second.url, 'snapshot');
  assert.deepEqual(await secondSnapshot.json(), { snapshot: { title: '审阅二' } });

  const saved = await callEditor(first.url, 'tools/call', { name: 'save_review', arguments: { value: '修改结果' } });
  assert.deepEqual(await saved.json(), { structuredContent: { saved: '修改结果' } });
  assert.deepEqual(calls, [{ name: 'save_review', args: { value: '修改结果' }, scope: { project: '项目一' } }]);
  assert.deepEqual(editor.handoff(firstId, undefined, 0), {
    handoff: null, revision: 1, snapshot: { title: '审阅一', saved: '修改结果' },
  });
  assert.deepEqual(editor.handoff(firstId, undefined, 1), { handoff: null, revision: 1 });
  assert.deepEqual(editor.handoff(secondId), { handoff: null, revision: 0 });
});

test('编辑器拒绝跨站请求、伪造 Host 和无效会话能力', async (t) => {
  const calls = [];
  const editor = createWorkshopLocalEditor({
    readResource: async () => ({ contents: [{ text: '<!doctype html><p>审阅</p>' }] }),
    launchBrowser: async () => {},
    callTool: async (...args) => { calls.push(args); return {}; },
  });
  t.after(() => editor.close());
  const id = editor.register({ uri: 'ui://review/current', snapshot: { title: '审阅' }, scope: {} });
  const { url } = await editor.open(id);
  const params = { name: 'save_review', arguments: { value: '伪造' } };
  const crossOrigin = await callEditor(url, 'tools/call', params, 'https://example.invalid');
  assert.equal(crossOrigin.status, 403);
  const missingOrigin = await fetch(new URL('rpc', url), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'tools/call', params }),
  });
  assert.equal(missingOrigin.status, 403);
  assert.equal(await requestWithHost(url, 'attacker.invalid'), 403);
  const invalidUrl = new URL(url);
  invalidUrl.pathname = `/${'0'.repeat(64)}/rpc`;
  const invalidCapability = await fetch(invalidUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: invalidUrl.origin },
    body: JSON.stringify({ method: 'tools/call', params }),
  });
  assert.equal(invalidCapability.status, 404);
  assert.deepEqual(calls, []);
});

test('同名卡片两次清空草稿按独立请求投递，同文通知也不能串用凭据', async (t) => {
  const editor = createWorkshopLocalEditor({
    readResource: async () => ({ contents: [] }), launchBrowser: async () => {},
    callTool: async () => assert.fail('不同请求不应查询同一回执'),
  });
  t.after(() => editor.close());
  const text = '已清空当前草稿。';
  const continuations = new Map(['one', 'two'].map(requestId => [requestId, { requestId, message: text }]));
  const id = editor.register({ uri: 'ui://project', snapshot: {}, scope: { continuations } });
  const { url } = await editor.open(id);
  /** 请求编号必须绑定本次会话的真实消息，不能由浏览器传入正文覆盖登记结果。 */
  const send = (requestId, message = text) => callEditor(url, 'ui/message', {
    role: 'user', content: [{ type: 'text', text: message }], workshopContinuation: { requestId },
  });
  assert.equal((await send('unknown')).status, 400);
  assert.equal((await send('one', '冒用消息')).status, 400);
  for (const requestId of continuations.keys()) {
    const pending = send(requestId);
    let queued;
    for (let attempt = 0; attempt < 100 && !queued; attempt += 1) {
      await nextEventLoop();
      queued = editor.handoff(id).handoff;
    }
    assert.equal(queued?.workshopContinuation.requestId, requestId);
    editor.handoff(id, queued.id);
    assert.equal((await pending).status, 200);
  }
});

test('本机编辑器只将已授权纯文字返修暂存在内存队列，回执后防重', { timeout: 10000 }, async (t) => {
  const editor = createWorkshopLocalEditor({
    readResource: async () => ({ contents: [{ text: '<!doctype html><p>审阅</p>' }] }),
    callTool: async () => assert.fail('纯文字转发不执行额外工具'),
    launchBrowser: async () => {}, allowHandoff: allowWorkshopEditorHandoff,
    prepareHandoff: async () => assert.fail('纯文字返修禁止写续作账本'),
  });
  t.after(() => editor.close());
  const uri = 'ui://app-workshop/v5/stage5-review.html';
  const snapshot = { token: 'review-token', title: '球员纹理', decision: 'REJECTED', feedback: '对比三视图修改纹理', feedbackOnly: true };
  const id = editor.register({ uri, snapshot, scope: workshopEditorScope(uri, snapshot) });
  const { url } = await editor.open(id);
  const params = { role: 'user', content: [{ type: 'text', text: workshopReviewText(snapshot) }], _workshopFeedbackOnly: true };
  const forged = { ...params, content: [{ type: 'text', text: '另外一条意见' }] };
  assert.equal((await callEditor(url, 'ui/message', forged)).status, 400);
  const send = callEditor(url, 'ui/message', params);
  let queued;
  for (let attempt = 0; attempt < 50 && !queued; attempt += 1) {
    await nextEventLoop();
    queued = editor.handoff(id).handoff;
  }
  assert.equal(queued?.text, params.content[0].text);
  assert.equal(queued.feedbackOnly, true);
  assert.equal('workshopContinuation' in queued, false);
  editor.handoff(id, queued.id);
  assert.equal((await send).status, 200);
  assert.equal((await callEditor(url, 'ui/message', params)).status, 200);
  assert.equal(editor.handoff(id).handoff, null);
});

test('继续请求等待对应确认，并合并同一请求的并发重试', { timeout: 10000 }, async (t) => {
  let permittedCount = 0;
  let releaseAttempts;
  let releaseNext;
  const attemptsReceived = new Promise((resolve) => { releaseAttempts = resolve; });
  const nextReceived = new Promise((resolve) => { releaseNext = resolve; });
  const editor = createWorkshopLocalEditor({
    readResource: async () => ({ contents: [{ text: '<!doctype html><p>审阅</p>' }] }),
    launchBrowser: async () => {},
    callTool: async (_name, _args, session) => { session.revision += 1; return {}; },
    allowHandoff: async (text, session) => {
      if (text !== '继续处理审阅' || session.scope.project !== '项目一') return false;
      permittedCount += 1;
      if (permittedCount === 2) releaseAttempts();
      if (permittedCount === 3) releaseNext();
      return true;
    },
  });
  t.after(() => editor.close());
  const firstId = editor.register({ uri: 'ui://review/first', snapshot: {}, scope: { project: '项目一' } });
  const secondId = editor.register({ uri: 'ui://review/second', snapshot: {}, scope: { project: '项目二' } });
  const [{ url: firstUrl }, { url: secondUrl }] = await Promise.all([editor.open(firstId), editor.open(secondId)]);
  const message = { role: 'user', content: [{ type: 'text', text: '继续处理审阅' }] };
  const refused = await callEditor(secondUrl, 'ui/message', message);
  assert.equal(refused.status, 400);
  assert.equal(editor.handoff(secondId).handoff, null);

  const firstRequest = callEditor(firstUrl, 'ui/message', message);
  const retryRequest = callEditor(firstUrl, 'ui/message', message);
  await attemptsReceived;
  await nextEventLoop();
  const pending = editor.handoff(firstId).handoff;
  assert.equal(pending.text, '继续处理审阅');
  assert.equal(editor.handoff(firstId).handoff.id, pending.id);
  assert.equal(editor.handoff(firstId, 'wrong-ack').handoff.id, pending.id);
  assert.equal(editor.handoff(secondId, pending.id).handoff, null);
  assert.equal(editor.handoff(firstId, pending.id).handoff, null);
  const [firstResult, retryResult] = await Promise.all([firstRequest, retryRequest]);
  assert.equal(firstResult.status, 200);
  assert.equal(retryResult.status, 200);
  assert.deepEqual(await firstResult.json(), {});
  assert.deepEqual(await retryResult.json(), {});
  assert.equal(editor.handoff(firstId, pending.id).handoff, null);

  await callEditor(firstUrl, 'tools/call', { name: 'save_review', arguments: {} });
  const nextRequest = callEditor(firstUrl, 'ui/message', message);
  await nextReceived;
  await nextEventLoop();
  const next = editor.handoff(firstId).handoff;
  assert.equal(next.text, pending.text);
  assert.notEqual(next.id, pending.id);
  assert.equal(editor.handoff(firstId, next.id).handoff, null);
  assert.equal((await nextRequest).status, 200);
});

test('从工坊总览重开的审阅通过原总览回传，打开本身不提交或发消息', { timeout: 10000 }, async (t) => {
  const projectUri = 'ui://app-workshop/v5/project-workshop.html';
  const reviewUri = 'ui://app-workshop/v5/v3-review.html';
  let received;
  const messageReceived = new Promise((resolve) => { received = resolve; });
  const editor = createWorkshopLocalEditor({
    readResource: async () => ({ contents: [{ text: '<!doctype html><p>审阅</p>' }] }),
    launchBrowser: async () => {},
    /** 区分打开与提交，确认实际请求由各自的原会话处理。 */
    async callTool(name, args, session) {
      if (name === 'open_workshop_pending_review') {
        assert.equal(session.scope.view, 'project-workshop.html');
        assert.equal(args.reviewId, 'layout-current');
        const snapshot = { title: '布局审阅', token: 'current-review', decision: 'PENDING' };
        return { structuredContent: await editor.openChild(session, { uri: reviewUri, snapshot,
          scope: workshopEditorScope(reviewUri, snapshot) }) };
      }
      assert.equal(name, 'submit_stage5_review');
      assert.equal(session.scope.view, 'v3-review.html');
      assert.equal(session.scope.token, args.token);
      session.snapshot = { ...session.snapshot, decision: 'APPROVED' };
      session.revision += 1;
      return { structuredContent: { decision: session.snapshot.decision } };
    },
    /** 只有用户提交后的原卡会话有权限将结果交回聊天。 */
    allowHandoff(text, { scope, snapshot }) {
      const allowed = scope.view === 'v3-review.html' && snapshot.decision === 'APPROVED' && text === '请继续下一张审阅卡';
      if (allowed) received();
      return allowed;
    },
  });
  t.after(() => editor.close());
  const workshop = { project: { path: '项目目录' } };
  const parentId = editor.register({ uri: projectUri, snapshot: workshop, scope: workshopEditorScope(projectUri, workshop) });
  const otherId = editor.register({ uri: projectUri, snapshot: workshop, scope: workshopEditorScope(projectUri, workshop) });
  const { url: projectUrl } = await editor.open(parentId);
  const opened = await callEditor(projectUrl, 'tools/call', {
    name: 'open_workshop_pending_review', arguments: { reviewId: 'layout-current' },
  });
  const { structuredContent: { embedded, url: reviewUrl, editorSession } } = await opened.json();
  assert.equal(embedded, true);
  assert.match(editorSession, /^[a-f0-9]{64}$/u);
  assert.equal(reviewUrl.includes(editorSession), false);
  assert.equal(new URL(projectUrl).origin, new URL(reviewUrl).origin);
  const pending = await callEditor(reviewUrl, 'snapshot');
  assert.equal((await pending.json()).snapshot.decision, 'PENDING');
  assert.deepEqual(editor.handoff(parentId), { handoff: null, revision: 0 });

  const saved = await callEditor(reviewUrl, 'tools/call', {
    name: 'submit_stage5_review', arguments: { token: 'current-review' },
  });
  assert.equal((await saved.json()).structuredContent.decision, 'APPROVED');
  assert.deepEqual(editor.handoff(parentId), { handoff: null, revision: 1, snapshot: workshop });
  const message = { role: 'user', content: [{ type: 'text', text: '请继续下一张审阅卡' }] };
  const send = callEditor(reviewUrl, 'ui/message', message);
  await messageReceived;
  await nextEventLoop();
  const handoff = editor.handoff(parentId).handoff;
  assert.equal(handoff?.text, message.content[0].text);
  assert.deepEqual(editor.handoff(otherId, handoff.id), { handoff: null, revision: 0 });
  editor.handoff(parentId, handoff.id);
  assert.equal((await send).status, 200);
  assert.equal((await callEditor(reviewUrl, 'ui/message', message)).status, 200);
  assert.equal(editor.handoff(parentId).handoff, null);
});

test('浏览器启动失败时保留可手动打开的编辑器地址', async (t) => {
  const editor = createWorkshopLocalEditor({
    readResource: async () => ({ contents: [{ text: '<!doctype html><p>审阅</p>' }] }),
    callTool: async () => ({}),
    launchBrowser: async () => { throw new Error('浏览器启动失败'); },
  });
  t.after(() => editor.close());
  const id = editor.register({ uri: 'ui://review/current', snapshot: {}, scope: {} });
  const { url, opened } = await editor.open(id);
  assert.equal(opened, false);
  assert.equal(new URL(url).hostname, '127.0.0.1');
  assert.equal((await callEditor(url, 'snapshot')).status, 200);
});
