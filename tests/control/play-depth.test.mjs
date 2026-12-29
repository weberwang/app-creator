import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { createFixture, putJson } from './controller-fixture.mjs';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { genreLiveOpsTips } from '../../skills/app-workflow-control/scripts/runtime/play-depth.mjs';
import { exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';

/** 每次只替换待测维度的状态，其余维度保持同一组输入。 */
function dimensions(statuses = {}) {
  const findings = {
    core: '接单后能独立完成送货并结算',
    strategy: '急单抄近路，长单绕路保留体力',
    content: '两种订单各有一次自主选路机会',
    growth: '解锁货架后可以同时携带两份货物',
    goals: '玩家能根据交期排出送货先后顺序',
    replay: '交换订单顺序后会重新规划出发路线',
    monetization: '免费路径能完成两类订单',
    retention: '结算后能主动再接一次订单',
  };
  return Object.fromEntries(Object.entries(findings).map(([key, finding]) => [key, { status: statuses[key] ?? 'enough', finding }]));
}

/** 走真实 V0 输入和回放，覆盖公共字段校验及专属判定，无需复制私有校验函数。 */
async function setup(t) {
  const { repo, workPath: workItem } = await createFixture({ type: 'SCENE', stack: 'phaser' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const args = { repo, workItem, loadWork, scope: 'project' };
  /** 只有预期扩量的输入附增量，控制器应独立推导结论。 */
  return async function evaluate(extra, expected = 'keep') {
    const before = await exploreRequirements(args);
    const playDepth = {
      type: 'simulation', genres: ['simulation'], dimensions: dimensions(), boundary: 'prototype', source: 'playtest',
      baseline: '一张地图含近路和远路', gap: '核对两种路线能否各有优势', evidence: '玩家会按订单交期换路',
      arc: ['识别交期', '根据体力选择路线'], verification: '交换订单交期，观察选择是否反转',
      choice: 'different', coverage: 'enough', ...extra,
    };
    const round = { action: 'analyze', basisVersion: before.metadata.requirementExploration.project.basisVersion,
      analysis: '急单和长单对体力需求不同', recommendation: '先验证不同交期的选路行为',
      flow: ['接单', '选路', '交货'], monetization: { recommendation: '保留免费送货', reason: '先验证路线选择' },
      liveOps: { target: 'launch', plan: 'none', recommendation: '首版不新增每日活动',
        reason: '先验证两种送货路线', metric: '观察是否主动再接一次订单' },
      assistantMessageRef: '已展示送货路线的分析和建议', playDepth };
    if (expected === 'deepen' || expected === 'expand') {
      const later = expected === 'expand';
      if (later) playDepth.increment = { count: 1, unit: '单', purpose: '验证混合订单', proposalId: 'order' };
      round.action = 'propose';
      round.proposals = [{ id: 'order', title: '混合订单', decisionType: 'core', priority: 'recommended',
        design: '把不同交期的订单合并配送', benefit: '考验路线规划', cost: '调整交期', impact: '影响出发顺序',
        question: '是否混合订单？', challenge: { timing: later ? 'later' : 'current', trigger: '同时接到两单',
          choice: '先送急单或先节省体力', outcome: '余力决定下一趟路线', verification: '交换交期后观察先送哪单' } }];
    }
    const spec = await putJson(repo, 'play-depth.json', round);
    const result = await exploreRequirements({ ...args, spec });
    const depth = result.metadata.requirementExploration.project.playDepth;
    assert.equal(depth.decision, expected);
    assert.match(depth.decisionReason, /\p{Script=Han}/u);
    return depth;
  };
}

test('十二种玩法均有各自的检查问题和小例子，混合玩法保留顺序和自定义名称', async t => {
  const evaluate = await setup(t);
  const genres = ['puzzle', 'simulation', 'roguelike', 'idle', 'tower-defense', 'open-world',
    'card', 'racing', 'rpg', 'rhythm', 'party', 'arcade'];
  const checks = [];
  for (const genre of genres) {
    const { genreChecks } = await evaluate({ genres: [genre] });
    assert.equal(genreChecks.length, 1);
    assert.ok(genreLiveOpsTips({ genres: [genre] })[0].includes(genreChecks[0].label));
    checks.push(genreChecks[0]);
  }
  for (const key of ['label', 'focus', 'example']) {
    assert.equal(new Set(checks.map(row => row[key])).size, genres.length);
    for (const row of checks) assert.match(row[key], /\p{Script=Han}/u);
  }
  const mixed = await evaluate({ type: 'mixed', genres: ['card', 'other', 'idle'], customGenre: '潜行' });
  assert.deepEqual(mixed.genreChecks.map(row => row.label), ['卡牌', '潜行', '放置']);
  assert.match(mixed.genreChecks[1].example, /场景/);
});

test('运营建议按主副类型独立生成，包含自定义类型，纯支撑模块不推荐活动', () => {
  const tips = genreLiveOpsTips({ genres: ['puzzle', 'other', 'idle'], customGenre: '潜行' });
  assert.equal(tips.length, 3);
  assert.match(tips[0], /解谜.*章节.*不设每日签到/);
  assert.match(tips[1], /潜行.*最佳记录.*允许直接离开/);
  assert.match(tips[2], /放置.*离线收益.*漏签不清空/);
  assert.deepEqual(genreLiveOpsTips({ type: 'support' }), []);
});

test('类型拒绝缺失、重复、未知、过量以及不匹配的自定义名称', async t => {
  const evaluate = await setup(t);
  for (const genres of [undefined, 'rpg', [], ['rpg', 'rpg'], ['constructor'], ['action'], ['rpg', 'idle', 'arcade', 'card']]) {
    await assert.rejects(evaluate({ genres }), /genres/);
  }
  for (const customGenre of [undefined, '待定', '其他', '<游戏类型>', '平台\n跳跃', '长'.repeat(25)]) {
    await assert.rejects(evaluate({ genres: ['other'], customGenre }), /customGenre/);
  }
  await assert.rejects(evaluate({ customGenre: '潜行' }), /customGenre/);
});

test('八维须完整独立，拒绝多余字段、无效状态、模板和重复依据', async t => {
  const evaluate = await setup(t);
  const rows = dimensions();
  await assert.rejects(evaluate({ dimensions: undefined }), /dimensions/);
  for (const key of Object.keys(rows)) {
    await assert.rejects(evaluate({ dimensions: { ...rows, [key]: undefined } }), new RegExp(key));
  }
  await assert.rejects(evaluate({ dimensions: { ...rows, score: 100 } }), WorkflowError);
  await assert.rejects(evaluate({ dimensions: { ...rows, core: { ...rows.core, score: 100 } } }), WorkflowError);
  for (const statuses of [{ core: 'na' }, { content: 'na' }, { replay: 'ok' }, { retention: 'skip' }]) {
    await assert.rejects(evaluate({ dimensions: dimensions(statuses) }), /status/);
  }
  for (const finding of [undefined, '同上', '不适用', 'unknown', '<填写具体依据>', '{{finding}}', '操作\n已完成', '长'.repeat(121)]) {
    await assert.rejects(evaluate({ dimensions: { ...rows, replay: { status: 'unknown', finding } } }), /finding/);
  }
  const replay = { status: 'enough', finding: rows.core.finding + '。' };
  await assert.rejects(evaluate({ dimensions: { ...rows, replay } }), /重复/);
});

test('明确的玩法缺口优先于未知或内容耗尽，缺少关键依据优先试玩', async t => {
  const evaluate = await setup(t);
  await evaluate({ choice: 'same', coverage: 'unknown' }, 'deepen');
  for (const key of ['core', 'strategy', 'growth', 'goals', 'replay']) {
    const result = await evaluate({ choice: 'unknown', dimensions: dimensions({ [key]: 'gap', content: 'unknown' }) }, 'deepen');
    assert.match(result.decisionReason, /缺口/);
  }
  for (const key of ['core', 'strategy', 'content']) {
    await evaluate({ dimensions: dimensions({ [key]: 'unknown' }) }, 'test');
  }
  await evaluate({ choice: 'unknown' }, 'test');
  await evaluate({ coverage: 'unknown' }, 'test');
  await evaluate({ coverage: 'exhausted' }, 'test');
  await evaluate({ dimensions: dimensions({ content: 'gap' }) }, 'test');
  await evaluate({ dimensions: dimensions({ strategy: 'na', growth: 'unknown' }) }, 'keep');
});

test('仅试玩确认玩法且内容耗尽才扩量，限定规模改为加深', async t => {
  const evaluate = await setup(t);
  const exhausted = { coverage: 'exhausted', dimensions: dimensions({ content: 'gap' }) };
  await evaluate({ ...exhausted, source: 'design' }, 'test');
  await evaluate({ ...exhausted, boundary: 'fixed' }, 'deepen');
  await evaluate({ ...exhausted, boundary: 'planned' }, 'expand');
  for (const key of ['growth', 'goals', 'replay']) {
    await evaluate({ coverage: 'exhausted', dimensions: dimensions({ content: 'gap', [key]: 'unknown' }) }, 'test');
  }
});

test('商业化与留存状态不改变玩法判断，存在留存缺口时首版也可不办活动', async t => {
  const evaluate = await setup(t);
  for (const key of ['monetization', 'retention']) {
    for (const status of ['enough', 'gap', 'unknown', 'na']) {
      await evaluate({ dimensions: dimensions({ [key]: status }) }, 'keep');
      await evaluate({ coverage: 'exhausted', dimensions: dimensions({ content: 'gap', growth: 'na', [key]: status }) }, 'expand');
    }
    await evaluate({ choice: 'unknown', dimensions: dimensions({ [key]: 'gap' }) }, 'test');
    await evaluate({ choice: 'same', dimensions: dimensions({ [key]: 'unknown' }) }, 'deepen');
  }
});
