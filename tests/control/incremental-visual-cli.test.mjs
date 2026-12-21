import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { createFixture, readWork, putJson, frozenReview, put } from './controller-fixture.mjs';
import { moduleDecision } from './module-phase-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';

test('CLI 拒绝跳级、旧阶段和无决定推进，V2 生产后可直接冻结 V3 实施范围', async t => {
  const { repo, workPath } = await createFixture({ type: 'MODULE', stack: 'nodejs' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  const path = await putJson(repo, 'plan.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    productionAnalysis: productionAnalysisFixture('submit'),
    entries: [{ id: 'submit', kind: 'function', command: 'node --version', requirementId: 'submit' }] });
  work.modulePlanRef = await frozenReview(repo, path);
  await putJson(repo, workPath, work);
  /** 调用公开命令，失败时保留控制器的诊断。 */
  const run = (...args) => execFileSync(process.execPath,
    ['skills/app-workflow-control/scripts/workflow-control.mjs', 'visual-stage', '--repo', repo, '--work-item', workPath, '--to', ...args],
    { encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
  for (const to of ['V2', 'V3', 'V4', 'V' + 5]) assert.throws(() => run(to));
  assert.deepEqual(await readWork(repo, workPath), work);
  const decision = await moduleDecision(repo, workPath, 'V1');
  run('V2', '--decision', decision.path);
  const sourceRef = await frozenReview(repo, await put(repo, 'src/handler.mjs'));
  const groups = await putJson(repo, 'groups.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    modulePlanRef: work.modulePlanRef, states: [], groups: [{ id: 'service', name: '服务', kind: 'service', stateIds: [], dependsOn: [], sourceRef }] });
  const result = JSON.parse(run('V3', '--groups', groups));
  assert.deepEqual(result.metadata.batches, [['service']]);
  assert.equal((await readWork(repo, workPath)).moduleStage, 'V3');
});
