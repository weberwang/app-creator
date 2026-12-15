import { advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { confirmDisplayPlanFixture, createQualityChecks, frozenReview, prepareFormalVisualFixture, put, putJson, putVisualReview,
  readWork, reviewRecord, runEngineeringStage } from './controller-fixture.mjs';
import { moduleDesignItems } from './module-rules-fixture.mjs';
import { writeSingleDomainFixture } from './single-domain-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 为测试项目绑定本轮 V1 条目、已选设计目标与对应的 V2 合成确认。 */
export async function confirmModuleDesignFixture(repo, work, targets) {
  await confirmDisplayPlanFixture(repo, work);
  const plan = await readWork(repo, work.visual.modulePlanRef.path);
  const entries = moduleDesignItems(plan).map((item, index) => ({ ...item, ...targets[index % targets.length] }));
  // 多张合成稿都必须有归属，目标多于测试条目时由同一条目承载附加目标。
  if (targets.length > entries.length) entries[0].additionalTargets = targets.slice(entries.length);
  const prefix = `fixtures/${work.workItemId}`;
  const designPath = `${prefix}/module-design.json`;
  await putJson(repo, designPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual.modulePlanRef,
    baselineRef: work.globalVisualBaselineRef, displayPlanReviewRef: work.visual.displayPlanReviewRef, entries,
  });
  work.visual.moduleDesignRef = await frozenReview(repo, designPath);
  const reviewPath = `${prefix}/module-review.json`;
  await putJson(repo, reviewPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', decision: 'approved',
    userMessageRef: 'test-message://module-design', subjectRef: work.visual.moduleDesignRef,
  });
  work.visual.moduleDesignReviewRef = await frozenReview(repo, reviewPath);
}
