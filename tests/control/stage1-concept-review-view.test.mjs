import { STAGE2_MONETIZATION_OPTIONS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { languagePanel } from '../../skills/app-workflow-control/scripts/runtime/stage2-languages.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { panel, sample, open } from './project-review-view-harness.mjs';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { renderWorkshopMarkdown } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-markdown.mjs';

/** 两组题可复用候选编号，推荐项只作提示。 */
const choiceGroups = [
  { id: 'q1', title: '选择题材', multiple: false, options: [{ id: 'o1', label: '森林', recommended: true }, { id: 'o2', label: '海岛' }] },
  { id: 'q2', title: '选择玩法', multiple: true, options: [{ id: 'o1', label: '探索' }, { id: 'o2', label: '建造' }] },
];

test('整稿选择题不预选，跨标签保留，按原序提交，校验回执后锁定回显', async () => {
  const instance = await panel('ui://app-workshop/v4/stage2-review.html');
  const review = sample({ reviewKind: 'requirements', reviewText: '题材与玩法', reviewRef: sample().conceptRef, choiceGroups,
    items: ['题材', '玩法'].map((title) => ({ title, id: title, description: title })) });
  await open(instance, review);
  const root = instance.getNode('choice-groups');
  const [single, multi] = root.children;
  const approve = instance.getNode('approve');
  assert.match(single.firstChild.textContent, /题材.*单选/u);
  assert.match(multi.firstChild.textContent, /玩法.*多选/u);
  assert.equal(single.children[1].children[2].textContent, '推荐');
  assert.equal(single.children[1].firstChild.checked, false);
  assert.equal(single.children[2].firstChild.type, 'radio');
  assert.equal(multi.children[1].firstChild.type, 'checkbox');
  /** 触发原生标签选择后的变更事件。 */
  function pick(input) { input.checked = true; input.dispatch('change'); }
  pick(single.children[2].firstChild);
  instance.getNode('section-navigation').firstChild.children[1].dispatch('click');
  assert.equal(approve.disabled, true);
  assert.match(instance.getNode('choice-jump').textContent, /1 题/u);
  let focused = false;
  multi.children[1].firstChild.focus = () => { focused = true; };
  instance.getNode('choice-jump').dispatch('click');
  assert.equal(focused, true);
  pick(multi.children[2].firstChild);
  pick(multi.children[1].firstChild);
  assert.equal(approve.disabled, false);
  const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }, { groupId: 'q2', optionIds: ['o1', 'o2'] }];
  const saved = { ...review, decision: 'APPROVED', decisionRef: { path: 'ok.json' }, choiceAnswers };
  for (const mismatch of [{ choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }, choiceAnswers[1]] },
    { choiceGroups: [{ ...choiceGroups[0], title: '换题' }, choiceGroups[1]] }]) {
    approve.dispatch('click');
    assert.deepEqual(structuredClone(instance.current().params.arguments.choiceAnswers), choiceAnswers);
    await instance.deliver({ id: instance.current().id, result: { structuredContent: { ...saved, ...mismatch } } });
    assert.match(instance.getNode('notice').textContent, /无法读取/u);
    assert.equal(approve.disabled, false);
  }
  approve.dispatch('click');
  await instance.deliver({ id: instance.current().id, result: { structuredContent: saved } });
  assert.equal(instance.current().method, 'ui/message');
  assert.equal(root.firstChild.children[2].firstChild.checked, true);
  assert.equal(root.firstChild.children[2].firstChild.disabled, true);
});

test('纯选择题换稿清空旧选择，填写修改意见可跳过必答，退回不带答案', async () => {
  const instance = await panel();
  const review = sample({ choiceGroups, reviewOverview: '', reviewBodyHtml: '' });
  await open(instance, review);
  assert.equal(instance.getNode('concept').hidden, true);
  assert.equal(instance.getNode('plan-visual').hidden, true);
  const root = instance.getNode('choice-groups');
  root.firstChild.children[1].firstChild.checked = true;
  instance.updateEditor({ ...review, reviewVersion: 'new' });
  assert.equal(root.firstChild.children[1].firstChild.checked, false);
  root.firstChild.children[1].firstChild.checked = true;
  const feedback = instance.getNode('feedback');
  feedback.value = '补充备选题材';
  feedback.dispatch('input');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.equal(Object.hasOwn(instance.current().params.arguments, 'choiceAnswers'), false);
});

test('PRD 末组附原型时先实际打开交互页面才能通过', async () => {
  const instance = await panel();
  const review = { title: '产品需求', reviewKind: 'prd-release-scope', reviewText: '交付范围和验收',
    reviewRef: { path: 'docs/prd.md', sha256: 'a'.repeat(64) }, token: 'b'.repeat(32),
    reviewVersion: 'round-1', decision: 'PENDING', prototypeHtml: '<html><body>查看待办</body></html>',
    prototypeRef: { path: 'demo/index.html', sha256: 'c'.repeat(64) } };
  await open(instance, review);
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('prototype-player').hidden, false);
  instance.getNode('open-prototype').dispatch('click');
  assert.ok(instance.getNode('prototype-frame').srcdoc.endsWith(review.prototypeHtml));
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.name, 'submit_stage2_review');
});
test('重启回放的单个 JSON 文本块可恢复试玩入口，恢复过程不提交决定', async () => {
  const instance = await panel();
  const ref = { path: 'docs/prototype.html', sha256: 'a'.repeat(64) };
  const review = sample({ reviewKind: 'core-loop', reviewText: '试玩说明', reviewRef: ref,
    prototypeRef: ref, prototypeHtml: '<html><body>试玩</body></html>' });
  const envelope = { content: [{ type: 'text', text: review.title }], structuredContent: review };
  await instance.deliver({ method: 'ui/notifications/tool-result',
    params: { content: [{ type: 'text', text: JSON.stringify(envelope) }] } });
  assert.equal(instance.getNode('review').hidden, false);
  instance.getNode('open-prototype').dispatch('click');
  assert.ok(instance.getNode('prototype-frame').srcdoc.includes(review.prototypeHtml));
  assert.equal(instance.requests.some(({ method }) => method === 'tools/call'), false);
});

test('截断的历史结果仅提示从工坊重开，子组件不重放送审或交接', async () => {
  const instance = await panel();
  await instance.deliver({ method: 'ui/notifications/tool-result',
    params: { content: [{ type: 'text', text: '{"content":[],"structuredContent":' }] } });
  assert.match(instance.getNode('connection').textContent, /无法读取完整审阅记录/u);
  await instance.deliver({ method: 'ui/notifications/tool-input', params: { arguments: {
    workItemPath: 'project.json', architecturePath: 'architecture.md', previousReview: { requestId: 'old' } } } });
  assert.equal(instance.requests.some(({ method }) => method === 'tools/call'), false);
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: diagramReview('technical-plan') } });
  assert.equal(instance.getNode('review-diagram').hidden, false);
});

test('关键决定与非游戏产品需求使用对应阶段的审阅提交入口', async () => {
  for (const [reviewKind, submitTool] of [['critical-decisions', 'submit_stage1_concept_review'],
    ['requirements', 'submit_stage2_review']]) {
    const instance = await panel();
    await open(instance, {
      title: '待确认方案', reviewKind, reviewText: '当前决定',
      reviewRef: { path: 'plan.md', sha256: 'a'.repeat(64) }, token: 'b'.repeat(32), decision: 'PENDING',
    });
    assert.equal(instance.getNode('review').hidden, false);
    instance.getNode('approve').dispatch('click');
    assert.equal(instance.current().params.name, submitTool);
  }
});

test('GDD 最终四章分别保留标签意见，整卡只提交一次修改请求', async () => {
  const instance = await panel();
  const items = ['内容与进程', '持续游玩设计', '首版范围与产品决定', '试玩证据与验收']
    .map((title, index) => ({ id: `chapter-${index}`, title, description: title + '的设计' }));
  await open(instance, { title: '产品定义', reviewKind: 'gdd-release-scope', reviewText: '末组',
    reviewRef: { path: 'gdd.md', sha256: 'a'.repeat(64) }, token: 'b'.repeat(32), decision: 'PENDING', items });
  /** 章节切换会更新导航节点，始终操作当前卡片。 */
  const tabs = () => instance.getNode('section-navigation').children[0].children;
  assert.equal(tabs().length, 4);
  const feedback = instance.getNode('feedback');
  for (const [index, note] of [[1, '请补充局间变化'], [3, '请说明验证路径']]) {
    tabs()[index].dispatch('click');
    feedback.value = note;
    feedback.dispatch('input');
  }
  tabs()[1].dispatch('click');
  assert.equal(feedback.value, '请补充局间变化');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.filter(request => request.params?.name === 'submit_stage2_review').length, 1);
  const result = instance.current().params.arguments;
  assert.equal(result.decision, 'REJECTED');
  assert.match(result.feedback, /持续游玩设计.*请补充局间变化/u);
  assert.match(result.feedback, /试玩证据与验收.*请说明验证路径/u);
});

test('版本范围、成长与验收支持提出讨论并恢复已保存的阶段 2 审阅', async () => {
  const instance = await panel();
  const review = {
    title: '游戏产品定义', reviewKind: 'gdd-release-scope',
    reviewText: '每轮解锁新的策略选择。', reviewRef: { path: 'docs/gdd.md', sha256: 'a'.repeat(64) },
    token: 'b'.repeat(32), reviewVersion: 'round-1', decision: 'PENDING',
  };
  await open(instance, review);
  assert.equal(instance.getNode('review').hidden, false);
  assert.match(instance.getNode('review-path').textContent, /阶段 2 › 版本范围、成长与验收/u);
  const feedback = instance.getNode('feedback');
  feedback.value = '目前缺少持续游玩的亮点，请一起讨论设计。';
  feedback.dispatch('input');
  instance.getNode('approve').dispatch('click');
  const submission = instance.current();
  assert.equal(submission.params.name, 'submit_stage2_review');
  assert.equal(submission.params.arguments.decision, 'REJECTED');
  assert.equal(submission.params.arguments.feedback, feedback.value);
  const saved = { ...review, decision: 'REJECTED', feedback: feedback.value,
    decisionRef: { path: 'reviews/replayability.json', sha256: 'c'.repeat(64) } };
  await instance.deliver({ id: submission.id, result: { structuredContent: saved } });
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /游戏产品定义.*需要修改/u);
  const reopened = await panel();
  await open(reopened, saved);
  assert.equal(reopened.getNode('review').hidden, false);
  assert.equal(reopened.getNode('submitted-feedback').textContent, saved.feedback);
});

test('非游戏产品可分组审阅，产品方案可提交讨论意见并恢复', async () => {
  const items = [
    ['prd-positioning', '产品方案'], ['prd-user-journey', '用户流程与功能设计'],
    ['prd-release-scope', '交付范围与验收'],
  ];
  for (const [reviewKind, label] of items) {
    const instance = await panel();
    const review = { title: '产品需求', reviewKind, reviewText: '当前产品方案',
      reviewRef: { path: 'docs/prd.md', sha256: 'a'.repeat(64) }, token: 'b'.repeat(32),
      reviewVersion: 'round-1', decision: 'PENDING' };
    await open(instance, review);
    assert.equal(instance.getNode('review').hidden, false);
    assert.equal(instance.getNode('review-path').textContent, `项目 › 阶段 2 › ${label}`);
    const feedback = instance.getNode('feedback');
    if (reviewKind === 'prd-positioning') {
      feedback.value = '请一起讨论如何更好解决用户问题。';
      feedback.dispatch('input');
    }
    instance.getNode('approve').dispatch('click');
    const submission = instance.current();
    assert.equal(submission.params.name, 'submit_stage2_review');
    assert.equal(submission.params.arguments.decision, feedback.value ? 'REJECTED' : 'APPROVED');
    if (feedback.value) {
      const saved = { ...review, decision: 'REJECTED', feedback: feedback.value,
        decisionRef: { path: 'reviews/value.json', sha256: 'c'.repeat(64) } };
      await instance.deliver({ id: submission.id, result: { structuredContent: saved } });
      const reopened = await panel();
      await open(reopened, saved);
      assert.equal(reopened.getNode('submitted-feedback').textContent, saved.feedback);
    }
  }
});

test('非游戏技术方案没有游戏模板时仍可审阅', async () => {
  const instance = await panel();
  await open(instance, {
    title: '技术方案', reviewKind: 'technical-plan', reviewText: '当前技术方案',
    reviewRef: { path: 'architecture.md', sha256: 'a'.repeat(64) }, token: 'b'.repeat(32), decision: 'PENDING',
  });
  assert.equal(instance.getNode('review').hidden, false);
  assert.equal(instance.getNode('prototype').hidden, true);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.name, 'submit_stage3_review');
});

/** 为阶段卡提供绑定源图、预览和真实轮次的示例数据。 */
function diagramReview(reviewKind) {
  return {
    title: '方案审阅', reviewKind, reviewText: '当前方案',
    reviewRef: { path: 'docs/plan.md', sha256: 'a'.repeat(64) },
    reviewDiagram: { title: reviewKind === 'technical-plan' ? '技术设计图' : '完整流程图',
      sourceRef: { path: 'docs/flow.drawio', sha256: 'c'.repeat(64) },
      previewRef: { path: 'docs/flow.png', sha256: 'd'.repeat(64) }, previewData: 'iVBORw0KGgo=' },
    token: 'b'.repeat(32), reviewVersion: 'round-1', decision: 'PENDING',
  };
}

test('游戏与非游戏阶段卡显示图件、源文件，并切换适应卡片和原始尺寸', async () => {
  for (const reviewKind of ['gdd-game-loop', 'prd-user-journey', 'technical-plan']) {
    const instance = await panel();
    const review = diagramReview(reviewKind);
    await open(instance, review);
    assert.equal(instance.getNode('review-diagram').hidden, false);
    assert.equal(instance.getNode('diagram-title').textContent, review.reviewDiagram.title);
    assert.equal(instance.getNode('diagram-source').textContent, '可编辑源图：docs/flow.drawio');
    assert.equal(instance.getNode('diagram-image').src, 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(instance.getNode('diagram-image').alt, review.reviewDiagram.title);
    const size = instance.getNode('diagram-size');
    assert.equal(size.textContent, '查看原始尺寸');
    size.dispatch('click');
    assert.equal(size.textContent, '适应卡片');
    instance.updateEditor(review);
    assert.equal(size.textContent, '查看原始尺寸');
    size.dispatch('click');
    assert.equal(size.textContent, '适应卡片');
    size.dispatch('click');
    assert.equal(size.textContent, '查看原始尺寸');
  }
  const plain = await panel();
  await open(plain, sample());
  assert.equal(plain.getNode('review-diagram').hidden, true);
  assert.equal(plain.getNode('diagram-image').src, undefined);
});

test('阶段卡拒绝图件版本或预览变化后的提交结果并允许重试', async () => {
  const instance = await panel();
  const review = diagramReview('gdd-game-loop');
  await open(instance, review);
  const saved = { ...review, decision: 'APPROVED',
    decisionRef: { path: 'reviews/game-loop.json', sha256: 'e'.repeat(64) } };
  for (const reviewDiagram of [
    { ...review.reviewDiagram, sourceRef: { ...review.reviewDiagram.sourceRef, sha256: 'f'.repeat(64) } },
    { ...review.reviewDiagram, previewRef: { ...review.reviewDiagram.previewRef, sha256: 'f'.repeat(64) } },
    { ...review.reviewDiagram, previewData: 'aGVsbG8=' },
    undefined,
  ]) {
    instance.getNode('approve').dispatch('click');
    const request = instance.current();
    assert.equal(request.params.name, 'submit_stage2_review');
    await instance.deliver({ id: request.id, result: { structuredContent: { ...saved, reviewDiagram } } });
    assert.match(instance.getNode('notice').textContent, /无法读取/);
    assert.equal(instance.getNode('approve').disabled, false);
  }
  instance.getNode('approve').dispatch('click');
  await instance.deliver({ id: instance.current().id, result: { structuredContent: saved } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(instance.current().method, 'ui/message');
});

test('阶段卡拒绝非 Base64 图像内容', async () => {
  const instance = await panel();
  const review = diagramReview('technical-plan');
  review.reviewDiagram.previewData = 'x" onerror="alert(1)';
  await open(instance, review);
  assert.equal(instance.getNode('review').hidden, true);
  assert.equal(instance.getNode('diagram-image').src, undefined);
});

test('构想确认保存后自动交接一次', async () => {
  const instance = await panel();
  await open(instance, sample(), {});
  assert.notEqual(instance.getNode('review').hidden, false);
  await open(instance);
  assert.equal(instance.getNode('concept').textContent, '探索森林\n<script>保留原文</script>');
  const count = instance.requests.length;
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.method, 'tools/call');
  assert.equal(submitted.params.name, 'submit_stage1_concept_review');
  assert.equal(submitted.params.arguments.decision, 'APPROVED');
  assert.equal(instance.getNode('approve').disabled, true);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count + 1);
  await instance.deliver({ id: submitted.id, result: { structuredContent: sample({ decision: 'APPROVED', decisionRef: { path: 'review/result.json', sha256: 'c'.repeat(64) } }) } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(instance.getNode('approve').hidden, false);
  assert.equal(instance.requests.length, count + 2);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /审阅《玩法与题材构想》已确认/);
  assert.doesNotMatch(instance.current().params.content[0].text, /review\/result\.json/);
  await instance.deliver({ id: instance.current().id, result: {} });
  assert.equal(instance.getNode('approve').hidden, true);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count + 2);
});

test('整卡修改意见提交失败或错绑令牌后保留输入并可重试', async () => {
  const instance = await panel();
  await open(instance);
  instance.getNode('feedback').value = '请增加探索目标';
  instance.getNode('approve').dispatch('click');
  const first = instance.current();
  assert.equal(first.params.arguments.feedback, '请增加探索目标');
  await instance.deliver({ id: first.id, error: { message: '请重试' } });
  assert.equal(instance.getNode('feedback').value, '请增加探索目标');
  instance.getNode('approve').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: { structuredContent: sample({ token: 'x'.repeat(32), decision: 'REJECTED', feedback: '请增加探索目标', decisionRef: { path: 'review/result.json' } }) } });
  assert.match(instance.getNode('notice').textContent, /无法读取/);
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const third = instance.current();
  await instance.deliver({ id: third.id, result: { structuredContent: sample({ decision: 'REJECTED', feedback: '请增加探索目标', decisionRef: { path: 'review/result.json' } }) } });
  assert.match(instance.getNode('status').textContent, /等待调整/);
  const handoff = instance.current();
  assert.equal(handoff.method, 'ui/message');
  assert.match(handoff.params.content[0].text, /用户意见「请增加探索目标」/);
  assert.doesNotMatch(handoff.params.content[0].text, /review\/result\.json/);
  await instance.deliver({ id: handoff.id, error: { message: '通知失败' } });
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
});

/** 同一工坊子会话的审阅身份与服务器登记的原始交接。 */
const inlineReview = { projectPath: '/game', workItemPath: 'project.json', editorSession: 'child',
  reviewVersion: 'round-1', reconnectKey: 'same-review' };

/** 模拟已经写入项目的完整回执，手动注入错绑字段验证卡片不会代发。 */
function savedReview(review, input, overrides = {}) {
  return { ...review, ...input, decisionSource: 'panel', decisionRef: { path: 'review/result.json', sha256: 'a'.repeat(64) },
    workshopContinuation: { projectPath: review.projectPath, workItemPath: review.workItemPath,
      requestId: 'original', status: 'registered', message: '继续原审阅' }, ...overrides };
}

test('同一张卡提交和首次回读均超时，原样点击只再回读，迟到的回执不重复交接', async () => {
  const ui = await panel(undefined, { inline: true });
  const review = sample(inlineReview);
  await open(ui, review);
  const note = ui.getNode('feedback');
  note.value = '补充萤火的用途。';
  note.dispatch('input');
  const confirm = ui.getNode('approve');
  confirm.dispatch('click');
  const submit = ui.current();
  const receipt = savedReview(review, submit.params.arguments);
  await ui.expireRequest();
  const read = ui.current();
  assert.equal(read.params.name, 'read_project_review_submission');
  assert.deepEqual(structuredClone(read.params.arguments), { token: review.token });
  await ui.expireRequest();
  assert.equal(note.value, '补充萤火的用途。');
  assert.match(ui.getNode('notice').textContent, /先核对原决定/);
  confirm.dispatch('click');
  const retry = ui.current();
  assert.equal(retry.params.name, read.params.name);
  assert.notEqual(retry.id, read.id);
  for (const { id } of [submit, read, retry]) await ui.deliver({ id, result: { structuredContent: receipt } });
  assert.equal(ui.current().method, 'workshop/deliver');
  assert.equal(ui.current().params.target.requestId, 'original');
  assert.equal(ui.current().params.message.content[0].text, '继续原审阅');
  assert.equal(ui.requests.filter((call) => call.params?.name === 'submit_stage1_concept_review').length, 1);
  assert.equal(ui.requests.filter((call) => call.method === 'workshop/deliver').length, 1);
  await ui.deliver({ id: ui.current().id, result: { state: { status: 'waiting' }, result: {} } });
  assert.equal(confirm.hidden, true);
});

test('超时后确认本轮尚未保存，不自动提交，用户再次点击可在同轮重连后完成', async () => {
  const ui = await panel(undefined, { inline: true });
  const review = sample(inlineReview);
  await open(ui, review);
  const confirm = ui.getNode('approve');
  confirm.dispatch('click');
  await ui.expireRequest();
  const pending = { decision: 'PENDING', token: review.token, reviewVersion: review.reviewVersion };
  await ui.deliver({ id: ui.current().id, result: { structuredContent: pending } });
  assert.match(ui.getNode('notice').textContent, /尚未保存/);
  assert.equal(ui.current().params.name, 'read_project_review_submission');
  assert.equal(confirm.disabled, false);
  confirm.dispatch('click');
  const retry = ui.current();
  assert.equal(retry.params.name, 'submit_stage1_concept_review');
  const token = 'r'.repeat(32);
  await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
    params: { token, editorSession: 'reconnected', reviewVersion: review.reviewVersion } });
  await ui.deliver({ id: retry.id, result: { structuredContent: savedReview(review, retry.params.arguments, { token }) } });
  assert.equal(ui.current().method, 'workshop/deliver');
});

test('回读不能使用另一轮、其他窗口来源、不同意见或未登记的续作', async () => {
  for (const mismatch of [{ reviewVersion: 'new-round' }, { token: 'x'.repeat(32) }, { decisionSource: 'chat' },
    { feedback: '不同意见' }, { decision: 'APPROVED' }, { decisionRef: undefined }, { workshopContinuation: undefined },
    { workshopContinuation: { requestId: 'foreign', projectPath: '/other', workItemPath: 'project.json' } }]) {
    const ui = await panel(undefined, { inline: true });
    const review = sample(inlineReview);
    await open(ui, review);
    ui.getNode('feedback').value = '原始意见';
    ui.getNode('approve').dispatch('click');
    const submit = ui.current();
    await ui.deliver({ id: submit.id, result: {} });
    const read = ui.current();
    assert.equal(read.params.name, 'read_project_review_submission');
    await ui.deliver({ id: read.id, result: { structuredContent: savedReview(review, submit.params.arguments, mismatch) } });
    assert.equal(ui.current(), read);
    assert.equal(ui.getNode('feedback').value, '原始意见');
    assert.equal(ui.getNode('approve').disabled, false);
    assert.match(ui.getNode('notice').textContent, /无法核实|无法读取/);
  }
});

test('重新打开已完成的决定无需令牌，可查看并主动交接', async () => {
  const instance = await panel();
  await open(instance, sample({ token: undefined, decision: 'REJECTED', feedback: '请调整主题', decisionRef: { path: 'review/old.json' } }));
  assert.equal(instance.getNode('review').hidden, false);
  assert.equal(instance.getNode('submitted-feedback').textContent, '请调整主题');
  assert.equal(instance.getNode('feedback-editor').hidden, true);
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  assert.match(instance.current().params.content[0].text, /用户意见「请调整主题」/);
});

/** 提供阶段 2 真实协议的审阅快照。 */
function stage2Sample(overrides = {}) {
  return {
    title: '盈利模式选择', reviewKind: 'monetization', reviewText: '推荐广告，优先在自然间隙展示。',
    reviewRef: { path: 'product/recommendation.md', sha256: 'd'.repeat(64) },
    options: [
      { id: 'purchase', label: '内购' }, { id: 'ads', label: '广告' },
      { id: 'mixed', label: '混合' }, { id: 'none', label: '本版暂无商业化' },
    ],
    token: 'e'.repeat(32), decision: 'PENDING', ...overrides,
  };
}

/** 使用真实选项，防止固定长度的视图校验拒绝新增模式。 */
test('盈利模式卡接受完整选项并提交付费下载', async () => {
  const instance = await panel();
  await open(instance, stage2Sample({ options: STAGE2_MONETIZATION_OPTIONS }));
  assert.equal(instance.getNode('languages').hidden, true);
  const items = instance.getNode('option-list').children;
  assert.equal(items.length, STAGE2_MONETIZATION_OPTIONS.length);
  const index = STAGE2_MONETIZATION_OPTIONS.findIndex(({ id }) => id === 'paid-download');
  for (const label of items) {
    assert.equal(label.tagName, 'label');
    assert.deepEqual(label.children.map((node) => node.tagName), ['input', 'span']);
    assert.equal(label.firstChild.type, 'radio');
  }
  items[index].firstChild.dispatch('change');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.selectedId, 'paid-download');
  assert.equal(Object.hasOwn(instance.current().params.arguments, 'selectionDetails'), false);
});

/** 模拟用户切换语言复选框，浏览器触发 change 前会先更新 checked。 */
function toggleLanguage(instance, code) {
  const input = instance.getNode('language-list').children.find((label) => label.firstChild.value === code).firstChild;
  assert.equal(input.type, 'checkbox');
  input.checked = !input.checked;
  input.dispatch('change');
}

test('语言卡超时回读必须保持所选模式、支持列表、回退语言和手动切换决定一致', async () => {
  for (const changed of [null, { defaultLanguage: 'zh-CN' }, { allowLanguageSwitch: true }]) {
    const ui = await panel(undefined, { inline: true });
    const review = stage2Sample({ ...inlineReview, ...languagePanel() });
    await open(ui, review);
    ui.getNode('option-list').children[1].firstChild.dispatch('change');
    toggleLanguage(ui, 'zh-CN');
    ui.getNode('approve').dispatch('click');
    const submit = ui.current();
    assert.equal(submit.params.name, 'submit_stage2_review');
    await ui.expireRequest();
    const saved = savedReview(review, submit.params.arguments);
    if (changed) saved.selectionDetails = { ...saved.selectionDetails, ...changed };
    await ui.deliver({ id: ui.current().id, result: { structuredContent: saved } });
    assert.equal(ui.current().method === 'workshop/deliver', !changed);
    assert.equal(ui.getNode('default-language').value, 'en');
    assert.equal(ui.getNode('allow-language-switch').checked, false);
  }
});

test('客户端预选英语，多选后可开启设置中的语言切换，批准后锁定并按决定回显', async () => {
  const instance = await panel();
  const review = stage2Sample(languagePanel());
  await open(instance, review);
  assert.match(instance.getNode('review-path').textContent, /盈利模式与界面语言/u);
  assert.equal(instance.getNode('languages').hidden, false);
  const select = instance.getNode('default-language');
  const manual = instance.getNode('allow-language-switch');
  assert.deepEqual(select.children.map(({ value }) => value), ['en']);
  assert.equal(select.value, 'en');
  assert.equal(manual.disabled, true);
  assert.equal(manual.checked, false);
  instance.getNode('option-list').children[1].firstChild.dispatch('change');
  toggleLanguage(instance, 'zh-CN');
  assert.equal(manual.disabled, false);
  manual.checked = true;
  manual.dispatch('change');
  toggleLanguage(instance, 'ja');
  assert.deepEqual(select.children.map(({ value }) => value), ['zh-CN', 'en', 'ja']);
  toggleLanguage(instance, 'zh-CN');
  assert.equal(select.value, 'en');
  select.value = 'ja';
  select.dispatch('change');
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  const selectionDetails = { languages: ['en', 'ja'], defaultLanguage: 'ja', allowLanguageSwitch: true };
  assert.equal(manual.disabled, true);
  assert.equal(submitted.params.arguments.selectedId, 'ads');
  assert.deepEqual(structuredClone(submitted.params.arguments.selectionDetails), selectionDetails);
  const saved = { ...review, decision: 'APPROVED', selectedId: 'ads', selectionDetails, decisionRef: { path: 'mode.json' } };
  await instance.deliver({ id: submitted.id, result: { structuredContent: saved } });
  assert.equal(instance.current().method, 'ui/message');
  assert.equal(manual.disabled, true);
  assert.equal(manual.checked, true);
  const reopened = await panel();
  await open(reopened, saved);
  assert.equal(reopened.getNode('languages').disabled, true);
  assert.equal(reopened.getNode('default-language').disabled, true);
  assert.equal(reopened.getNode('default-language').value, 'ja');
  assert.equal(reopened.getNode('allow-language-switch').disabled, true);
  assert.equal(reopened.getNode('allow-language-switch').checked, true);
  const checked = reopened.getNode('language-list').children.filter((label) => label.firstChild.checked);
  assert.deepEqual(checked.map((label) => label.firstChild.value), ['en', 'ja']);
});

test('沿用项目语言设置，取消回退语种后优先英语，缩减至单语言时清除切换选择', async () => {
  const instance = await panel();
  await open(instance, stage2Sample(languagePanel({ languages: ['zh-CN', 'en', 'ja'], defaultLanguage: 'ja', allowLanguageSwitch: true })));
  const manual = instance.getNode('allow-language-switch');
  assert.equal(manual.checked, true);
  toggleLanguage(instance, 'ja');
  assert.equal(instance.getNode('default-language').value, 'en');
  toggleLanguage(instance, 'zh-CN');
  assert.equal(manual.disabled, true);
  assert.equal(manual.checked, false);
  toggleLanguage(instance, 'ja');
  assert.equal(manual.disabled, false);
  assert.equal(manual.checked, false);
  instance.getNode('option-list').children[1].firstChild.dispatch('change');
  instance.getNode('approve').dispatch('click');
  assert.deepEqual(structuredClone(instance.current().params.arguments.selectionDetails),
    { languages: ['en', 'ja'], defaultLanguage: 'en', allowLanguageSwitch: false });
});

test('单语言开启切换或缺失布尔决定时拒绝回显已批准的卡片', async () => {
  for (const allowLanguageSwitch of [true, undefined, 'false']) {
    const instance = await panel();
    await open(instance, stage2Sample({ ...languagePanel(), decision: 'APPROVED', selectedId: 'ads',
      decisionRef: { path: 'mode.json' }, selectionDetails: { languages: ['en'], defaultLanguage: 'en', allowLanguageSwitch } }));
    assert.match(instance.getNode('connection').textContent, /无法读取完整审阅记录/u);
    assert.equal(instance.getNode('review').hidden, true);
  }
});

test('沿用已有语种，清空后不能批准，仍可仅提交修改意见', async () => {
  const instance = await panel();
  await open(instance, stage2Sample(languagePanel({ languages: ['fr'], defaultLanguage: 'fr', allowLanguageSwitch: false })));
  assert.equal(instance.getNode('default-language').value, 'fr');
  instance.getNode('option-list').children[1].firstChild.dispatch('change');
  toggleLanguage(instance, 'fr');
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('default-language').disabled, true);
  assert.equal(instance.getNode('allow-language-switch').disabled, true);
  assert.equal(instance.getNode('language-required').hidden, false);
  instance.getNode('feedback').value = '请补充法语的适配预算。';
  instance.getNode('feedback').dispatch('input');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const args = instance.current().params.arguments;
  assert.equal(args.decision, 'REJECTED');
  assert.equal(Object.hasOwn(args, 'selectedId'), false);
  assert.equal(Object.hasOwn(args, 'selectionDetails'), false);
});

test('回执中的回退语言或手动切换与提交不一致时保留原选择且不交接', async () => {
  const instance = await panel();
  const review = stage2Sample(languagePanel());
  await open(instance, review);
  instance.getNode('option-list').children[1].firstChild.dispatch('change');
  toggleLanguage(instance, 'zh-CN');
  for (const changed of [{ defaultLanguage: 'zh-CN' }, { allowLanguageSwitch: true }]) {
    instance.getNode('approve').dispatch('click');
    const saved = { ...review, decision: 'APPROVED', selectedId: 'ads', decisionRef: { path: 'mode.json' },
      selectionDetails: { ...instance.current().params.arguments.selectionDetails, ...changed } };
    await instance.deliver({ id: instance.current().id, result: { structuredContent: saved } });
    assert.match(instance.getNode('notice').textContent, /无法读取/u);
    assert.equal(instance.getNode('default-language').value, 'en');
    assert.equal(instance.getNode('allow-language-switch').checked, false);
    assert.equal(instance.getNode('allow-language-switch').disabled, false);
    assert.equal(instance.getNode('approve').disabled, false);
  }
  assert.equal(instance.requests.some(({ method }) => method === 'ui/message'), false);
});

test('盈利模式必须明确选择，确认后自动交接实际选择', async () => {
  const instance = await panel();
  await open(instance, stage2Sample());
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('options').hidden, false);
  assert.equal(instance.getNode('concept').textContent, '推荐广告，优先在自然间隙展示。');
  const option = instance.getNode('option-list').children[1].firstChild;
  option.dispatch('change');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage2_review');
  assert.equal(submitted.params.arguments.selectedId, 'ads');
  const decisionRef = { path: 'reviews/mode.json', sha256: 'f'.repeat(64) };
  await instance.deliver({ id: submitted.id, result: { structuredContent: stage2Sample({
    decision: 'APPROVED', selectedId: 'ads', decisionRef,
  }) } });
  assert.match(instance.getNode('status').textContent, /盈利模式已确认/);
  assert.equal(option.checked, true);
  assert.equal(option.disabled, true);
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /审阅《盈利模式选择》已确认/);
  assert.doesNotMatch(instance.current().params.content[0].text, /reviews\/mode\.json/);
});

test('盈利模式仅可单选，方案章节仍能单独提交修改意见', async () => {
  const instance = await panel();
  const token = 'e'.repeat(32);
  const items = [
    { id: 'section-a', title: '盈利安排', description: '本版方案', children: [
      { id: 'section-a1', title: '商品', description: '商店安排' },
      { id: 'section-a2', title: '奖励', description: '奖励安排' },
    ] },
    { id: 'section-b', title: '体验原则', description: '体验说明' },
  ];
  await open(instance, stage2Sample({ items, reviewOverview: '产品说明', tabReview: { token, edits: [] } }));
  assert.equal(instance.getNode('section-navigation').children[0].children.length, 2);
  assert.equal(instance.getNode('section-items').children.length, 2);
  instance.getNode('section-items').children[1].children[0].children[1].dispatch('click');
  assert.equal(instance.current().params.arguments.id, 'section-a2');
  const sectionDelete = { id: 'section-a2', label: '奖励', operation: 'delete' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [sectionDelete] } } });
  instance.getNode('section-navigation').children[0].children[1].dispatch('click');
  assert.equal(instance.getNode('section-items').hidden, true);
  instance.getNode('section-navigation').children[0].children[0].dispatch('click');
  const cards = instance.getNode('option-list').children;
  assert.equal(cards.length, 4);
  assert.ok(cards.every((label) => label.children.length === 2 && label.firstChild.type === 'radio'));
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.match(instance.current().params.arguments.feedback, /删除「奖励」/);
});

test('核心循环打开隔离的 HTML 原型并核对整卡提交的结果绑定', async () => {
  const instance = await panel();
  const coreLoop = stage2Sample({
    title: '核心循环试玩', reviewKind: 'core-loop', reviewText: '采矿、撤离、结算。',
    prototypeRef: { path: 'prototype/index.html', sha256: '1'.repeat(64) },
    prototypeHtml: '<!doctype html><button onclick="window.score++">试玩</button>', options: undefined,
  });
  await open(instance, coreLoop);
  assert.equal(instance.getNode('options').hidden, true);
  assert.equal(instance.getNode('prototype').textContent, '请先实际试玩原型，再确认核心循环。');
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('prototype-frame').hidden, true);
  instance.getNode('approve').dispatch('click');
  assert.match(instance.getNode('notice').textContent, /先打开 HTML 原型/);
  instance.getNode('open-prototype').dispatch('click');
  const frame = instance.getNode('prototype-frame');
  assert.equal(frame.hidden, false);
  assert.match(frame.srcdoc, /^<!doctype html><meta http-equiv="Content-Security-Policy"/);
  assert.match(frame.srcdoc, /connect-src 'none'/);
  assert.match(frame.srcdoc, /form-action 'none'/);
  assert.ok(frame.srcdoc.endsWith(coreLoop.prototypeHtml));
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const first = instance.current();
  const decisionRef = { path: 'reviews/loop.json', sha256: '2'.repeat(64) };
  await instance.deliver({ id: first.id, result: { structuredContent: {
    ...coreLoop, prototypeRef: { ...coreLoop.prototypeRef, sha256: '3'.repeat(64) }, decision: 'APPROVED', decisionRef,
  } } });
  assert.match(instance.getNode('notice').textContent, /无法读取/);
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: { structuredContent: { ...coreLoop, decision: 'APPROVED', decisionRef } } });
  assert.match(instance.getNode('status').textContent, /核心循环已确认/);
});

test('试玩 iframe 仅允许脚本且无原型时拒绝打开审阅', async () => {
  const { contents: [{ text }] } = await readAppWorkshopResource('ui://app-workshop/v4/stage2-review.html');
  assert.match(text, /<iframe id="prototype-frame"[^>]*sandbox="allow-scripts"/u);
  assert.doesNotMatch(text, /sandbox="[^"]*(?:allow-same-origin|allow-popups|allow-forms)/u);
  const instance = await panel();
  await open(instance, stage2Sample({ title: '试玩', reviewKind: 'core-loop', reviewText: '说明',
    prototypeRef: { path: 'prototype/index.html', sha256: '1'.repeat(64) }, options: undefined }));
  assert.notEqual(instance.getNode('review').hidden, false);
});

test('技术方案按 Markdown 显示正文与章节表格', async () => {
  const instance = await panel();
  const description = '| 数据实体 | 所有者 |\n| --- | --- |\n| 玩家进度 | 进度服务 |';
  const section = { id: 'data', title: '全局数据', description, descriptionHtml: renderWorkshopMarkdown(description) };
  const overview = '# 技术方案';
  await open(instance, {
    title: '技术方案审阅', reviewKind: 'technical-plan', reviewText: description,
    reviewRef: { path: 'docs/architecture.md', sha256: 'a'.repeat(64) },
    templateVersion: 'unity-game-1.0', templateSha256: 'b'.repeat(64),
    reviewOverview: overview, reviewBodyHtml: renderWorkshopMarkdown(overview),
    items: [section], token: 'c'.repeat(32), decision: 'PENDING',
  });
  assert.match(instance.getNode('concept').innerHTML, /<h1>技术方案<\/h1>/u);
  const sectionBody = instance.getNode('section-groups').children[0].children.find(({ className }) => className === 'review-grid-description');
  assert.match(sectionBody.innerHTML, /<table>[\s\S]*<th>所有者<\/th>[\s\S]*<td>进度服务<\/td>/u);
});

test('阶段 3 的全局数据章节统一展示说明和属性表，可提交字段操作与实体删除', async () => {
  const instance = await panel();
  const token = 'j'.repeat(32);
  const fields = [{ id: 'global-field:progress:coins', title: '金币', fieldType: '整数', description: '余额' },
    { id: 'global-field:progress:level', title: '关卡', description: '当前关卡' }];
  const items = [{ id: 'structure', title: '工程结构' }, {
    id: 'fields', title: '全局数据实体与模块交接', globalEntities: [
      { id: 'global-entity:progress', title: '玩家进度', description: '用于恢复玩家进度。', children: fields },
      { id: 'global-entity:settings', title: '游戏设置', children: [{ id: 'global-field:settings:sound', title: '音效' }] },
    ],
    children: [{ id: 'recovery', title: '异常恢复' }],
  }];
  await open(instance, {
    title: '阶段 3 技术方案', reviewKind: 'technical-plan', reviewText: '技术方案',
    reviewRef: { path: 'docs/architecture.md', sha256: 'a'.repeat(64) },
    templateVersion: 'unity-game-1.0', templateSha256: 'b'.repeat(64),
    items, token, decision: 'PENDING', tabReview: { token, edits: [] },
  });
  const navigation = instance.getNode('section-navigation').children[0].children;
  assert.equal(navigation.length, 2);
  assert.equal(instance.getNode('global-field-review').hidden, true);
  assert.equal(instance.getNode('feedback-editor').hidden, false);
  // 章节正文和草稿一起切换，输入说明无需单独保存。
  assert.deepEqual(Array.from(instance.getNode('section-groups').children[0].children, ({ tagName }) => tagName), ['h3', 'div']);
  const planNote = instance.getNode('feedback');
  assert.equal(instance.getNode('feedback-label').textContent, '工程结构的修改说明');
  const beforeInput = instance.requests.length;
  planNote.value = '补齐启动入口';
  planNote.dispatch('input');
  navigation[1].dispatch('click');
  assert.equal(instance.requests.length, beforeInput);
  assert.equal(instance.getNode('feedback-label').textContent, '全局数据实体与模块交接的修改说明');
  assert.equal(planNote.value, '');
  planNote.value = '补充全局数据恢复策略';
  planNote.dispatch('input');
  assert.equal(instance.getNode('global-field-review').hidden, false);
  assert.deepEqual(Array.from(instance.getNode('section-groups').children[0].children, ({ tagName }) => tagName), ['h3', 'div']);
  assert.deepEqual(Array.from(instance.getNode('section-items').children[0].children, ({ tagName }) => tagName), ['h3', 'div']);
  const entityTabs = instance.getNode('global-entity-tabs').children;
  entityTabs[1].dispatch('click');
  assert.equal(instance.getNode('global-entity-title').textContent, '游戏设置');
  entityTabs[0].dispatch('click');
  assert.equal(instance.getNode('global-entity-title').textContent, '玩家进度');
  assert.equal(instance.getNode('entity-description').textContent, '用于恢复玩家进度。');
  instance.getNode('field-add').dispatch('click');
  const additionInput = instance.getNode('field-add-description');
  const saveAddition = instance.getNode('field-add-save');
  additionInput.value = '  ';
  additionInput.dispatch('input');
  assert.equal(saveAddition.disabled, true);
  additionInput.value = '记录首次通关时间';
  additionInput.dispatch('input');
  assert.equal(instance.getNode('approve').disabled, true);
  entityTabs[1].dispatch('click');
  assert.equal(instance.getNode('approve').disabled, true);
  entityTabs[0].dispatch('click');
  assert.equal(additionInput.value, '记录首次通关时间');
  assert.equal(saveAddition.disabled, false);
  saveAddition.dispatch('click');
  assert.equal(instance.current().params.arguments.id, 'global-entity:progress:add-field');
  assert.equal(instance.current().params.arguments.operation, 'add');
  assert.equal(instance.current().params.arguments.description, '记录首次通关时间');
  const addition = { id: 'global-entity:progress:add-field:request1', targetId: 'global-entity:progress:add-field',
    label: '玩家进度 / 属性', operation: 'add', description: '记录首次通关时间' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [addition] } } });
  assert.match(instance.getNode('detached-field-requests').children[0].textContent, /记录首次通关时间/u);
  assert.equal(instance.getNode('entity-delete').disabled, true);
  instance.getNode('detached-field-requests').children[0].children[0].dispatch('click');
  assert.equal(instance.current().params.arguments.id, addition.id);
  assert.equal(instance.current().params.arguments.operation, 'clear');
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [] } } });
  const fieldRows = () => instance.getNode('fields').children;
  const buttons = (index) => fieldRows()[index].children[3].children[0].children;
  assert.equal(fieldRows().length, 2);
  assert.equal(fieldRows()[0].tagName, 'tr');
  assert.equal(fieldRows()[0].children[0].scope, 'row');
  assert.equal(fieldRows()[0].children[1].textContent, '整数');
  buttons(0)[0].dispatch('click');
  const input = fieldRows()[0].children[2].children[0];
  assert.equal(input.value, '余额');
  input.value = '补上余额上限';
  input.dispatch('input');
  assert.equal(instance.getNode('entity-delete').disabled, true);
  buttons(0)[0].dispatch('click');
  assert.equal(instance.current().params.arguments.id, fields[0].id);
  assert.equal(instance.current().params.arguments.operation, 'edit');
  const edited = { id: fields[0].id, label: '玩家进度 / 金币', operation: 'edit', description: '补上余额上限' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [edited] } } });
  buttons(1)[1].dispatch('click');
  assert.equal(instance.current().params.arguments.id, fields[1].id);
  assert.equal(instance.current().params.arguments.operation, 'delete');
  const removed = { id: fields[1].id, label: '玩家进度 / 关卡', operation: 'delete' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [edited, removed] } } });
  assert.deepEqual(Array.from(buttons(1), ({ textContent }) => textContent), ['撤销']);
  assert.equal(instance.getNode('entity-delete').disabled, true);
  assert.match(fieldRows()[1].children[2].children.at(-1).textContent, /删除待回写/);
  entityTabs[1].dispatch('click');
  const deletedEntity = { id: 'global-entity:settings', label: '游戏设置', operation: 'delete' };
  const deleteButton = instance.getNode('entity-delete');
  assert.equal(deleteButton.disabled, false);
  deleteButton.dispatch('click');
  assert.equal(instance.current().params.arguments.operation, 'delete');
  assert.equal(instance.current().params.arguments.id, deletedEntity.id);
  const deletions = [edited, removed, deletedEntity];
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: deletions } } });
  assert.equal(instance.getNode('entity-change-note').textContent, '实体待删除');
  assert.equal(buttons(0).length, 0);
  instance.getNode('entity-revert').dispatch('click');
  assert.equal(instance.current().params.arguments.id, deletedEntity.id);
  assert.equal(instance.current().params.arguments.operation, 'clear');
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [edited, removed] } } });
  assert.equal(instance.getNode('entity-change-note').hidden, true);
  deleteButton.dispatch('click');
  const approvedDeletion = { ...deletedEntity, deletionPlan: { version: 'version-1', impacts: [],
    noImpactReason: '没有受影响功能', approval: { cancelImpactIds: [] } } };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [edited, removed, approvedDeletion] } } });
  navigation[0].dispatch('click');
  assert.equal(planNote.value, '补齐启动入口');
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.name, 'submit_stage3_review');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.match(instance.current().params.arguments.feedback, /global-field:progress:coins/);
  assert.match(instance.current().params.arguments.feedback, /global-field:progress:level/);
  assert.match(instance.current().params.arguments.feedback, /删除「游戏设置」\[global-entity:settings\]/u);
  assert.match(instance.current().params.arguments.feedback, /^修改「工程结构」\[structure\]/u);
  assert.match(instance.current().params.arguments.feedback, /补齐启动入口/u);
  assert.match(instance.current().params.arguments.feedback, /补充全局数据恢复策略/u);
});

test('技术方案展示模板版本，提交结果必须绑定同一方案和模板', async () => {
  const instance = await panel();
  const plan = {
    title: '技术方案审阅', reviewKind: 'technical-plan',
    reviewText: '模块接口\n<script>显示为文本</script>\n异常路径',
    reviewRef: { path: 'docs/architecture.md', sha256: 'a'.repeat(64) },
    templateVersion: 'phaser-1.0', templateSha256: 'b'.repeat(64),
    token: 'c'.repeat(32), decision: 'PENDING',
  };
  await open(instance, plan);
  assert.equal(instance.getNode('concept').textContent, plan.reviewText);
  assert.match(instance.getNode('prototype').textContent, /phaser-1\.0/);
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  const first = instance.current();
  assert.equal(first.params.name, 'submit_stage3_review');
  assert.equal(first.params.arguments.decision, 'APPROVED');
  const decisionRef = { path: 'reviews/architecture.json', sha256: 'd'.repeat(64) };
  // 模板变更后的结果不能被误认为当前用户确认。
  await instance.deliver({ id: first.id, result: { structuredContent: {
    ...plan, templateSha256: 'e'.repeat(64), decision: 'APPROVED', decisionRef,
  } } });
  assert.match(instance.getNode('notice').textContent, /无法读取/);
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: { structuredContent: {
    ...plan, reviewRef: { ...plan.reviewRef, sha256: 'f'.repeat(64) }, decision: 'APPROVED', decisionRef,
  } } });
  assert.match(instance.getNode('notice').textContent, /无法读取/);
  instance.getNode('approve').dispatch('click');
  const third = instance.current();
  await instance.deliver({ id: third.id, result: { structuredContent: { ...plan, decision: 'APPROVED', decisionRef } } });
  assert.match(instance.getNode('status').textContent, /技术方案已确认/);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /审阅《技术方案审阅》已确认/);
  assert.doesNotMatch(instance.current().params.content[0].text, /reviews\/architecture\.json/);
});

test('技术方案实体删除先请求分析，刷新后核对并确认影响计划', async () => {
  const instance = await panel();
  instance.enableCardClient();
  const token = 'u'.repeat(32);
  const entity = { id: 'global-entity:progress', title: '玩家进度', children: [] };
  const deletion = { id: entity.id, label: entity.title, operation: 'delete' };
  const plan = {
    title: '阶段 3 技术方案', reviewKind: 'technical-plan', reviewText: '全局实体草案',
    reviewRef: { path: 'docs/architecture.md', sha256: 'a'.repeat(64) },
    templateVersion: 'phaser-1.0', templateSha256: 'b'.repeat(64),
    globalEntities: [entity], token, decision: 'PENDING', reviewVersion: 'same-round',
    tabReview: { token, edits: [deletion] },
  };
  await open(instance, plan);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /prepare_stage3_entity_deletion/);
  await instance.deliver({ id: instance.current().id, result: {} });
  instance.getNode('refresh-deletions').dispatch('click');
  const read = instance.current();
  assert.equal(read.params.name, 'read_stage3_entity_deletions');
  assert.equal(read.params.arguments.token, token);
  const deletionPlan = { version: 'revision-1', impacts: [{ id: 'save', function: '存档',
    design: '存档设计', acceptance: '恢复进度', takeover: '账号模块接手' }] };
  await instance.deliver({ id: read.id, result: { structuredContent: { token,
    edits: [{ ...deletion, deletionPlan }] } } });
  instance.getNode('approve').dispatch('click');
  assert.match(instance.getNode('notice').textContent, /确认删除影响计划/);
  const section = instance.getNode('entity-deletion-plan');
  const checkbox = section.children[1].children[0].children[4].children[0];
  assert.equal(checkbox.checked, false);
  checkbox.checked = true;
  checkbox.dispatch('change');
  section.children[2].dispatch('click');
  const approval = instance.current();
  assert.equal(approval.params.name, 'approve_stage3_entity_deletion');
  assert.equal(approval.params.arguments.id, entity.id);
  assert.equal(approval.params.arguments.planVersion, 'revision-1');
  assert.deepEqual(Array.from(approval.params.arguments.cancelImpactIds), ['save']);
  await instance.deliver({ id: approval.id, result: { structuredContent: { token,
    edits: [{ ...deletion, deletionPlan: { ...deletionPlan, approval: { cancelImpactIds: ['save'] } } }] } } });
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.name, 'submit_stage3_review');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
});

test('旧技术方案卡可回读同一轮已保存的实体删除并自动交接', async () => {
  const instance = await panel();
  const token = 't'.repeat(32);
  const entity = { id: 'global-entity:progress', title: '玩家进度', description: '**记录**进度', children: [] };
  const deletion = { id: entity.id, label: entity.title, operation: 'delete',
    deletionPlan: { version: 'version-1', impacts: [], noImpactReason: '没有受影响功能', approval: { cancelImpactIds: [] } } };
  const plan = {
    title: '阶段 3 技术方案', reviewKind: 'technical-plan', reviewText: '# 技术方案\n全局实体草案',
    reviewRef: { path: 'docs/architecture.md', sha256: 'a'.repeat(64) },
    templateVersion: 'phaser-1.0', templateSha256: 'b'.repeat(64),
    globalEntities: [entity], token, decision: 'PENDING', reviewVersion: 'same-round',
    tabReview: { token, edits: [deletion] },
  };
  await open(instance, plan);
  const saved = {
    ...plan, decision: 'REJECTED', feedback: '删除「玩家进度」[global-entity:progress]',
    decisionRef: { path: 'reviews/architecture.json', sha256: 'c'.repeat(64) },
    globalEntities: [{ ...entity, descriptionHtml: '<p><strong>记录</strong>进度</p>' }],
    reviewBodyHtml: '<h1>技术方案</h1><p>全局实体草案</p>',
  };
  // 拒绝分流仍须匹配原审阅轮次和实际提交的修改意见。
  for (const mismatched of [{ ...saved, reviewVersion: 'different-round' }, { ...saved, feedback: '其他意见' }]) {
    instance.getNode('approve').dispatch('click');
    const submission = instance.current();
    assert.equal(submission.params.arguments.feedback, saved.feedback);
    await instance.deliver({ id: submission.id, result: { structuredContent: mismatched } });
    assert.match(instance.getNode('notice').textContent, /无法读取/u);
    assert.equal(instance.current().method, 'tools/call');
  }
  instance.getNode('approve').dispatch('click');
  await instance.deliver({ id: instance.current().id, result: { structuredContent: saved } });
  assert.equal(instance.getNode('submitted-feedback').textContent, saved.feedback);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /删除「玩家进度」/u);
});
