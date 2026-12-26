import assert from 'node:assert/strict';
import test from 'node:test';
import { mount } from './workshop-refresh-view-harness.mjs';

/** 用可控的宿主响应验证读取期间的交互边界，不依赖耗时或画面采样。 */
function loadingPanel(initial = {}) {
  const requests = [];
  /** 同一工坊内的不同阶段和自动开卡请求可能乱序返回。 */
  function read(args) {
    return new Promise((resolve, reject) => requests.push({ args, resolve, reject }));
  }
  const stages = ['commercial-initiation', 'requirements-scope'].map(id => ({ id, label: id }));
  const ui = mount({ stages, ...initial }, {}, { read_app_workshop_stage: read, open_workshop_inline_review: read });
  /** 模拟宿主触发导航，允许验证实际用户已不能操作时发生的版本替换。 */
  const select = index => ui.get('workshop-stages').children[index].children[0].emit('click');
  /** 只有工坊主体失去交互能力且遮罩可见，才视为正在读取。 */
  function expectReading(label) {
    assert.equal(ui.get('workshop-reading').hidden, !label);
    assert.equal(Boolean(ui.get('app-workshop').inert), Boolean(label));
    if (label) assert.equal(ui.get('workshop-reading-label').textContent, label);
  }
  return { ...ui, requests, select, expectReading };
}

test('工坊空闲不遮挡，阶段加载时锁定整页，超时释放后允许重试', async () => {
  const { requests, select, expectReading, settle, get } = loadingPanel();
  expectReading();
  select(0);
  expectReading('正在读取审阅结果…');
  requests[0].reject(new Error('操作超时，请刷新后重试。'));
  await settle();
  expectReading();
  assert.match(get('workshop-preview-status').textContent, /超时/);
  select(0);
  expectReading('正在读取审阅结果…');
  requests[1].resolve({ stageId: 'commercial-initiation', reviews: [], outputs: [] });
  await settle();
  expectReading();
});

test('迟到的阶段响应不能提前解除新阶段的遮罩', async () => {
  const { requests, select, expectReading, settle } = loadingPanel();
  select(0);
  select(1);
  requests[0].resolve({ stageId: 'commercial-initiation', reviews: [] });
  await settle();
  expectReading('正在读取审阅结果…');
  requests[1].resolve({ stageId: 'requirements-scope', reviews: [] });
  await settle();
  expectReading();
});

test('阶段详情之后继续自动开卡，开卡失败也释放遮罩并保留错误提示', async () => {
  const entry = { id: 'pending', title: '立项草稿', kind: 'concept', stageId: 'commercial-initiation', decision: 'PENDING', openable: true };
  const { requests, expectReading, settle, get } = loadingPanel({ focusReviewId: entry.id, reviewEntries: [entry] });
  expectReading('正在读取审阅结果…');
  requests[0].resolve({ stageId: entry.stageId, reviews: [], outputs: [] });
  await settle();
  expectReading('正在打开审阅卡…');
  requests[1].reject(new Error('审阅卡暂时无法打开'));
  await settle();
  expectReading();
  assert.match(get('workshop-preview-status').textContent, /暂时无法打开/);
});
