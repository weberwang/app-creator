import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { loadPackage } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { putFoundationDataFixture } from './controller-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { planResource, resourceProject } from './creator-resource-fixture.mjs';

/** 从真实初始化入口开始，防止调用方伪造一个单独的审计结果替代实施计划冻结。 */
test('Cocos 工作项须先冻结动态决策，篡改依据或补写调用不能修改原计划', async t => {
  const { root: repo, put } = resourceProject(t);
  const initialized = await initializeWork({ repo, args: { id: 'creator-resources', type: 'FOUNDATION',
    stack: 'cocos', objective: '验证动态资源规划的工程门' } });
  const workItem = initialized.metadata.workItemPath;
  const work = loadWork(repo, workItem);
  await putFoundationDataFixture(repo, work);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  put(workItem, work);
  const file = 'assets/resources/chapter.prefab';
  const executionUnits = [{ unitId: 'chapter', owner: 'test', paths: ['assets/scripts/Entry.ts', file], acceptanceCommands: ['node --version'] }];
  const systemCoverage = createSystemCoverage(repo, work, executionUnits);
  const planPath = 'docs/implementation.json';
  const input = { repo, workItem, planPath };
  put(planPath, { executionUnits, systemCoverage });
  await assert.rejects(prepareWorkRecords(input), /未决策文件/);
  assert.equal(existsSync(join(repo, 'assets/resources')), false);
  const { ref, requirements } = planResource(repo, file, 'chapter', 'Prefab');
  await assert.rejects(prepareWorkRecords(input), /冻结/);
  systemCoverage.modules[0].designRefs.push(ref, requirements);
  put(planPath, { executionUnits, systemCoverage });
  const result = await prepareWorkRecords(input);
  assert.equal(result.status, 'PASS');
  const frozen = loadWork(repo, workItem);
  assert.doesNotThrow(() => loadPackage(repo, frozen));
  put(ref.path, { schemaVersion: '1.0', groups: [] });
  assert.throws(() => loadPackage(repo, frozen), /摘要|变化|不一致/);
});
