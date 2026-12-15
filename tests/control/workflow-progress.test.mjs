import assert from 'node:assert/strict';
import test from 'node:test';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';

test('工作流进度覆盖视觉阶段、阻断、返工和完成状态', () => {
  const work = { stageId: 'scene-production', globalState: 'REVIEW', stack: 'unity', workItemType: 'SCENE', visual: { stage: 'V1' } };
  assert.equal(response({ status: 'PASS', work }).metadata.progress, '进度 5/V1·审查中');
  for (const stage of ['V2', 'V3', 'V4', 'V4']) {
    assert.equal(response({ status: 'PASS', work: { ...work, visual: { stage } } }).metadata.progress, `进度 5/${stage}·审查中`);
  }
  assert.equal(response({ status: 'BLOCKED', work }).metadata.progress, '进度 5/V1·阻断');
  assert.equal(response({ status: 'PASS', work: { ...work, globalState: 'BLOCKED' } }).metadata.progress, '进度 5/V1·阻断');
  assert.equal(response({ status: 'PASS', work: { ...work, globalState: 'RETURN' } }).metadata.progress, '进度 5/V1·返工中');
  assert.equal(response({ status: 'PASS', work: { ...work, globalState: 'COMPLETE' } }).metadata.progress, '进度 5/V1·已完成');
});

test('持续模式不覆盖阻断、返工、已结束、轻量任务或其他阶段', () => {
  const module = { stageId: 'scene-production', globalState: 'INTAKE', stack: 'nodejs', workItemType: 'MODULE', moduleStage: 'V1' };
  const start = response({ work: module, status: 'PASS' });
  assert.match(start.next.join(''), /持续模式.*人工确认后才能进入 V2/);
  for (const [status, change] of [
    ['BLOCKED', {}], ['PASS', { globalState: 'BLOCKED' }], ['PASS', { globalState: 'RETURN' }],
    ['PASS', { globalState: 'COMPLETE' }], ['PASS', { workflowMode: 'light' }],
    ['PASS', { stageId: 'cross-module-integration' }], ['PASS', { moduleStage: undefined }],
  ]) {
    const result = response({ work: { ...module, ...change }, status });
    assert.equal(result.metadata.workflowView.requestedExecutionMode, undefined);
    assert.doesNotMatch(result.next.join(''), /\/persistent/);
  }
});

test('仅交付设计提案时持续模式不扩大到 V3 工程实现', () => {
  const work = { stageId: 'scene-production', globalState: 'PROPOSAL', stack: 'flutter', workItemType: 'PAGE',
    visual: { stage: 'V2', designIntent: 'proposal' } };
  const result = response({ work, status: 'PASS' });
  assert.match(result.next.join(''), /持续模式.*交付 V2 后停止/);
  assert.doesNotMatch(result.next.join(''), /接续 V3/);
});

test('进度按工作项实际阶段输出并保留非游戏阶段名称', () => {
  const work = { stageId: 'commercial-initiation', globalState: 'INTAKE', stack: 'unity', workItemType: 'PROJECT' };
  assert.equal(response({ status: 'PASS', work }).metadata.progress, '进度 1·进行中');
  assert.equal(response({ status: 'PASS', work }).metadata.workflowView.phaseLabel, '玩法与题材立项');
  assert.equal(response({ status: 'PASS', work: { ...work, stack: 'flutter' } }).metadata.workflowView.phaseLabel, '商业立项');
  assert.equal(response({ status: 'PASS', work: { ...work, stageId: 'release', globalState: 'RELEASE_APPROVAL_REQUIRED' } }).metadata.progress, '进度 发布·待确认');
  assert.equal(response({ status: 'PASS', work: { ...work, workItemType: 'RELEASE', stageId: 'release',
    releaseIntent: 'prepare', globalState: 'IMPLEMENTING' } }).metadata.progress, '进度 8·进行中');
  assert.equal(response({ status: 'PASS', work: { ...work, stageId: 'cross-module-integration', globalState: 'INTEGRATING' } }).metadata.progress, '进度 6·集成中');
  assert.equal(response({ status: 'PASS', work: { ...work, stageId: 'global-integration-validation', globalState: 'COMPLETE' } }).metadata.progress, '进度 7·已完成');
  assert.equal(response({ status: 'PASS', work: { ...work, stageId: 'unknown' } }).metadata.progress, '进度 未登记');
  assert.equal(response({ status: 'PASS' }).metadata.progress, undefined);
});
