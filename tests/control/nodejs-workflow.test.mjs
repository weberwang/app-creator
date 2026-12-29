/** 验证服务端模块和最终集成通过实际控制器状态迁移完成，无需视觉记录。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { completeUnit, initializeWork, inspectWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { attachWorkshopContinuation, callWorkshopContinuation, canAdvance } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { rebindUpstream } from '../../skills/app-workflow-control/scripts/runtime/upstream-rebinding.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { prepareExploration, putJson } from './controller-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { coverageMappings } from './integration-coverage-fixture.mjs';

/** 写入测试独占工程中的实际文件或机器记录。 */
function put(repo, path, value) {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}

/** 按测试项目中的相对路径构造文件引用。 */
function identity(repo, path) {
  return { path };
}

/** 运行真实的本地 Node 命令，将输出保存到测试工程的证据目录。 */
function runCommand(repo, args, outputPath) {
  const result = spawnSync(process.execPath, args, { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const command = `node ${args.join(' ')}`;
  put(repo, outputPath, `command: ${command}\nexitCode: ${result.status}\n${result.stdout}${result.stderr}`);
  return { command, exitCode: result.status, outputFile: outputPath };
}

/** 用实际源码和测试输出完成一个非视觉工作项的执行单元。 */
async function executeUnit(repo, workPath, sourceFile, scopeRef) {
  let work = loadWork(repo, workPath);
  const resultPath = `${work.evidenceRoot}/unit-run.json`;
  const check = `node --check ${sourceFile}`;
  const suite = 'node --test tests/add.test.mjs';
  const unit = { unitId: 'run', type: 'MODULE', owner: 'fixture', paths: [sourceFile], acceptanceCommands: [check, suite] };
  const systemCoverage = createSystemCoverage(repo, work, [unit]);
  if (work.workItemType === 'MODULE') {
    await prepareExploration(repo, workPath);
    const planPath = await putJson(repo, 'spec/add-plan.json', {
      executionUnits: [unit], productionAnalysis: productionAnalysisFixture(unit.unitId), systemCoverage,
    });
    await prepareWorkRecords({ repo, workItem: workPath, planPath });
  } else {
    // 最终组合用例复用已登记的真实测试命令和原始输出，不另造通过记录。
    systemCoverage.modules[0].verifications = [{ unitId: 'run', command: suite }];
    const path = `.workflow-control/implementation-packages/${work.workItemId}.json`;
    put(repo, path, { schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack, workItemType: work.workItemType,
      executionUnits: [{ ...unit, sequence: 1, resultPath }], systemCoverage });
    work.implementationPackageRef = { path };
    work.integrationScopeRef = scopeRef;
    put(repo, workPath, work);
  }
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  work = loadWork(repo, workPath);
  const packPath = work.implementationPackageRef.path;
  const outputs = [runCommand(repo, ['--check', sourceFile], `${work.evidenceRoot}/check.log`), runCommand(repo, ['--test', 'tests/add.test.mjs'], `${work.evidenceRoot}/tests.log`)];
  put(repo, resultPath, { schemaVersion: '1.0', status: 'PASS', workItemId: work.workItemId, stack: work.stack, implementationPackageRef: packPath, unitId: 'run', sequence: 1, exitCode: 0, files: [sourceFile], commandOutputs: outputs });
  await completeUnit({ repo, workItem: workPath, resultPath });
  work = loadWork(repo, workPath);
  return { work, packPath, outputs };
}

/** 为当前工作项登记现有日志和可选集成报告，F3 仍由执行者明确提交。 */
function bindEvidence(repo, workPath, work, packPath, outputs, extra = []) {
  const manifestPath = `${work.evidenceRoot}/manifest.json`;
  put(repo, manifestPath, { schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack, implementationPackageRef: packPath, items: [
    { category: 'static-analysis', status: 'PASS', path: outputs[0].outputFile },
    { category: 'tests', status: 'PASS', path: outputs[1].outputFile },
    ...extra,
  ] });
  work.evidenceRef = { path: manifestPath };
  work.gateStatus.F3 = 'PASS';
  put(repo, workPath, work);
}

/** 通过公共 API 推进到指定状态，避免通过直接改写状态冒充通过。 */
async function move(repo, path, ...states) {
  for (const to of states) await transitionWork({ repo, workItem: path, to, args: {} });
}

test('Node.js 无视觉 MODULE 和最终集成通过完整状态闭环', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'nodejs-workflow-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  put(repo, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  put(repo, 'tests/add.test.mjs', "import test from 'node:test'; import assert from 'node:assert/strict'; import { add } from '../src/add.mjs'; test('add', () => assert.equal(add(2, 3), 5));\n");

  const moduleInit = await initializeWork({ repo, args: { id: 'add-module', stack: 'nodejs', type: 'MODULE', mode: 'light', objective: '验证可执行模块' } });
  const modulePath = moduleInit.metadata.workItemPath;
  let moduleWork = loadWork(repo, modulePath);
  Object.assign(moduleWork.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  put(repo, modulePath, moduleWork);
  const moduleExecution = await executeUnit(repo, modulePath, 'src/add.mjs');
  bindEvidence(repo, modulePath, moduleExecution.work, moduleExecution.packPath, moduleExecution.outputs);
  await move(repo, modulePath, 'VALIDATING', 'PASSED', 'COMPLETE');
  moduleWork = loadWork(repo, modulePath);
  assert.equal(moduleWork.globalState, 'COMPLETE');
  assert.equal(moduleWork.visual, undefined);
  assert.equal(inspectWork(repo, moduleWork, { strict: true }).status, 'PASS');

  const init = await initializeWork({ repo, args: { id: 'combined', stack: 'nodejs', type: 'INTEGRATION', 'integration-purpose': 'final', objective: '验证最终服务组合' } });
  const workPath = init.metadata.workItemPath;
  let work = loadWork(repo, workPath);
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  put(repo, workPath, work);
  await move(repo, workPath, 'BASELINE', 'PROPOSAL', 'REVIEW');
  const object = { objectId: moduleWork.workItemId, workItemRef: identity(repo, modulePath), implementationPackageRef: identity(repo, moduleWork.implementationPackageRef.path), evidenceRef: identity(repo, moduleWork.evidenceRef.path), deliverableRefs: [identity(repo, 'src/add.mjs')] };
  const scopePath = '.workflow-control/input/combined-scope.json';
  const scope = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, objects: [object], cases: [{ caseId: 'sum', objectIds: [object.objectId] }] };
  scope.systemCoverageMappings = coverageMappings(repo, scope, [{ objectId: object.objectId, packPath: moduleWork.implementationPackageRef.path }], { unitId: 'run', command: 'node --test tests/add.test.mjs' });
  put(repo, scopePath, scope);
  const execution = await executeUnit(repo, workPath, 'tests/add.test.mjs', identity(repo, scopePath));
  work = execution.work;
  const output = execution.outputs[1];
  const casePath = `${work.evidenceRoot}/sum-case.json`;
  put(repo, casePath, { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, caseId: 'sum', objectIds: [object.objectId], status: 'PASS', unitId: 'run', command: output.command, exitCode: output.exitCode, outputRef: identity(repo, output.outputFile) });
  const resultPath = `${work.evidenceRoot}/integration-result.json`;
  put(repo, resultPath, { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, status: 'PASS', objects: [object], cases: [{ caseId: 'sum', objectIds: [object.objectId], evidenceRef: identity(repo, casePath) }] });
  work.integrationEvidenceRef = identity(repo, resultPath);
  bindEvidence(repo, workPath, work, execution.packPath, execution.outputs, [
    { category: 'tests', status: 'PASS', path: resultPath },
    { category: 'tests', status: 'PASS', path: casePath },
  ]);
  await move(repo, workPath, 'VALIDATING');
  // 阶段 6 未单独开卡时，用真实冻结范围校验阶段 5 的来源，不能借用其他工作项或退回决定。
  const target = loadWork(repo, workPath);
  /** 单独验证锁内取到有效决定后的路由，模块执行与最终范围均走正式控制器。 */
  function followsModule(kind, path = modulePath, intent = 'advance') {
    const entry = { node: 'scene-production/V4/' + kind, workItemPath: path, intent };
    const sourceDecision = { stage: 'V4', kind, decision: intent === 'advance' ? 'APPROVED' : 'REJECTED',
      workItemId: moduleWork.workItemId, slotKey: 'module-review' };
    return canAdvance(entry, 'global-integration-validation//final-acceptance', false, target, repo, moduleWork,
      { sourceDecision, receipt: { reviewId: 'sum', reviewVersion: 'current' } });
  }
  assert.equal(followsModule('runtime-acceptance'), true);
  assert.equal(followsModule('version-scope'), true);
  assert.equal(followsModule('runtime-acceptance', 'another.json'), false);
  assert.equal(followsModule('runtime-acceptance', modulePath, 'revise'), false);
  assert.equal(followsModule('module-plan'), false);
  put(repo, scopePath, { ...scope, cases: [] });
  assert.throws(() => followsModule('runtime-acceptance'), /最终集成范围必须列出对象和行为/);
  put(repo, scopePath, scope);
  const oldTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const oldState = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = join(repo, 'continuations');
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (oldState === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR;
    else process.env.WORKSHOP_CONTINUATION_STATE_DIR = oldState;
    if (oldTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = oldTokens;
  });
  /** 组合验证全部通过时，仍须等待整体验收的每一批决定。 */
  async function review(reviewId, title, decision) {
    const manifestPath = 'reviews/' + reviewId + '.json';
    put(repo, manifestPath, { schemaVersion: '1.0', workItemId: work.workItemId, stage: '7', kind: 'final-acceptance',
      mode: 'all', reviewId, title, items: [{ id: 'result', title: '组合结果', artifacts: [identity(repo, resultPath)] }] });
    const { token } = await callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath: workPath, manifestPath });
    return callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision, ...(decision === 'REJECTED' && { feedback: '请复核' }) });
  }
  await review('sum', '首次验收', 'REJECTED');
  await assert.rejects(move(repo, workPath, 'PASSED'), /首次验收.*已退回/);
  assert.equal(loadWork(repo, workPath).globalState, 'VALIDATING');
  await review('sum', '修订验收', 'APPROVED');
  await move(repo, workPath, 'PASSED');
  await review('extra', '追加验收', 'REJECTED');
  await assert.rejects(move(repo, workPath, 'COMPLETE'), /追加验收.*已退回/);
  assert.equal(inspectWork(repo, loadWork(repo, workPath), { strict: true }).status, 'BLOCKED');
  const approved = await review('extra', '追加复核', 'APPROVED');
  const handoff = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: approved });
  const claim = { projectPath: repo, workItemPath: workPath, requestId: handoff.structuredContent.workshopContinuation.requestId, claimId: randomUUID() };
  await callWorkshopContinuation('claim_workshop_continuation', claim);
  // 本轮止于整体验收，没有下一张卡的打开回执。控制器完成归档后才允许结束交接。
  const finish = () => callWorkshopContinuation('record_workshop_continuation', { ...claim, status: 'completed' });
  await assert.rejects(finish(), /尚未核实/);
  await move(repo, workPath, 'COMPLETE');
  assert.equal((await finish()).status, 'completed');
  assert.equal((await finish()).status, 'completed');
  const completed = loadWork(repo, workPath);
  assert.equal(completed.globalState, 'COMPLETE');
  assert.equal(completed.visual, undefined);
  assert.equal(inspectWork(repo, completed, { strict: true }).status, 'PASS');
  // 只核验本地发布准备记录。重绑最终集成必须回读执行证据且不能沿用上次发布批准。
  const release = await initializeWork({ repo, args: { type: 'RELEASE', id: 'publish', stack: 'nodejs',
    objective: '重验发布依据', 'release-intent': 'publish', 'final-integration': workPath } });
  const workItem = release.metadata.workItemPath;
  const previous = loadWork(repo, workItem);
  previous.action = { actionId: 'publish', effects: ['publish'], target: 'fixture', approval: { userMessageRef: 'old' } };
  previous.gateStatus.F4 = 'PASS';
  put(repo, workItem, previous);
  const input = { repo, workItem, reason: '最终集成重新验收' };
  put(repo, workPath, { ...completed, gateStatus: { ...completed.gateStatus, F3: 'FAIL' } });
  await assert.rejects(rebindUpstream(input), /最终集成复验未通过/);
  assert.deepEqual(loadWork(repo, workItem), previous);
  put(repo, workPath, { ...completed, revision: completed.revision + 1 });
  await assert.rejects(rebindUpstream(input), /未变化/);
  // 同一路径更新不算重绑，只有明确切换到另一份有效集成记录才重置发布批准。
  input.finalIntegration = '.workflow-control/work-items/updated-combination.json';
  put(repo, input.finalIntegration, { ...completed, revision: completed.revision + 1 });
  await rebindUpstream(input);
  const rebound = loadWork(repo, workItem);
  assert.deepEqual(rebound.finalIntegrationRef, identity(repo, input.finalIntegration));
  assert.equal(rebound.action.approval, undefined);
  assert.equal(rebound.gateStatus.F4, 'NOT_RUN');
  assert.equal(rebound.globalState, 'RETURN');
  await assert.rejects(rebindUpstream(input), /未变化/);
});
