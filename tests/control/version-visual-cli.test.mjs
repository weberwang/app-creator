import assert from 'node:assert/strict';
import test from 'node:test';
import { assertModuleRuntimeCoverage } from '../../skills/app-workflow-control/scripts/runtime/module-plan.mjs';

test('V3 验收命令必须覆盖 V1 每个方案条目的当前需求', () => {
  const plan = { entries: [
    { kind: 'function', id: 'submit', requirementId: 'submit', command: 'node --test submit.test.mjs' },
    { kind: 'state', id: 'failure', requirementId: 'recovery', command: 'node --test recovery.test.mjs' },
    { kind: 'progress', id: 'halfway', requirementId: 'submit', command: 'node --test submit.test.mjs' },
  ] };
  const pack = { systemCoverage: {
    requirements: [
      { requirementId: 'submit', scope: 'current', moduleIds: ['submit-module'] },
      { requirementId: 'recovery', scope: 'current', moduleIds: ['recovery-module'] },
    ],
    modules: [
      { moduleId: 'submit-module', verifications: [{ unitId: 'submit-unit', command: 'node --test submit.test.mjs' }] },
      { moduleId: 'recovery-module', verifications: [{ unitId: 'recovery-unit', command: 'node --test recovery.test.mjs' }] },
    ],
  } };
  assert.doesNotThrow(() => assertModuleRuntimeCoverage(plan, pack));
  pack.systemCoverage.modules[1].verifications = [{ unitId: 'recovery-unit', command: 'node --test unrelated.test.mjs' }];
  assert.throws(() => assertModuleRuntimeCoverage(plan, pack), /遗漏 V1 验收项 state:failure/);
  // 其他模块中的同名命令不能替代当前需求自己的验收映射。
  pack.systemCoverage.modules[0].verifications.push({ unitId: 'submit-unit', command: 'node --test recovery.test.mjs' });
  assert.throws(() => assertModuleRuntimeCoverage(plan, pack), /遗漏 V1 验收项 state:failure/);
  pack.systemCoverage.modules[1].verifications[0].command = 'node --test recovery.test.mjs';
  pack.systemCoverage.requirements[1].scope = 'later';
  assert.throws(() => assertModuleRuntimeCoverage(plan, pack), /遗漏 V1 验收项 state:failure/);
});
