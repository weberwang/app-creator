import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';

test('已选创意随 PRD 冻结，技术路线按正文模块职责完成签署，无需隐藏分工标记', async t => {
  const { repo, scope, workPath, advance } = await routeFixture(t, 'flutter', { ideas: [
    { id: 'history', title: '个人回顾', description: '对照上一局记录' },
  ] });
  const architecturePath = await put(repo, 'docs/技术方案.md',
    '# 技术方案\n\n[技术路线](./候选.json)\n\n## 模块规划\n结果页对照上一局记录。\n');
  await putJson(repo, 'docs/候选.json', { technicalRoutes: [routeGoal()] });
  const card = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  assert.match(card.reviewText, /技术路线决定/);
  assert.match(card.reviewText, /结果页对照上一局记录/);
  const approved = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: card.token, decision: 'APPROVED',
    routeDraftVersion: card.routeDraftVersion, selectionDetails: card.selectionDetails });
  const { basis } = await readWork(repo, approved.decisionRef.path);
  assert.deepEqual(Object.keys(basis).sort(), ['prdDecisionRef', 'technicalRoutesRef', 'technologyStack']);
  assert.deepEqual(basis.prdDecisionRef, (await readWork(repo, workPath)).transitionHistory.at(-1).projectReviewRef);
  assert.deepEqual(approved.reviewRef, await frozenReview(repo, architecturePath));
  assert.doesNotMatch(await readFile(join(repo, architecturePath), 'utf8'), /<!--\s*idea:/);
  await advance(approved);
});
