import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { qualitySummary, summarizeReviewQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-quality-overview.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { saveOutputQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-output-quality.mjs';
import { createFixture, put } from './controller-fixture.mjs';

/** 同一项目的两批对象数量不同，包含一个真实零分。 */
const first = { historyId: 'first', decision: 'PENDING',
  quality: { score: 8, minimum: 6, scored: 3, total: 3, target: 9, met: 2, previousScore: 7, items: [{}] } };
/** 有效的零分与未评分分开处理。 */
const second = { historyId: 'second', decision: 'APPROVED',
  quality: { score: 0, minimum: 0, scored: 1, total: 1 } };

test('阶段只计有评分的本轮对象，同稿去重，跨卡按对象数计算，零分仍参与最低分', () => {
  const rows = [first, { ...first, id: '入口' }, second, { decision: 'APPROVED' }];
  assert.deepEqual(summarizeReviewQuality(rows), { score: 6, minimum: 0, scored: 4, total: 4 });
  assert.deepEqual(qualitySummary(first.quality), { score: 8, minimum: 6, scored: 3, total: 3, target: 9, met: 2, previousScore: 7 });
  assert.equal(first.quality.items.length, 1);
});

test('退回本身不抹去评分，缺分只显示覆盖度，旧稿和失效依据不进入均分', () => {
  const partial = { historyId: 'partial', decision: 'REJECTED', quality: { score: null, minimum: null, total: 2, scored: 1 } };
  assert.deepEqual(summarizeReviewQuality([first, partial]), { score: null, minimum: null, total: 5, scored: 4 });
  for (const fields of [{ current: false }, { status: 'STALE' }, { status: 'RESET' }, { status: 'SUPERSEDED' },
    { sourceChanged: true }, { recheck: {} }, { quality: null }, { quality: { score: 0 } }]) {
    assert.equal(summarizeReviewQuality([{ ...first, ...fields }]), undefined);
  }
});

test('模块概览和详情保留同路径更新后的评分，源文件缺失时均隐藏评分', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const source = await put(repo, 'home.txt', '初稿');
  const owner = { workItemPath: workPath, stageId: 'scene-production' };
  const saved = await saveOutputQuality(repo, workPath, [source], { items: [{
    id: 'home', label: '首页', rubric: 'ui', criteria: Array.from({ length: 5 }, () => ({ score: 1, reason: '交互说明待补充' })),
  }] });
  const overview = readAppWorkshopStage(repo, { ...owner, moduleOverview: true });
  assert.equal(overview.quality, undefined);
  assert.deepEqual(overview.outputQuality, qualitySummary(saved));
  assert.deepEqual(overview.moduleOverview[0].outputQuality, qualitySummary(saved));
  const detail = await readAppWorkshopStage(repo, { ...owner, visualStage: 'V1' });
  assert.equal(detail.outputQualities[0].workItemPath, workPath);
  assert.deepEqual(detail.outputQualities[0].quality, saved);
  await put(repo, source, '改稿');
  assert.deepEqual(readAppWorkshopStage(repo, { ...owner, moduleOverview: true }).moduleOverview[0].outputQuality, qualitySummary(saved));
  assert.deepEqual((await readAppWorkshopStage(repo, { ...owner, visualStage: 'V1' })).outputQualities[0].quality, saved);
  await rm(join(repo, source));
  assert.equal(readAppWorkshopStage(repo, { ...owner, moduleOverview: true }).moduleOverview[0].outputQuality, undefined);
  assert.equal((await readAppWorkshopStage(repo, { ...owner, visualStage: 'V1' })).outputQualities, undefined);
});

/** 仅执行阶段阅览脚本，不连接宿主。记录消息用于验证定位字段和只读边界。 */
async function stageView() {
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-stage-overview.html', import.meta.url), 'utf8');
  const messages = [], ratings = [];
  /** 用内存队列代替宿主，防止测试真实投递。 */
  const client = { localHost: false, forward: async (_, message) => messages.push(message) };
  const context = createContext({ window: { workshopCardClient: client },
    WorkshopQuality: { render: (_, quality, options) => ratings.push({ quality, options }) } });
  for (const [, script] of source.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  return { context, messages, ratings, client };
}

test('阶段详情无当前分数时，合并待办不会从早期入口补回原稿分数', async () => {
  const { context } = await stageView();
  const row = { id: 'review', workItemPath: 'work/a.json', historyId: first.historyId, title: '方案', decision: first.decision };
  const merged = context.joinWorkshopReviews([row], [{ ...row, quality: first.quality }], new Set());
  assert.equal(merged.length, 1);
  assert.equal(merged[0].quality, undefined);
});

test('阶段产出只在对话宿主提供改进操作，按所选对象发送，独立于审批', async () => {
  const { context, messages, ratings, client } = await stageView();
  const data = { stageId: 'scene-production', visualStage: 'V2',
    outputQualities: [{ title: '首页', workItemPath: 'work/a.json', quality: { ...first.quality, sourceVersion: 'v', qualityKey: 'q' } }] };
  const item = { id: 'a', label: '图标', score: 8, criteria: [{ label: '比例', score: 1, weight: 1 }, { label: '尺寸', score: 2 }] };
  /** 同一产出在对话和独立编辑器分别渲染，后者仅供查看。 */
  let fresh = data;
  const draw = () => context.renderWorkshopOutputQuality({ append() {} }, data, 'D:/项目', undefined, () => ({}),
    'editor', async name => {
      assert.equal(name, 'read_app_workshop_stage');
      return fresh;
    });
  draw();
  assert.equal(messages.length, 0);
  await ratings[0].options.onOptimize({ target: 9, items: [item] });
  assert.equal(messages.length, 1);
  assert.equal(messages[0]._workshopFeedbackOnly, true);
  const [text, payload] = messages[0].content[0].text.split('\n');
  assert.match(text, /\$app-score-to-target.*核对.*版本.*不授权审批/);
  assert.deepEqual(JSON.parse(payload), { projectPath: 'D:/项目', workItemPath: 'work/a.json', stageId: 'scene-production',
    visualStage: 'V2', sourceVersion: 'v', qualityKey: 'q', target: 9,
    items: [{ id: 'a', label: '图标', score: 8, deductions: [{ label: '比例', score: 1, weight: 1 }] }] });
  fresh = { ...data, outputQualities: [] };
  await assert.rejects(ratings[0].options.onOptimize({ target: 10, items: [item] }), /已变化/);
  assert.equal(messages.length, 1);
  client.localHost = true;
  draw();
  assert.equal(ratings[1].options.readOnly, true);
  assert.equal(ratings[1].options.onOptimize, undefined);
});
