import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonPanel } from '../../skills/app-workflow-control/scripts/runtime/target-comparison.mjs';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 同一组件在两个状态有不同偏差，另设一个无测量记录的组件。 */
function comparison() {
  const check = { id: 'score', stateId: 'play', stage: 'V3', metric: '左边距', expected: 0, actual: 2, delta: 2, status: 'warn' };
  return {
    stateId: 'play', viewport: { width: 400, height: 800 },
    views: ['master', 'assembled', 'runtime'].map(id => ({ id, label: id, image: { path: 'private.png' } })),
    components: [
      { id: 'score', name: '得分', groupId: 'hud', bounds: { x: 40, y: 80, width: 80, height: 80 } },
      { id: 'help', name: '帮助', groupId: 'hud', bounds: { x: 240, y: 80, width: 80, height: 80 } },
    ],
    fidelity: {
      checks: [
        { ...check, stateId: 'pause', stage: 'V2.2', expected: 4, actual: 4, delta: 0, status: 'pass' },
        { ...check, stage: 'V2.4', metric: '层次', expected: null, actual: null, delta: null,
          status: 'pending', reason: '核对 <img src=x> 遮挡' },
        check,
      ],
      repairs: [{ revision: 2, cause: 'assets', reason: '替换 <b>底板</b>' }],
    },
  };
}

/** 用真实对照投影生成待审快照，测试只模拟卡片事件。 */
function review(data, reviewVersion) {
  return sample({ stage: 'V4', kind: 'runtime-acceptance', mode: 'all', reviewVersion,
    comparison: comparisonPanel(data), items: [{ id: 'play', title: '操作' }] });
}

/** 通过文本查找控件，避免依赖某一层包装节点。 */
function nodes(root) {
  return [root, ...root.children.flatMap(nodes)];
}

/** 最小 DOM 不会把子节点文本自动聚合到父级。 */
function content(root) {
  return nodes(root).map(node => node.textContent).join('\n');
}

test('V4 对照只投影核对和返修的展示字段，不带出原始证据', () => {
  const data = comparison();
  const expected = structuredClone(data.fidelity);
  data.fidelity.checks[0].source = { path: 'private.json' };
  data.fidelity.repairs[0].evidenceRef = { sha256: 'a'.repeat(64) };
  data.fidelity.history = 'private';
  const projected = comparisonPanel(data);
  assert.deepEqual(projected.fidelity, expected);
  assert.doesNotMatch(JSON.stringify(projected), /private|sha256/);
});

test('V4 偏差按状态定位三图，保留有效零值和人工核对提示，返修记录始终按文本展示', async () => {
  const ui = await panel(undefined, 'inline');
  await open(ui, review(comparison(), 'A'));
  const get = ui.getNode;
  const root = get('comparison-fidelity');
  const requests = ui.requests.length;
  assert.equal(root.hidden, false);
  assert.match(content(root), /告警 1 · 待人工核对 1 · 指标通过 1/);
  assert.match(content(root), /V3 · play \/ score · 左边距 · 目标 0 · 实测 2 · 偏差 2/);
  assert.match(content(root), /V2\.2 · pause \/ score .*偏差 0/);
  assert.match(content(root), /V2\.4 · play \/ score · 层次 · 核对 <img src=x> 遮挡/);
  assert.doesNotMatch(content(root), /null|undefined/);
  assert.match(content(root), /返修记录 · 1[\s\S]*修订 2 · 素材 · 替换 <b>底板<\/b>/);
  assert.ok(nodes(root).every(node => node.innerHTML === undefined));
  const buttons = nodes(root).filter(node => node.textContent === '定位 得分');
  assert.equal(buttons.length, 2);
  buttons[0].dispatch('click');
  assert.equal(get('comparison-component').value, 'score');
  assert.equal(get('comparison-scale').textContent, '400%');
  const sheets = get('comparison-panes').children.map(figure => figure.children[1].children[0]);
  assert.ok(sheets.every(sheet => sheet.children[1].style.left === '10%' && !sheet.children[1].hidden));
  assert.doesNotMatch(content(root), /pause|指标通过/);
  assert.match(content(root), /告警 1 · 待人工核对 1/);
  get('comparison-component').value = 'help';
  get('comparison-component').dispatch('change');
  assert.match(content(root), /当前组件暂无核对记录[\s\S]*返修记录/);
  assert.doesNotMatch(content(root), /左边距/);
  get('comparison-reset').dispatch('click');
  assert.match(content(root), /pause/);
  assert.equal(get('feedback').value, '');
  assert.equal(ui.requests.length, requests);
});

test('V4 换稿清理旧告警、返修和定位动作，空记录不显示空面板', async () => {
  const ui = await panel(undefined, 'inline');
  const data = comparison();
  data.fidelity.checks[2].status = 'block';
  await open(ui, review(data, 'A'));
  const root = ui.getNode('comparison-fidelity');
  assert.match(content(root), /阻断 1/);
  const previous = nodes(root).find(node => node.textContent === '定位 得分');
  data.fidelity = { checks: [], repairs: [] };
  ui.dispatchWindow('workshop-editor-updated', { detail: review(data, 'B') });
  previous.dispatch('click');
  assert.equal(ui.getNode('comparison-component').value, '');
  assert.equal(root.hidden, true);
  assert.equal(root.children.length, 0);
  data.fidelity.repairs.push({ revision: 3, cause: 'measurement', reason: '重新测量' });
  ui.dispatchWindow('workshop-editor-updated', { detail: review(data, 'C') });
  assert.equal(root.hidden, false);
  assert.match(content(root), /修订 3 · 测量 · 重新测量/);
  assert.doesNotMatch(content(root), /阻断|底板|还原核对/);
});

test('V4 按需切换差异态，三栏同尺度定位并阻止旧稿迟到事件污染当前状态', async () => {
  const ui = await panel(undefined, 'inline');
  const data = comparison();
  const views = ['source', 'material', 'assembled'].map(label => ({ id: 'state-1-' + label, itemId: 'state-1-' + label,
    label, image: { path: 'private.png' } }));
  data.localPreviews = [{ stateId: 'pause', viewport: { width: 200, height: 100 }, views,
    components: [{ ...data.components[0], bounds: { x: 100, y: 20, width: 40, height: 20 } }] }];
  const card = review(data, 'old');
  assert.doesNotMatch(JSON.stringify(card.comparison), /private|sha256/);
  await open(ui, card);
  const get = ui.getNode;
  const state = get('comparison-state');
  assert.equal(state.hidden, false);
  assert.equal(state.children.length, 2);
  const primary = ui.requests.filter(row => row.params?.name === 'read_stage5_review_image');
  assert.equal(primary.length, 3);
  const old = get('comparison-panes').children[0].children[1].children[0].children[0];
  get('comparison-component').value = 'score';
  get('comparison-component').dispatch('change');
  state.value = '1';
  state.dispatch('change');
  // 三个读取名额仍由主稿占用，放回在途响应后才会按需请求差异态。
  for (const request of primary) await ui.deliver({ id: request.id,
    result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.deepEqual(ui.requests.slice(-3).map(row => row.params.arguments.itemId), views.map(row => row.itemId));
  assert.match(get('comparison-title').textContent, /局部对照 · pause · 200 × 100/);
  assert.match(content(get('comparison-fidelity')), /pause/);
  assert.doesNotMatch(content(get('comparison-fidelity')), /play/);
  const sheets = get('comparison-panes').children.map(figure => figure.children[1].children[0]);
  assert.ok(sheets.every(sheet => sheet.style.width === '400%' && sheet.children[1].style.left === '50%'));
  old.dispatch('error');
  assert.equal(get('comparison-retry').hidden, true);
  for (const sheet of sheets) sheet.children[0].dispatch('load');
  assert.equal(get('approve').disabled, true);
  get('comparison-repairs').children.find(row => row.textContent === '组合预览 · V2.4').dispatch('click');
  assert.match(get('feedback').value, /组合预览 · V2.4 · pause · 得分 · score/);
  ui.dispatchWindow('workshop-editor-updated', { detail: review(comparison(), 'new') });
  assert.equal(state.hidden, true);
  assert.equal(state.children.length, 1);
  assert.equal(state.value, '0');
  assert.match(get('comparison-title').textContent, /画面对照 · play/);
});
