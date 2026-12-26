import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assignIdeaModules, ideaReviewText } from '../../skills/app-workflow-control/scripts/runtime/idea-modules.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { readExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { confirmIdeas } from './product-expansion-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';

/** 已确认创意来自阶段 2.5，分工注释只能出现在阶段 3。 */
const history = { id: 'history', title: '个人回顾', description: '对照上一局记录', groupTitle: '回顾', requires: [] };
const assignment = '<!-- idea:history modules:orders,result -->';

test('分工按创意确认顺序返回，保留依赖关系，不向原范围写入工作项', () => {
  const save = { ...history, id: '存档_1', title: '本地存档', description: '保存本局记录', requires: ['history'], parentId: 'history' };
  const scope = { ideas: [history, save] };
  const text = '\uFEFF<!-- idea:存档_1 modules:user.data -->\r\n' + assignment;
  const assigned = assignIdeaModules(scope, text);
  assert.deepEqual(assigned.ideas, [{ ...history, moduleIds: ['orders', 'result'] }, { ...save, moduleIds: ['user.data'] }]);
  assert.ok(scope.ideas.every(idea => !Object.hasOwn(idea, 'moduleIds')));
  assert.deepEqual(assignIdeaModules({ ideas: [] }, '沿用已确认的产品定义'), { ideas: [] });
  assert.throws(() => assignIdeaModules({ ideas: [] }, assignment), /未确认/);
});

test('只读取独立正文注释，拒绝缺失、重复或不能创建工作项的模块编号', () => {
  const sample = '~~~md\n' + assignment + '\n~~~\n\n    ' + assignment;
  const scope = { ideas: [history] };
  assert.throws(() => assignIdeaModules(scope, sample), /缺少.*history/);
  assert.throws(() => assignIdeaModules(scope, '说明 ' + assignment), /缺少/);
  assert.equal(ideaReviewText(sample + '\n\n' + assignment), sample + '\n\n');
  assert.throws(() => assignIdeaModules(scope, assignment + '\n' + assignment), /重复/);
  assert.throws(() => assignIdeaModules(scope, '<!-- idea:history -->'), /创意分工/);
  for (const modules of ['orders,orders', 'orders,', 'a,,b', '../orders', '订单', '-orders', 'a'.repeat(81)]) {
    assert.throws(() => assignIdeaModules(scope, '<!-- idea:history modules:' + modules + ' -->'), /模块 ID/);
  }
});

test('技术路线预览隐藏分工，最终签署保留分工原文与阶段 2.5 原始范围摘要', async t => {
  const { repo, scope, workPath, advance } = await routeFixture(t, 'flutter', { expand: false });
  await confirmIdeas(repo, workPath, [{ id: history.id, title: history.title, description: history.description }]);
  const { scopeHash } = readExpansion(repo, await readWork(repo, workPath));
  const architecturePath = await put(repo, 'docs/技术方案.md',
    '# 技术方案\n\n[技术路线](./候选.json)\n\n## 接口\n本地读取。\n\n' + assignment + '\n');
  await putJson(repo, 'docs/候选.json', { technicalRoutes: [routeGoal()] });
  const card = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  assert.match(card.reviewText, /技术路线决定/);
  assert.doesNotMatch(JSON.stringify([card.reviewText, card.reviewBodyHtml, card.items]), /idea:history/);
  const approved = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: card.token, decision: 'APPROVED',
    routeDraftVersion: card.routeDraftVersion, selectionDetails: card.selectionDetails });
  assert.equal((await readWork(repo, approved.decisionRef.path)).basis.productExpansionHash, scopeHash);
  assert.deepEqual(approved.reviewRef, await frozenReview(repo, architecturePath));
  assert.ok((await readFile(join(repo, architecturePath), 'utf8')).includes(assignment));
  await advance(approved);
});
