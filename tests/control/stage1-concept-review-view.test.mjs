import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 在隔离宿主中运行实际卡片脚本，记录用户触发的消息。 */
async function panel() {
  const nodes = new Map();
  const requests = [];
  let listener;

  /** 为页面使用的事件及状态提供最小 DOM。 */
  function element() {
    const handlers = new Map();
    return {
      hidden: false, value: '', disabled: false, checked: false, textContent: '', children: [],
      get firstChild() { return this.children[0]; },
      classList: { toggle() {}, add() {} },
      setAttribute(name, value) { this[name] = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      dispatch(name) { handlers.get(name)?.(); },
    };
  }

  /** 按标识返回同一元素，模拟真实页面。 */
  function getNode(id) {
    if (!nodes.has(id)) {
      const node = element();
      node.hidden = id === 'review' || id === 'handoff';
      nodes.set(id, node);
    }
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: getNode, createElement: element },
    window: { parent, setTimeout() {}, clearTimeout() {}, addEventListener(_event, handler) { listener = handler; } },
  });
  const { contents: [{ text: html }] } = await readAppWorkshopResource('ui://app-workshop/stage1-concept-review.html');
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 模拟宿主响应并等待异步处理完成。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }

  await deliver({ id: requests.at(-1).id, result: {} });
  return { getNode, requests, deliver, current: () => requests.at(-1) };
}

/** 提供带真实身份结构的构想审阅状态。 */
function sample(overrides = {}) {
  return {
    title: '玩法与题材构想', conceptText: '探索森林\n<script>保留原文</script>',
    conceptRef: { path: 'concept.md', sha256: 'a'.repeat(64) },
    token: 'b'.repeat(32), decision: 'PENDING', ...overrides,
  };
}

/** 通过宿主通知打开指定审阅状态。 */
async function open(instance, state = sample(), source) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } }, source);
}

test('构想原文按文本展示，确认需用户操作并可主动交接', async () => {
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
  assert.equal(instance.getNode('handoff').hidden, false);
  assert.equal(instance.requests.length, count + 1);
  instance.getNode('handoff').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /review\/result.json/);
});

test('修改意见必填，失败或错绑令牌后保留输入并可重试', async () => {
  const instance = await panel();
  await open(instance);
  instance.getNode('reject').dispatch('click');
  assert.match(instance.getNode('notice').textContent, /填写修改说明/);
  instance.getNode('feedback').value = '请增加探索目标';
  instance.getNode('reject').dispatch('click');
  const first = instance.current();
  assert.equal(first.params.arguments.feedback, '请增加探索目标');
  await instance.deliver({ id: first.id, error: { message: '请重试' } });
  assert.equal(instance.getNode('feedback').value, '请增加探索目标');
  instance.getNode('reject').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: { structuredContent: sample({ token: 'x'.repeat(32), decision: 'REJECTED', feedback: '请增加探索目标', decisionRef: { path: 'review/result.json' } }) } });
  assert.match(instance.getNode('notice').textContent, /无法读取/);
  assert.equal(instance.getNode('reject').disabled, false);
  instance.getNode('reject').dispatch('click');
  const third = instance.current();
  await instance.deliver({ id: third.id, result: { structuredContent: sample({ decision: 'REJECTED', feedback: '请增加探索目标', decisionRef: { path: 'review/result.json' } }) } });
  assert.match(instance.getNode('status').textContent, /等待调整/);
});

test('重新打开已完成的决定无需令牌，可查看并主动交接', async () => {
  const instance = await panel();
  await open(instance, sample({ token: undefined, decision: 'REJECTED', feedback: '请调整主题', decisionRef: { path: 'review/old.json' } }));
  assert.equal(instance.getNode('review').hidden, false);
  assert.equal(instance.getNode('feedback').value, '请调整主题');
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('handoff').hidden, false);
  instance.getNode('handoff').dispatch('click');
  assert.match(instance.current().params.content[0].text, /review\/old.json/);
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

test('盈利模式必须明确选择，确认结果保留选项并由用户主动交接', async () => {
  const instance = await panel();
  await open(instance, stage2Sample());
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('options').hidden, false);
  assert.equal(instance.getNode('concept').textContent, '推荐广告，优先在自然间隙展示。');
  const tab = instance.getNode('option-list').children[1];
  tab.dispatch('click');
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
  assert.equal(tab['aria-selected'], 'true');
  assert.equal(instance.getNode('approve').disabled, true);
  instance.getNode('handoff').dispatch('click');
  assert.match(instance.current().params.content[0].text, /阶段 2/);
  assert.match(instance.current().params.content[0].text, /reviews\/mode.json/);
});

test('核心循环展示原型并核对提交结果绑定，拒绝须填写意见', async () => {
  const instance = await panel();
  const coreLoop = stage2Sample({
    title: '核心循环试玩', reviewKind: 'core-loop', reviewText: '采矿、撤离、结算。',
    prototypeRef: { path: 'prototype/game.js', sha256: '1'.repeat(64) }, options: undefined,
  });
  await open(instance, coreLoop);
  assert.equal(instance.getNode('options').hidden, true);
  assert.match(instance.getNode('prototype').textContent, /实际试玩.*prototype\/game.js/);
  assert.equal(instance.getNode('approve').textContent, '确认核心循环');
  instance.getNode('reject').dispatch('click');
  assert.match(instance.getNode('notice').textContent, /填写修改说明/);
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

test('技术方案展示原文及模板版本，提交结果必须绑定同一方案和模板', async () => {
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
  assert.equal(instance.getNode('approve').textContent, '确认技术方案');
  instance.getNode('reject').dispatch('click');
  assert.match(instance.getNode('notice').textContent, /填写修改说明/);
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
  assert.equal(instance.getNode('handoff').hidden, false);
  instance.getNode('handoff').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /阶段 3 技术方案/);
  assert.match(instance.current().params.content[0].text, /reviews\/architecture.json/);
});
