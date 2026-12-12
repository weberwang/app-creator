import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import test from 'node:test';
import { bindReleaseIntegration, assertReleaseIntegration } from '../../skills/app-workflow-control/scripts/runtime/release-integration.mjs';
import { validateProductionIntegrationScope } from '../../skills/app-workflow-control/scripts/runtime/production-coverage.mjs';
import { hasPreciseApproval } from '../../skills/app-workflow-control/scripts/runtime/approval.mjs';

/** 每个用例使用独立项目，工作项仅用于检查发布绑定合同。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'release-integration-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 仅写入本次独立夹具目录。 */
  const put = (path, value) => {
    const target = join(repo, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(value));
  };
  const work = { workItemType: 'RELEASE', releaseIntent: 'publish', projectId: 'project', stack: 'flutter' };
  const project = { workItemType: 'PROJECT', projectId: work.projectId, stack: work.stack };
  const integration = { workItemType: 'INTEGRATION', integrationPurpose: 'final', globalState: 'COMPLETE',
    projectId: work.projectId, stack: work.stack };
  return { repo, put, work, project, integration };
}

test('独立发布和准备任务不需要最终集成，完整项目必须找到唯一结果', (t) => {
  const { repo, put, work, project, integration } = fixture(t);
  assert.doesNotThrow(() => bindReleaseIntegration(repo, work));
  assert.doesNotThrow(() => assertReleaseIntegration(repo, work));
  put('.workflow-control/work-items/project.json', project);
  assert.doesNotThrow(() => bindReleaseIntegration(repo, { ...work, releaseIntent: 'prepare' }));
  assert.throws(() => bindReleaseIntegration(repo, work), /唯一已完成/);
  assert.throws(() => assertReleaseIntegration(repo, work), /缺少已冻结/);
  put('.workflow-control/work-items/one.json', integration);
  put('.workflow-control/work-items/two.json', integration);
  assert.throws(() => bindReleaseIntegration(repo, work), /唯一已完成/);
  bindReleaseIntegration(repo, work, '.workflow-control/work-items/one.json');
  assert.equal(work.finalIntegrationRef.path, '.workflow-control/work-items/one.json');
  const action = { actionId: 'publish-build', effects: ['publish'], target: 'test-only' };
  Object.assign(work, { workItemId: 'candidate', stageId: 'release', action });
  action.approval = { ...action, workItemId: 'candidate', stageId: 'release', stack: work.stack, userMessageRef: 'test:approved' };
  assert.equal(hasPreciseApproval(work), false);
  action.approval.finalIntegrationSha256 = work.finalIntegrationRef.sha256;
  assert.equal(hasPreciseApproval(work), true);
  action.approval.finalIntegrationSha256 = '0'.repeat(64);
  assert.equal(hasPreciseApproval(work), false);
});

test('发布前复核冻结版本、项目身份、完成状态和全部来源诊断', (t) => {
  const { repo, put, work, project, integration } = fixture(t);
  put('.workflow-control/work-items/project.json', project);
  const path = '.workflow-control/work-items/integration.json';
  put(path, integration);
  bindReleaseIntegration(repo, work);
  assert.throws(() => assertReleaseIntegration(repo, work, () => ({ status: 'BLOCKED', blocking: ['来源已变化'] })), /来源已变化/);
  assert.doesNotThrow(() => assertReleaseIntegration(repo, work, () => ({ status: 'PASS' })));
  put(path, { ...integration, globalState: 'RETURN' });
  assert.throws(() => assertReleaseIntegration(repo, work, () => ({ status: 'PASS' })), /已完成/);
  put(path, { ...integration, projectId: 'other' });
  assert.throws(() => assertReleaseIntegration(repo, work, () => ({ status: 'PASS' })), /同项目/);
  put(path, { ...integration, changed: true });
  assert.throws(() => assertReleaseIntegration(repo, work, () => ({ status: 'PASS' })), /版本已变化/);
});

test('登记项目的最终集成不得省略生产总范围，独立任务保持原行为', (t) => {
  const { repo, put, project, integration } = fixture(t);
  assert.equal(validateProductionIntegrationScope(repo, integration, {}), null);
  put('.workflow-control/work-items/project.json', project);
  assert.throws(() => validateProductionIntegrationScope(repo, integration, {}), /必须绑定生产总范围/);
  assert.equal(validateProductionIntegrationScope(repo, { ...integration, integrationPurpose: 'feature' }, {}), null);
  put('.workflow-control/work-items/service.json', { ...project, stack: 'nodejs' });
  assert.equal(validateProductionIntegrationScope(repo, { ...integration, stack: 'nodejs' }, {}), null);
});
