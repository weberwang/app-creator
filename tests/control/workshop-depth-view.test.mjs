import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { V0_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/v0-review.mjs';
import { open, panel } from './project-review-view-harness.mjs';

/** 用不同的本批、后续条件验证选择与改写互不影响。 */
const challenge = { timing: 'current', trigger: '背包将满', choice: '返程或冒险', outcome: '风险改变收益', verification: '两条路均可回营' };
const proposal = { id: 'mine', priority: 'recommended', decisionType: 'core', decision: 'pending', question: '背包要满时能否选择继续下探？',
  title: '矿洞岔路', design: '满载前选择回营或下探', benefit: '增加取舍', cost: '补充提示', impact: '回营结算', challenge };
const later = { ...proposal, id: 'storm', title: '天气变化', design: '暴雨影响返程', question: '后续考虑加入暴雨吗？',
  challenge: { ...challenge, timing: 'later', trigger: '暴雨预警', choice: '绕行或等待' } };
/** 用八项不同的事实核对状态、依据与维度是否一一对应。 */
const dimensions = {
  core: { status: 'enough', finding: '一次下矿可独立结算' },
  strategy: { status: 'gap', finding: '矿石总能换到相同金币' },
  content: { status: 'unknown', finding: '未核实洞穴分布' },
  growth: { status: 'na', finding: '本轮没有局外升级' },
  goals: { status: 'enough', finding: '交付矿石后结束' },
  replay: { status: 'gap', finding: '每轮走同一路线' },
  monetization: { status: 'na', finding: '全程免费' },
  retention: { status: 'unknown', finding: '尚无次日回访记录' },
};
/** 类型标签可由用户命名，例子不属于待采纳的设计。 */
const genreChecks = [{ label: '关卡', focus: '岔路是否会改变路线', example: '矿车只在东侧停靠' }];
/** 首次试玩只有一个场景，先判断是否值得扩量。 */
const playDepth = { type: 'levels', boundary: 'prototype', baseline: '<b>仅能采矿</b>', gap: '风险与收益没有差别',
  genreChecks, dimensions, decisionReason: '新增矿洞仍会重复同一选择',
  decision: 'deepen', source: 'design', choice: 'same', coverage: 'unknown', evidence: '两条路线均按固定价格结算',
  arc: ['采矿', '判断负重', '返程结算'], verification: '两次试玩可选择不同路线' };
const view = { state: 'discussing', revision: 2, basisVersion: 'source', analysis: '已核对矿洞',
  recommendation: '先验证返程', flow: playDepth.arc, monetization: { recommendation: '免费', reason: '不打断采矿' },
  proposals: [proposal, later], playDepthRequired: true, playDepth };

/** 用随机活动和后续方向验证运营建议独立于玩法选择。 */
const liveOps = { target: 'launch', plan: 'recommend', recommendation: '先试免费转盘', reason: '玩家结算后缺少回访目标',
  metric: '次日回矿人数', genreTips: ['短关卡不在中途发奖'], flow: ['完成返程', '领取转盘券', '次日回矿'] };
const wheel = { id: 'wheel', title: '<b>回营转盘</b>', priority: 'recommended', decisionType: 'liveOps', decision: 'pending',
  question: '要加入回营转盘吗？', design: '完成任务后抽一次', benefit: '增加回访动机', cost: '需核对发奖账本', impact: '消耗奖池库存',
  activity: { type: 'wheel', timing: 'current', unlock: '完成新手关', rule: '每人每天一次', reset: '零点重置',
    reward: '邮件发放矿灯', economy: '每日最多发出一盏', verification: '断网后不重复发放', recovery: '按流水补发',
    risk: '避免累积刷奖', commercial: 'free', draw: { odds: '矿灯概率 10%', protection: '第十次必得' } } };
const reserve = { ...wheel, id: 'reserve', title: '周末活动', priority: 'optional', question: '以后增加周末活动吗？',
  design: '周末开放支线', activity: { ...wheel.activity, type: 'custom', timing: 'later', draw: undefined } };

/** 读取真实审阅卡的节点。首屏只遍历展开内容和关闭折叠区的摘要。 */
function nodes(node, visible = false) {
  if (visible && node.hidden) return [];
  const children = visible && node.tagName === 'details' && !node.open ? node.children.slice(0, 1) : node.children;
  return [node, ...children.flatMap(child => nodes(child, visible))];
}

/** 按文本断言展示范围，不依赖具体布局和样式。 */
function text(node, visible = false) {
  return nodes(node, visible).map(item => item.textContent).filter(Boolean).join(' ');
}

/** 沿用正式子卡的初始化与工具回执协议，不调用外部宿主。 */
async function review(project, module, gameContent, gameContentIssue) {
  const ui = await panel(V0_REVIEW_UI.resourceUri, { inline: true });
  await open(ui, { kind: 'requirement-exploration', stage: 'V0', decision: 'PENDING',
    projectPath: 'D:/项目', workItemPath: 'work/a.json', reviewVersion: 'round', token: 'original',
    reconnectKey: 'binding', editorSession: 'session', requirementExploration: { project, module, gameContent, gameContentIssue } });
  const scopes = nodes(ui.getNode('v0-form')).filter(node => node.tagName === 'section');
  assert.equal(scopes.length, 2);
  return { ui, project: scopes[0], module: scopes[1] };
}

test('正式项目 V0 沿用已确认需求，只展示模块差异及依据，按原序确认', async () => {
  const item = { id: 'map', priority: 'recommended', decision: 'pending', decisionType: 'suggestion', title: '地图',
    design: '提供地图预览', benefit: '减少误操作', cost: '需要图例', impact: '改动选择页', delta: { kind: 'new', reason: '无法预览路线' } };
  const moduleView = { state: 'discussing', flow: ['选择路线', '确认出发'], analysis: '已核对运力', recommendation: '先展示空车路线',
    proposals: [item, { ...item, id: 'turn', title: '绕行提示', delta: { kind: 'deepen', reason: '空车时需提示' } },
      { ...item, id: 'stop', title: '中途停车', delta: { kind: 'conflict', reason: '<b>原设计须直达</b>' } }] };
  const { ui, project, module } = await review({ ...view, state: 'inherited' }, moduleView);
  assert.match(text(project, true), /沿用已确认的项目需求.*只审阅模块差异/);
  assert.doesNotMatch(text(project), /矿洞岔路|补充我的想法|申请|需补齐分析|undefined/);
  assert.equal(nodes(project).some(node => ['input', 'textarea', 'button'].includes(node.tagName)), false);
  assert.match(text(module, true), /选择路线 确认出发/);
  assert.doesNotMatch(text(module), /盈利推荐|需补齐分析|玩法递进|运营与留存|undefined/);
  assert.match(text(module, true), /新增 · 推荐 · 地图.*无法预览路线.*深化 · 推荐 · 绕行提示.*空车时需提示.*冲突 · 推荐 · 中途停车.*<b>原设计须直达<\/b>/);
  const boxes = nodes(module).filter(node => node.type === 'checkbox');
  assert.equal(boxes.length, 3);
  for (const box of boxes.slice(1)) {
    box.checked = true;
    box.dispatch('change');
  }
  nodes(module).find(node => node.textContent === '确认模块建议').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments), { token: 'original', scope: 'module', choices: [
    { id: 'map', decision: 'deferred' }, { id: 'turn', decision: 'accepted' }, { id: 'stop', decision: 'accepted' },
  ] });
  await ui.deliver({ id: ui.current().id, result: { structuredContent: { decision: 'APPROVED' } } });
  assert.match(text(module, true), /地图 · 已暂缓.*绕行提示 · 已采纳.*中途停车 · 已确认冲突，待评估/);
});

test('V0 核心玩法不预选，选择方向才能确认，换选收起旧草稿且普通建议仍可并选', async () => {
  const option = { ...proposal, gameplayGroup: '矿洞路线', question: '本批用哪种风险规则？' };
  const alternate = { ...option, id: 'fuel', title: '燃料约束', design: '出发前选油量', priority: 'optional' };
  const { ui, module } = await review({ state: 'inherited' }, { ...view, proposals: [option, later, alternate] });
  const radios = nodes(module).filter(node => node.type === 'radio');
  const confirm = nodes(module).find(node => node.textContent === '确认模块建议');
  const edits = nodes(module).filter(node => node.tagName === 'textarea' && node.value);
  assert.equal(radios.length, 2);
  assert.equal(radios[0].name, radios[1].name);
  assert.ok(radios.every(node => !node.checked));
  assert.equal(confirm.disabled, true);
  assert.match(text(module, true), /矿洞路线.*单选.*矿洞岔路（推荐）/);
  radios[0].checked = true;
  radios[0].dispatch('change');
  assert.equal(confirm.disabled, false);
  edits[0].value = '旧草稿不提交';
  // 模拟浏览器切换单选组，旧选项不会收到 change。
  radios[0].checked = false;
  radios[1].checked = true;
  radios[1].dispatch('change');
  assert.ok(edits[0].hidden);
  const ordinary = nodes(module).find(node => node.type === 'checkbox');
  ordinary.checked = true;
  ordinary.dispatch('change');
  confirm.dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments.choices), [
    { id: 'mine', decision: 'deferred' }, { id: 'storm', decision: 'accepted' }, { id: 'fuel', decision: 'accepted' },
  ]);
});

test('绑定模块按需展示专项和首批内容，未绑定时仍核对全局分析', async () => {
  const bound = await review({ state: 'inherited' }, { ...view, liveOps },
    [{ category: '关卡', scale: '预计3', unlock: '初始开放', firstIds: ['mine-1'] }]);
  assert.match(text(bound.project), /沿用已确认的项目需求.*首批计划 · mine-1/);
  assert.match(text(bound.module), /玩法递进建议.*盈利推荐 · 免费.*运营与留存/);
  assert.doesNotMatch(text(bound.module), /首批计划/);
  const independent = await review({ ...view, monetization: undefined }, view);
  assert.match(text(independent.project), /需补齐分析.*盈利推荐/);
  assert.match(text(independent.module, true), /确认模块建议/);
});

test('已绑定项目依据失效时保留原讨论，禁止提交过期选择或发起全局分析', async () => {
  const { project, module } = await review({ state: 'inherited', error: '产品定义已变化' }, view);
  assert.match(text(project), /产品定义已变化/);
  assert.match(text(module), /矿洞岔路.*先复核项目需求和技术方案/);
  assert.equal([...nodes(project), ...nodes(module)].some(node => ['input', 'textarea', 'button'].includes(node.tagName)), false);
});

test('V0 首屏只画玩法递进，项目约定、判断依据与挑战条件在详情，支撑模块不增加玩法图', async () => {
  const { project, module } = await review(view, { ...view, proposals: [], state: 'settled',
    playDepth: { type: 'support', reason: '只负责存档' } }, [
    { category: '关卡', scale: '预计3', unlock: '初始开放', firstIds: ['mine-1'] },
    { category: '工具', scale: '待定', unlock: '通关后', firstIds: [] },
  ]);
  const front = text(project, true);
  assert.match(front, /玩法递进建议 · 关卡 · 原型范围.*现状 · <b>仅能采矿<\/b>.*先加深玩法，不扩量 · 新增矿洞仍会重复同一选择.*采矿 判断负重 返程结算/);
  assert.match(front, /本批 · 核心取舍 · 矿洞岔路.*后续方向（不自动安排生产） · 核心取舍 · 天气变化/);
  assert.doesNotMatch(front, /预计3|mine-1|固定价格结算|两次试玩|背包将满|暴雨预警|建议新增/);
  assert.equal(nodes(project).filter(node => node.tagName === 'ol').length, 1);
  assert.match(text(project), /本版约定和首批.*预计3.*初始开放.*首批计划 · mine-1.*工具.*首批未安排/);
  assert.match(text(project), /设计推演 · 两条路线均按固定价格结算.*试玩目标 · 两次试玩/);
  assert.match(text(project), /触发 · 背包将满.*玩家取舍 · 返程或冒险.*结果 · 风险改变收益.*试玩验收 · 两条路均可回营/);
  assert.doesNotMatch(text(module), /本版约定和首批|玩法递进|mine-1|类型专项|八维判断|运营与留存/);
  assert.match(text(module, true), /支撑模块 · 查看原因.*采矿 判断负重 返程结算/);
  assert.doesNotMatch(text(module, true), /只负责存档/);
  assert.match(text(module), /只负责存档/);
});

test('V0 首屏标明主副类型与判断原因，展开后可核对类型例子和八维依据，自定义名称作为文本展示', async () => {
  const secondary = { label: '<b>矿洞经营</b>', focus: '是否需要留货', example: '留货换矿灯' };
  const mixed = { ...playDepth, type: 'mixed', genreChecks: [...genreChecks, secondary] };
  const { project, module } = await review({ ...view, playDepth: mixed }, { ...view, playDepth: mixed,
    state: 'settled', proposals: [{ ...proposal, decision: 'deferred' }] });
  const front = text(project, true);
  assert.match(front, /主玩法 关卡 · 副玩法 <b>矿洞经营<\/b> · 原型范围.*先加深玩法，不扩量 · 新增矿洞仍会重复同一选择/);
  assert.doesNotMatch(front, /风险与收益没有差别|矿车只在东侧停靠|是否需要留货|留货换矿灯|八维判断/);
  assert.doesNotMatch(text(module, true), /新增矿洞仍会重复同一选择|留货换矿灯|八维判断/);
  assert.match(text(module, true), /查看原建议 · 主玩法 关卡 · 副玩法 <b>矿洞经营<\/b>/);
  const details = nodes(project).find(node => node.tagName === 'details' && node.firstChild.textContent.includes('类型专项'));
  details.open = true;
  const expanded = text(project, true);
  assert.match(expanded, /风险与收益没有差别.*关卡 · 岔路是否会改变路线.*矿车只在东侧停靠.*<b>矿洞经营<\/b> · 是否需要留货.*留货换矿灯/);
  assert.equal(nodes(project).some(node => node.tagName === 'b'), false);
  const labels = ['核心玩法 · 已足够', '策略 · 有缺口', '内容 · 待核实', '成长 · 不适用',
    '长期目标 · 已足够', '重玩价值 · 有缺口', '商业化 · 不适用', '运营与留存 · 待核实'];
  for (const [index, { finding }] of Object.values(dimensions).entries()) {
    assert.ok(!front.includes(finding));
    assert.ok(expanded.includes(labels[index] + ' · ' + finding));
  }
});

test('运营分析区分本批无需活动和沿用已有活动，后续储备保留独立确认入口', async () => {
  const { project, module } = await review({ ...view, proposals: [reserve], liveOps: {
    target: 'prototype', plan: 'none', recommendation: '先验证返程', reason: '核心循环尚待验证', metric: '返程成功率',
  } }, { ...view, state: 'settled', proposals: [], liveOps: {
    target: 'live', plan: 'existing', recommendation: '保留老玩家挑战', reason: '已有回访任务', metric: '每周回访次数',
  } });
  assert.match(text(project, true), /运营与留存 · 原型期 · 本批无需新增活动 · 核心循环尚待验证.*后续储备（不自动安排生产） · 运营活动 · 周末活动/);
  assert.match(text(module, true), /运营与留存 · 运营期 · 沿用现有活动 · 保留老玩家挑战/);
  assert.doesNotMatch(text(module, true), /每周回访次数/);
  assert.match(text(module), /已有回访任务.*每周回访次数/);
  assert.equal(nodes(project).filter(node => node.type === 'checkbox').length, 1);
  assert.equal(nodes(module).filter(node => node.type === 'checkbox').length, 0);
  assert.doesNotMatch(text(project), /抽取概率|保护机制|undefined/);
});

test('运营活动按原序勾选，详细规则和回访流程默认折叠，改写后不再展示原条件', async () => {
  const optional = { ...reserve, id: 'extra', title: '每日委托', activity: { ...reserve.activity, timing: 'current' } };
  const { ui, project } = await review({ ...view, liveOps, proposals: [reserve, proposal, wheel, optional] }, view);
  const front = text(project, true);
  assert.match(front, /运营与留存 · 首版发布 · 活动建议 · 先试免费转盘/);
  assert.match(front, /后续储备.*矿洞岔路.*本批推荐 · 运营活动 · <b>回营转盘<\/b>.*要加入回营转盘吗？.*本批可选 · 运营活动 · 每日委托/);
  assert.doesNotMatch(front, /短关卡不在中途发奖|领取转盘券|完成新手关|矿灯概率|第十次必得|wheel/);
  const elements = nodes(project);
  const operations = elements.find(node => node.tagName === 'details' && node.firstChild.textContent.includes('运营与留存'));
  operations.open = true;
  assert.match(text(operations, true), /理由 · 玩家结算后缺少回访目标.*验证指标 · 次日回矿人数.*类型建议 · 短关卡不在中途发奖.*完成返程 领取转盘券 次日回矿/);
  const row = elements.filter(node => node.className === 'workshop-output workshop-choice')[2];
  const details = nodes(row).find(node => node.tagName === 'details');
  details.open = true;
  assert.match(text(row, true), /商业化 · 免费.*开放条件 · 完成新手关.*活动规则 · 每人每天一次.*零点重置.*邮件发放矿灯.*每日最多发出一盏/);
  assert.match(text(row, true), /异常恢复 · 按流水补发.*断网后不重复发放.*避免累积刷奖.*抽取概率 · 矿灯概率 10%.*保护机制 · 第十次必得.*成本 · 需核对发奖账本/);
  assert.doesNotMatch(text(row), /玩家取舍|试玩验收/);
  const box = nodes(row).find(node => node.type === 'checkbox');
  const edit = nodes(row).find(node => node.tagName === 'textarea');
  box.checked = true;
  box.dispatch('change');
  edit.value = '改为固定发放纪念章';
  edit.dispatch('input');
  assert.doesNotMatch(text(row, true), /要加入回营转盘吗|完成新手关|矿灯概率|第十次必得/);
  elements.find(node => node.textContent === '确认项目建议').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments.choices), [
    { id: 'reserve', decision: 'deferred' }, { id: 'mine', decision: 'deferred' },
    { id: 'wheel', decision: 'accepted', adjustment: edit.value }, { id: 'extra', decision: 'deferred' },
  ]);
  await ui.deliver({ id: ui.current().id, result: { structuredContent: { decision: 'PENDING' } } });
  assert.match(text(project, true), /运营与留存 · 首版发布 · 查看原建议.*周末活动 · 已暂缓.*回营转盘<\/b> · 已采纳/);
  assert.doesNotMatch(text(project, true), /先试免费转盘|本批推荐|矿灯概率/);
  assert.match(text(row), /采纳范围 · 改为固定发放纪念章/);
  assert.doesNotMatch(text(row), /完成新手关|第十次必得|矿灯概率/);
});

test('本版约定读取异常只在项目详情展开，待分析时仍能看到待核对提示', async () => {
  const { project, module } = await review({ state: 'suggest', playDepthRequired: true }, view, undefined, '首批计划缺少关卡编号');
  assert.match(text(project, true), /本版内容约定待核对/);
  assert.doesNotMatch(text(project, true), /首批计划缺少关卡编号/);
  assert.match(text(project), /首批计划缺少关卡编号/);
  assert.doesNotMatch(text(module), /本版内容约定待核对|首批计划缺少关卡编号/);
});

test('V0 主动区分保留、先试玩和建议扩量，扩量说明只展示待确认的增量与验证目的', async () => {
  const first = await review({ ...view, playDepth: { ...playDepth, choice: 'different', coverage: 'enough', decision: 'keep', decisionReason: '已能验证返程' } },
    { ...view, playDepth: { ...playDepth, choice: 'unknown', decision: 'test', decisionReason: '尚缺试玩记录' } });
  assert.match(text(first.project, true), /先保留现有内容 · 已能验证返程/);
  assert.match(text(first.module, true), /先试玩验证 · 尚缺试玩记录/);
  assert.doesNotMatch(text(first.module) + text(first.project), /新增|增量验证/);
  const expand = { ...playDepth, decision: 'expand', boundary: 'planned', decisionReason: '缺少地形变化',
    source: 'playtest', choice: 'different', coverage: 'exhausted', evidence: '玩家试完两条路线',
    increment: { count: 2, unit: '关', purpose: '对照坡度对返程决策的影响', proposalId: later.id } };
  const { project, module } = await review({ ...view, playDepth: expand, proposals: [{ ...proposal, decision: 'deferred' }, later] },
    { ...view, playDepth: expand, state: 'settled', proposals: [{ ...later, decision: 'accepted', adjustment: '仅修改返程反馈' }] });
  assert.match(text(project, true), /本版规划.*建议小步扩量 · 缺少地形变化.*仅建议新增 2 关，待确认 · 天气变化/);
  assert.doesNotMatch(text(project, true), /对照坡度/);
  assert.match(text(project), /试玩依据 · 玩家试完两条路线.*增量验证 · 对照坡度/);
  assert.doesNotMatch(text(module, true), /新增 2 关|建议小步扩量/);
  assert.match(text(module), /采纳范围 · 仅修改返程反馈/);
  assert.doesNotMatch(text(module), /待确认|新增 2 关|对照坡度|暴雨预警/);
});

test('V0 用户改写后隐藏旧条件，保存仅提交既有选择协议，原建议在同卡立即收起', async () => {
  const { ui, project } = await review(view, view);
  const elements = nodes(project);
  const box = elements.find(node => node.type === 'checkbox');
  const edit = elements.find(node => node.tagName === 'textarea');
  const details = elements.find(node => node.tagName === 'details' && text(node).includes('背包将满'));
  details.open = true;
  box.checked = true;
  box.dispatch('change');
  edit.value = '只允许空载下探';
  edit.dispatch('input');
  assert.doesNotMatch(text(project, true), /背包将满|返程或冒险/);
  box.checked = false;
  box.dispatch('change');
  assert.match(text(project, true), /背包将满/);
  box.checked = true;
  box.dispatch('change');
  elements.find(node => node.textContent === '确认项目建议').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params), { name: 'submit_v0_review',
    arguments: { token: 'original', scope: 'project', choices: [
      { id: 'mine', decision: 'accepted', adjustment: edit.value }, { id: 'storm', decision: 'deferred' },
    ] } });
  await ui.deliver({ id: ui.current().id, result: { structuredContent: { decision: 'PENDING' } } });
  assert.match(text(project, true), /玩法递进 · 查看原建议/);
  assert.doesNotMatch(text(project, true), /判断负重|背包将满|返程或冒险/);
});

test('V0 已答复的玩法建议保留时机和最终范围，不将原计划当作已生效', async () => {
  const { project, module } = await review({ ...view, state: 'settled', proposals: [
    { ...proposal, decision: 'deferred' }, { ...later, decision: 'accepted', adjustment: '仅追加晴雨提示' },
  ] }, { ...view, flow: ['进入矿洞', '领取工具'], playDepth: { ...playDepth, boundary: 'fixed' } });
  assert.match(text(project, true), /玩法递进 · 查看原建议.*矿洞岔路 · 已暂缓.*后续方向.*天气变化 · 已采纳/);
  assert.doesNotMatch(text(project, true), /判断负重|背包将满/);
  assert.match(text(project), /采纳范围 · 仅追加晴雨提示/);
  assert.doesNotMatch(text(project), /暴雨预警|绕行或等待|暴雨影响返程/);
  assert.match(text(module, true), /关卡 · 限定范围.*判断负重/);
  assert.doesNotMatch(text(module, true), /领取工具/);
  assert.match(text(module), /推荐方案和理由.*进入矿洞 领取工具/);
});

test('阶段详情仅在游戏重开讨论时附加玩法分析要求，不投递原建议和讨论数据', async () => {
  const html = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-requirement-exploration.html', import.meta.url), 'utf8');
  const messages = [];
  const context = createContext({ canSendWorkshopFeedback: () => true,
    window: { workshopCardClient: { forward: async (_, message) => { messages.push(message.content[0].text); } } } });
  runInContext(html.match(/<script>([\s\S]*?)<\/script>/u)[1], context);
  const args = { projectPath: 'D:/项目', workItemPath: 'work/a.json', stageId: 'scene-production', visualStage: 'V0' };
  for (const playDepthRequired of [true, false]) {
    const project = { ...view, playDepthRequired };
    await context.requestWorkshopExploration(args, 'project', project, '继续讨论项目需求', null,
      async () => ({ ...args, requirementExploration: { project } }), {});
  }
  assert.match(messages[0], /先按最新规范拓展游戏玩法深度.*内容少不等于不足.*playDepth.*小步扩量.*challenge.*后续方向不自动安排生产/);
  assert.match(messages[0], /八维.*liveOps.*无需新增.*定制活动.*activity/);
  assert.doesNotMatch(messages[0], /矿洞岔路|判断负重|背包将满/);
  assert.doesNotMatch(messages[1], /玩法深度|playDepth|challenge|liveOps/);
  await context.requestWorkshopExploration(args, 'module', view, '继续讨论模块需求', null,
    async () => ({ ...args, requirementExploration: { project: { state: 'inherited' }, module: view } }), {});
  assert.match(messages[2], /scope module.*GDD 或 PRD.*阶段 3 模块分工.*只分析当前模块差异.*不重复分析全局需求.*delta\.kind.*新增、深化或冲突.*delta\.reason.*正式需求或模块规则/);
  assert.doesNotMatch(messages[2], /八维|十维|单列盈利模式|playDepth|liveOps|推荐开发顺序|矿洞岔路/);
});
