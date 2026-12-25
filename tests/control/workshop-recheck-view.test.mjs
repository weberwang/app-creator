import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 生产视图使用同一组入口和阶段记录，旧会话 ID 不能替代重新审阅的原记录 ID。 */
const stageId = 'requirements-scope', upstream = 'commercial-initiation';
const record = { id: 'project:' + 'a'.repeat(64), title: '需求范围', workItemPath: '@project',
  decision: 'APPROVED', historyId: 'original' };
const recheck = { key: 'b'.repeat(64), message: '立项依据已变更。' };
const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);

/** 在事件循环下一轮核对异步读取和打开请求。 */
function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

/** 模拟节点的文本替换、可见性和点击，避免直接调用内部视图函数。 */
function element(tag) {
  const handlers = new Map();
  return {
    tag, children: [], classList: { add() {}, remove() {}, toggle() {} },
    set textContent(value) { this.text = value; this.children = []; },
    get textContent() { return (this.text || '') + this.children.map((node) => node.textContent).join(''); },
    get childElementCount() { return this.children.length; },
    setAttribute() {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.text = ''; this.children = items; },
    addEventListener(name, handler) { handlers.set(name, handler); },
    click() { if (!this.disabled) handlers.get('click')?.(); },
    button(label) {
      if (this.hidden) return;
      if (tag === 'button' && this.textContent === label) return this;
      for (const child of this.children) {
        const match = child.button(label);
        if (match) return match;
      }
    },
  };
}

/** 只模拟工具边界和子卡挂载，阶段、标签、返回确认与子卡挂载都由实际脚本处理。 */
async function mount({ reviews = [], recheckNotice, previous = [], entry, respond, initial, read } = {}) {
  const nodes = new Map(), calls = [], history = [], opened = [], draftIds = [];
  let reviewed;
  /** 每个控件在多次重绘中使用同一个节点。 */
  const get = (id) => nodes.get(id) ?? nodes.set(id, element(id)).get(id);
  const window = {
    mountWorkshopHistory: () => ({ open: (...args) => history.push(args), dispose() {} }),
    /** 通过真实子卡回调触发交接，保留开卡记录以检查是否重复提交。 */
    mountWorkshopInlineReview({ onReviewed }) {
      reviewed = onReviewed;
      return {
        /** 跨刷新只核对草稿身份，不以旧会话 ID 恢复字段。 */
        open(data, id) { opened.push(data); draftIds.push(id); },
      };
    } };
  const context = createContext({ window, document: { getElementById: get, createElement: element } });
  runInContext(await readFile(new URL('workshop-card-actions.js', assets), 'utf8'), context);
  runInContext(await readFile(new URL('workshop-progress-actions.js', assets), 'utf8'), context);
  for (const file of ['workshop-stage-overview.html', 'app-workshop.html']) {
    const source = await readFile(new URL(file, assets), 'utf8');
    for (const [, script] of source.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  }
  const snapshot = initial || { editorSession: 'editor', current: { stageId }, focusReviewId: entry?.id,
    reviewEntries: entry ? [entry] : [], stages: [{ id: upstream, label: '立项' }, { id: stageId, label: '范围', status: 'stale' }] };
  /** 分阶段返回材料，所有写入或开卡意图都留下可断言的调用记录。 */
  async function callTool(name, args) {
    calls.push({ name, ...args });
    if (read && name !== 'open_workshop_inline_review') return read(name, args);
    if (name !== 'read_app_workshop_stage') return respond?.();
    return args.stageId === stageId ? { stageId, reviews, recheckNotice } : { stageId: upstream, reviews: previous };
  }
  context.mountProjectWorkshop({ callTool, projectPath: 'D:/项目', snapshot });
  if (!snapshot.focusReviewId) get('workshop-stages').children[1].children[0].click();
  await settle();
  return { calls, opened, draftIds, history, get, reviewed, hint: get('workshop-next-step'), card: get('workshop-preview-content'),
    summary: get('workshop-stage-summary'), status: get('workshop-preview-status') };
}

/** 模拟一次真实交接后的两次读取，允许阶段详情比全局快照更新。 */
async function afterReview({ entries = [], details = {}, projectId = 'p', current, workItems, stage = stageId } = {}) {
  const stages = [{ id: upstream, label: '立项' }, { id: stage, label: '范围', status: 'current' }];
  const entry = { id: 'sent', stageId: stage, title: '已送审', decision: 'PENDING', openable: true,
    workItemPath: current?.path || '@project' };
  const initial = { editorSession: 'editor', stages, current: current || { stageId: stage, projectId: 'p' }, workItems,
    focusReviewId: entry.id, reviewEntries: [entry] };
  let refreshed = false;
  const panel = await mount({ initial, respond: () => ({ html: '审阅卡' }),
    /** 首屏按焦点开卡，提交后从新快照和正式记录恢复。 */
    read(name, args) {
      if (name === 'read_app_workshop') {
        refreshed = true;
        return { stages, current: { ...initial.current, projectId }, workItems, reviewEntries: entries };
      }
      if (refreshed && details instanceof Error) throw details;
      return { ...args, reviews: [], moduleOverview: [], ...(refreshed && details) };
    } });
  assert.deepEqual(panel.draftIds, [entry.id]);
  assert.equal(panel.hint.textContent, '');
  panel.reviewed(entry.id);
  await settle();
  assert.deepEqual(panel.calls.map((call) => call.name), ['read_app_workshop_stage', 'open_workshop_inline_review',
    'read_app_workshop', 'read_app_workshop_stage']);
  return panel;
}

test('交接后只提示回读可打开的下一项，用户点击才开卡，切换阶段清除提示', async () => {
  const next = { ...record, stageId, id: 'next', title: '核对范围', decision: 'PENDING', openable: true };
  const panel = await afterReview({ entries: [{ ...next, id: 'old', title: '旧稿', status: 'SUPERSEDED' }, next] });
  assert.match(panel.hint.textContent, /下一步.*核对范围.*打开审阅卡/);
  assert.doesNotMatch(panel.hint.textContent, /旧稿|已通过/);
  panel.card.button('打开审阅卡').click();
  await settle();
  assert.deepEqual(panel.draftIds, ['sent', 'next']);
  panel.get('workshop-stages').children[0].children[0].click();
  await settle();
  assert.equal(panel.hint.textContent, '');
});

test('提交后按本次开卡的模块定位同阶段待办，不指向其他工作项', async () => {
  const stage = 'scene-production';
  const current = { stageId: stage, projectId: 'p', path: 'home.json', title: '首页', visualStage: 'V2' };
  const other = { ...current, path: 'login.json', title: '登录页' };
  const next = { stageId: stage, visualStage: 'V2', workItemPath: current.path, id: 'home', title: '设计图', decision: 'PENDING', openable: true };
  const panel = await afterReview({ stage, current, workItems: [other, current],
    entries: [{ ...next, id: 'login', workItemPath: other.path }, next] });
  assert.equal(panel.calls.at(-1).workItemPath, current.path);
  assert.match(panel.hint.textContent, /首页.*V2.*设计图.*打开审阅卡/);
  panel.get('workshop-module-tabs').children[0].click();
  await settle();
  assert.equal(panel.hint.textContent, '');
});

test('提交后优先处理前置审阅和受阻原因，等待同步、返修及无待办时不许诺已推进', async () => {
  const next = { ...record, id: 'next', title: '同级待审', decision: 'PENDING', openable: true };
  const prior = await afterReview({ details: { reviews: [next], recheckNotice: { upstreamStageId: upstream, message: '先确认立项。' } } });
  assert.match(prior.hint.textContent, /立项.*前置审阅/);
  assert.ok(prior.summary.button('前往上游阶段'));
  const blocked = { stageId, projectId: 'p', title: '范围', path: 'scope.json', state: 'BLOCKED', blocking: ['材料缺失'] };
  const panel = await afterReview({ current: blocked, workItems: [blocked] });
  assert.match(panel.hint.textContent, /范围.*阻断/);
  assert.match(panel.summary.textContent, /材料缺失/);
  for (const [decision, expected] of [['ROUTES_SELECTED', /等待 Codex 同步/], ['REJECTED', /等待 Codex.*重新送审/],
    ['APPROVED', /暂无待审项.*原 Codex 对话/], ['PENDING', /尚未送审/]]) {
    const result = await afterReview({ details: { reviews: [{ ...record, decision, openable: false }] } });
    assert.match(result.hint.textContent, expected);
    assert.doesNotMatch(result.hint.textContent, /已通过|已进入|打开审阅卡/);
  }
});

test('交接后换项目或回读失败不显示下一步，失效版本不再提示打开', async () => {
  const next = { ...record, id: 'old', stageId, decision: 'PENDING', reviewVersion: 'old', openable: true };
  const expired = await afterReview({ entries: [next] });
  assert.doesNotMatch(expired.hint.textContent, /打开审阅卡|需求范围/);
  const changed = await afterReview({ projectId: 'another' });
  assert.equal(changed.hint.textContent, '');
  const failed = await afterReview({ details: new Error('阶段读取失败') });
  assert.equal(failed.hint.textContent, '');
  assert.equal(failed.status.textContent, '阶段读取失败');
});

test('重新审阅保留历史入口，不自动打开旧会话，点击才以原记录和当前校验值打开卡内审阅', async () => {
  const entry = { ...record, stageId, id: 'old-session', decision: 'PENDING', openable: true };
  const { card, summary, calls, opened, draftIds, history } = await mount({ entry,
    reviews: [{ ...record, decision: 'PENDING', recheck, summary: '旧稿', feedback: '旧意见' }], respond: () => ({ html: '原卡' }) });
  assert.match(summary.textContent, /需重新确认.*立项依据已变更/);
  assert.doesNotMatch(summary.textContent, /旧稿|旧意见/);
  assert.equal(card.textContent, '');
  assert.equal(card.button('打开审阅卡'), undefined);
  summary.button('回看记录').click();
  assert.deepEqual(history.map(([id, owner, origin]) => [id, owner, origin.label]), [['original', '@project', '返回阶段详情']]);
  assert.equal(history[0][2].button, summary.button('回看记录'));
  assert.equal(calls.length, 1);
  summary.button('立即处理').click();
  await settle();
  assert.deepEqual(calls.slice(1), [{ name: 'open_workshop_inline_review', projectPath: 'D:/项目', editorId: 'editor',
    workItemPath: '@project', reviewId: record.id, recheckKey: recheck.key }]);
  assert.deepEqual(opened, [{ html: '原卡' }]);
  assert.deepEqual(draftIds, [record.id]);
});

test('返回阶段先告知影响，可取消，确认后才透传校验值，等待期间不能重复打开', async () => {
  let finish;
  const { summary, calls } = await mount({ reviews: [{ ...record, recheck: { ...recheck, returnRequired: true } }],
    respond: () => new Promise((resolve) => { finish = resolve; }) });
  summary.button('重新审阅').click();
  assert.match(summary.textContent, /返回本阶段.*下游阶段需依次重新确认.*历史审阅记录和文件都会保留/);
  summary.button('取消').click();
  assert.equal(summary.button('确认返回并审阅'), undefined);
  summary.button('重新审阅').click();
  assert.equal(calls.length, 1);
  const confirm = summary.button('确认返回并审阅');
  confirm.click();
  confirm.click();
  assert.equal(confirm.disabled, true);
  assert.equal(summary.button('取消').disabled, true);
  assert.deepEqual(calls.slice(1), [{ name: 'open_workshop_inline_review', projectPath: 'D:/项目', editorId: 'editor',
    workItemPath: '@project', reviewId: record.id, recheckKey: recheck.key }]);
  finish({ html: '原卡' });
  await settle();
  assert.equal(confirm.disabled, false);
});

test('工具拒绝过期重审请求时显示错误并恢复按钮', async () => {
  const { summary, status, opened } = await mount({ reviews: [{ ...record, recheck }],
    respond: () => { throw new Error('阶段已变化，请刷新工坊。'); } });
  summary.button('立即处理').click();
  await settle();
  assert.equal(status.textContent, '阶段已变化，请刷新工坊。');
  assert.equal(summary.button('立即处理').disabled, false);
  assert.deepEqual(opened, []);
});

test('同阶段前置审阅和跨阶段上游均定位指定记录，不提交审阅', async () => {
  for (const target of [stageId, upstream]) {
    const blocked = { ...record, recheck: { message: '先核对前置依据。',
      ...(target !== stageId && { upstreamStageId: target }), upstreamReviewId: 'first' } };
    const first = { ...record, id: 'first', title: '前置审阅' };
    const { card, summary, calls } = await mount({ reviews: [blocked, first], previous: [record, first] });
    assert.equal(summary.button('重新审阅'), undefined);
    summary.button(target === stageId ? '查看前置审阅' : '前往上游阶段').click();
    await settle();
    assert.match(card.textContent, /^前置审阅/);
    assert.deepEqual(calls.map(({ name, stageId }) => [name, stageId]),
      [['read_app_workshop_stage', stageId], ['read_app_workshop_stage', target]]);
  }
});

test('材料缺失时只能回看并提示修复后刷新，不能借旧待审入口绕过', async () => {
  const { card, summary, calls } = await mount({ reviews: [{ ...record, decision: 'PENDING', openable: true,
    recheck: { message: '缺少需求文件。' } }] });
  assert.match(summary.textContent, /缺少需求文件.*修复审阅材料后刷新/);
  assert.ok(summary.button('回看记录'));
  assert.equal(summary.button('重新审阅'), undefined);
  assert.equal(card.button('打开审阅卡'), undefined);
  assert.equal(calls.length, 1);
});

test('阶段没有记录时仍显示上游提示和可用跳转入口', async () => {
  const { summary, card, calls } = await mount({ recheckNotice: { message: '立项需要重新确认。', upstreamStageId: upstream },
    previous: [record] });
  assert.equal(summary.hidden, false);
  assert.match(summary.textContent, /立项需要重新确认/);
  summary.button('前往上游阶段').click();
  await settle();
  assert.match(card.textContent, /需求范围/);
  assert.equal(calls[1].stageId, upstream);
  assert.equal(summary.hidden, true);
});

/** 前置目标由服务端指定，不能借同名或过期入口换到其他工作项。 */
test('同阶段直接打开可处理的前置槽，不打开依赖它的审阅', async () => {
  const first = { ...record, id: 'first', title: '盈利模式', decision: 'PENDING', openable: true };
  const blocked = { ...record, recheck: { message: '请先确认盈利模式。', upstreamReviewId: first.id } };
  const { summary, calls } = await mount({ reviews: [blocked, first], respond: () => ({ html: '前置卡' }) });
  assert.match(summary.textContent, /研发流程 → 范围 → 盈利模式 → 立即处理/);
  summary.button('立即处理').click();
  await settle();
  assert.deepEqual(calls.slice(1).map((call) => [call.workItemPath, call.reviewId]), [['@project', 'first']]);
});

/** 上游仅有阶段标识时，点击后重新读取，只有唯一且无需回退的目标允许直达。 */
test('上游唯一待办可直达，多项分别办理，回退仍需用户确认', async () => {
  const recheckNotice = { message: '先确认立项。', upstreamStageId: upstream };
  const first = { ...record, id: 'original', title: '原始构想', recheck };
  const second = { ...first, id: 'alternative', title: '补充构想', recheck: { ...recheck, key: 'c'.repeat(64) } };
  for (const previous of [[first], [first, second], [{ ...first, recheck: { ...recheck, returnRequired: true } }]]) {
    const { summary, calls } = await mount({ recheckNotice, previous, respond: () => ({ html: '目标卡' }) });
    assert.match(summary.textContent, /研发流程 → 立项/);
    summary.button('前往上游阶段').click();
    await settle();
    if (previous.length === 2) {
      assert.equal(calls.length, 2);
      assert.match(summary.textContent, /原始构想.*立即处理.*补充构想.*立即处理/);
      summary.children[0].children[1].button('立即处理').click();
      await settle();
      assert.equal(calls[2].reviewId, second.id);
      assert.equal(calls[2].recheckKey, second.recheck.key);
    } else if (previous[0].recheck.returnRequired) {
      summary.button('重新审阅').click();
      assert.ok(summary.button('确认返回并审阅'));
      assert.equal(calls.length, 2);
    } else {
      assert.equal(calls[2].reviewId, first.id);
      assert.equal(calls[2].recheckKey, recheck.key);
      assert.ok(summary.button('立即处理'));
    }
  }
});

test('前置槽已经失效时，不能因其他候选唯一就打开无关卡片', async () => {
  const { summary, calls } = await mount({ recheckNotice: { message: '先确认立项。', upstreamStageId: upstream,
    upstreamReviewId: 'lost' }, previous: [{ ...record, id: 'unrelated', recheck }] });
  summary.button('前往上游阶段').click();
  await settle();
  assert.deepEqual(calls.map(({ name }) => name), ['read_app_workshop_stage', 'read_app_workshop_stage']);
});
