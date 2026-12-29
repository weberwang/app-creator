import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { loadPackage } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { assertCreatorResources } from '../../skills/app-workflow-control/scripts/runtime/creator-resource-gate.mjs';
import { putFoundationDataFixture } from './controller-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { planResource, resourceProject } from './creator-resource-fixture.mjs';

/** 从真实初始化入口开始，防止调用方伪造一个单独的审计结果替代实施计划冻结。 */
test('Cocos 动态资源必须先有决策，审计按原路径复核当前决策和依据', async t => {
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
  const { ref, requirements, group } = planResource(repo, file, 'chapter', 'Prefab');
  await assert.rejects(prepareWorkRecords(input), /依据未绑定本模块/);
  systemCoverage.modules[0].designRefs.push(ref, requirements);
  put(planPath, { executionUnits, systemCoverage });
  const result = await prepareWorkRecords(input);
  assert.equal(result.status, 'PASS');
  const frozen = loadWork(repo, workItem);
  /** 实施包只登记设计引用，资源决策的内容由计划阶段的资源审计复核。 */
  const audit = () => assertCreatorResources(repo, frozen, loadPackage(repo, frozen), 'plan');
  put(requirements.path, `新增章节说明\n${group.basis.quote}`);
  assert.doesNotThrow(audit);
  put(requirements.path, '不包含决策引用的需求原文');
  assert.throws(audit, /需求依据原文不符/);
  put(requirements.path, group.basis.quote);
  put(ref.path, { schemaVersion: '1.0', groups: [] });
  assert.throws(audit, /未决策文件/);
});
