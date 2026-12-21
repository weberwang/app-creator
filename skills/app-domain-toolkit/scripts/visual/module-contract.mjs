import { assertUIObservations, EDITOR_UI_SOURCES } from '../../../app-workflow-control/scripts/runtime/module-ui.mjs';
import { assertControlObservations } from '../../../app-workflow-control/scripts/runtime/module-placements.mjs';
import { assertPlacementObservations } from '../../../app-workflow-control/scripts/runtime/placement-observations.mjs';
import { assetKey, assertArtObservations, assertArtProduction } from '../../../app-workflow-control/scripts/runtime/module-art.mjs';
import { assertFeedbackObservations } from '../../../app-workflow-control/scripts/runtime/module-feedback.mjs';
import { assertGameOverlay, assertGameOverlayRun } from '../../../app-workflow-control/scripts/runtime/game-overlay.mjs';
import { fileIdentityKey, readJson, WorkflowError } from '../../../app-workflow-control/scripts/runtime/io.mjs';
import { productionIdentity } from '../../../app-workflow-control/scripts/runtime/production-scope.mjs';
import { assertVisualRestoration } from '../../../app-workflow-control/scripts/runtime/target-comparison.mjs';
import { loadProfile, requireText } from '../../../app-workflow-control/scripts/runtime/validation.mjs';
import { getWorkLanguages } from '../../../app-workflow-control/scripts/runtime/work-source.mjs';
import { assertModuleEnvironment } from '../../../app-workflow-control/scripts/runtime/world3d-environment.mjs';

/** 限定机器报告的来源，不把中间生产记录当成人工决定。 */
function nativeReport(repo, work, path, label) {
  const report = readJson(repo, path, label);
  if (report?.workItemId !== work.workItemId || report.stack !== work.stack) {
    throw new WorkflowError(`${label}工作项或技术栈错绑`);
  }
  if (['decision', 'userMessageRef', 'confirmedBy'].some((key) => Object.hasOwn(report, key)) ||
      (report.status !== undefined && report.status !== 'PASS') || (report.verdict !== undefined && report.verdict !== 'PASS')) {
    throw new WorkflowError(label + '机器报告不能携带人工决定或失败结论');
  }
  return report;
}

/** 生产时核对各组正式源和本栈实际导入文件。实现阶段可继续编辑已交付的源文件。 */
function checkProduction(repo, work, plan, requirements) {
  const groups = new Set(plan.groups.map(({ id }) => id));
  for (const group of plan.groups) productionIdentity(repo, group.sourceRef, `V2 组件组 ${group.id} 正式源`);
  const assets = new Set(plan.groups.filter(({ kind }) => kind === 'asset').map(({ id }) => id));
  const imported = new Map();
  if (!work.visual && !assets.size) return assertArtProduction(work, plan, imported);
  const reports = plan.productionEvidence ?? [];
  if (!Array.isArray(reports)) throw new WorkflowError('V2 productionEvidence 须为数组');
  if (!reports.length) {
    if (assets.size) throw new WorkflowError('V2 已声明素材组，须提交资源导入报告');
    requireText(plan.noAssetsReason, 'V2 纯原生无素材理由 noAssetsReason');
    return assertArtProduction(work, plan, imported);
  }
  if (plan.noAssetsReason !== undefined) throw new WorkflowError('V2 已登记资源导入，不能同时声明无素材');
  const seen = new Set();
  for (const ref of reports) {
    const report = nativeReport(repo, work, productionIdentity(repo, ref, 'V2 资源导入'), 'V2 资源导入');
    if (!requirements.assetImport.includes(ref.category) || report.category !== ref.category) {
      throw new WorkflowError(`V2 资源报告类别与 ${work.stack} 不匹配`);
    }
    if (!Array.isArray(report.groupIds) || !report.groupIds.length || report.groupIds.some((id) => !groups.has(id))) {
      throw new WorkflowError('V2 资源报告须关联当前正式组件组');
    }
    if (!Array.isArray(report.outputs) || !report.outputs.length) throw new WorkflowError('V2 资源报告缺少正式输出');
    for (const output of report.outputs) productionIdentity(repo, output, 'V2 资源输出');
    // 仅允许消费已核实的实际输出，不能跨组借用无关导入报告。
    for (const id of report.groupIds) {
      assets.delete(id);
      if (!imported.has(id)) imported.set(id, new Set());
      for (const output of report.outputs) imported.get(id).add(assetKey(output));
    }
    seen.add(ref.category);
  }
  if (assets.size) throw new WorkflowError('V2 资源导入报告未覆盖素材组 ' + [...assets].join('、'));
  for (const category of requirements.assetImport) {
    if (!seen.has(category)) throw new WorkflowError(`V2 缺少 ${work.stack} 导入报告 ${category}`);
  }
  assertArtProduction(work, plan, imported);
}

/** 与业务状态按组合逐项比对，公共源可复用，观察结果必须能定位到真实消费者。 */
function checkObservations(repo, plan, report, passPaths) {
  const expected = new Map(plan.groups.map(({ id }) => [id, new Set()]));
  for (const state of plan.states ?? []) {
    for (const id of state.groupIds) {
      if (!expected.has(id)) throw new WorkflowError(`V3 状态引用未知组件组 ${id}`);
      expected.get(id).add(state.stateId);
    }
  }
  // 无视觉模块可能没有业务状态，每个组仍须提供执行输出。
  for (const states of expected.values()) if (!states.size) states.add(undefined);
  if (!Array.isArray(report.observations)) throw new WorkflowError('V3 缺少 observations');
  for (const row of report.observations) {
    if (!expected.get(row?.groupId)?.has(row.stateId)) throw new WorkflowError('V3 观察结果未绑定有效组件组和状态');
    for (const name of ['consumer', 'action', 'result']) requireText(row[name], `V3 观察结果 ${name}`);
    const output = productionIdentity(repo, row.outputRef, 'V3 运行输出');
    if (!passPaths.has(fileIdentityKey(repo, output))) throw new WorkflowError('V3 运行输出须绑定当前清单中的独立 PASS 文件');
    expected.get(row.groupId).delete(row.stateId);
  }
  for (const [id, states] of expected) {
    if (states.size) throw new WorkflowError(`V3 缺少组件组 ${id} 运行观察：${[...states].join('、')}`);
  }
}

/** 逐态核对正式源和运行实例的来源。弹窗实例路径可以变化，回溯到的模板节点必须已保存。 */
function checkEditorSources(repo, work, plan, observations, historical) {
  const format = EDITOR_UI_SOURCES[work.stack];
  if (!format || !work.visual || work.visual.designIntent === 'proposal') return;
  const ui = new Set(plan.groups.filter(group => ['ui', 'hud'].includes(group.kind)).map(group => group.id));
  const checked = new Map();
  for (const row of observations) {
    if (!ui.has(row.groupId)) continue;
    const label = `V3 ${row.groupId}/${row.stateId} 的 editorSources`;
    if (!Array.isArray(row.editorSources) || !row.editorSources.length) {
      throw new WorkflowError(label + ' 缺少编辑器保存回读，不能只提交运行时创建的界面');
    }
    // 控件语义和节点名可以不同，但当态每个实测控件必须能回溯到本组的实际源节点。
    const controls = new Set(Array.isArray(row.controls) ? row.controls.map(control => control?.id) : []);
    const missing = new Set(controls);
    for (const entry of row.editorSources) {
      const { sourceRef, savedNodes, runtimeOrigins } = entry ?? {};
      if (typeof sourceRef?.path !== 'string' || !format.test(sourceRef.path)
          || typeof sourceRef.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sourceRef.sha256)) {
        throw new WorkflowError(label + ' 须引用本栈正式场景、模板或界面源文件及摘要');
      }
      // 多个状态常共用同一个大型场景。当前候选只读一次，历史记录允许后续批次修改正式源。
      const key = fileIdentityKey(repo, sourceRef.path);
      if (!checked.has(key)) {
        if (!historical) productionIdentity(repo, sourceRef, label);
        checked.set(key, sourceRef.sha256);
      } else if (checked.get(key) !== sourceRef.sha256) {
        throw new WorkflowError(label + ' 同一正式源的摘要不一致');
      }
      if (!Array.isArray(savedNodes) || !savedNodes.length || savedNodes.some(path => typeof path !== 'string' || !path.trim() || path !== path.trim())
          || !Array.isArray(runtimeOrigins) || !runtimeOrigins.length) {
        throw new WorkflowError(label + ' 须列出保存后回读的 savedNodes 和实际消费的 runtimeOrigins');
      }
      const saved = new Set(savedNodes);
      for (const origin of runtimeOrigins) {
        if (!saved.has(origin?.path)) throw new WorkflowError(label + ' 运行来源未在编辑器中保存 ' + origin?.path);
        if (origin.controlId === undefined) continue;
        if (!controls.has(origin.controlId)) throw new WorkflowError(label + ' 引用了当前状态未观察的控件 ' + origin.controlId);
        missing.delete(origin.controlId);
      }
    }
    if (missing.size) throw new WorkflowError(label + ' 缺少控件的编辑器来源 ' + [...missing].join('、'));
  }
}

/** 统一驱动十栈的生产和运行校验，工程、宿主、受保护动作另由控制器核对。 */
export function assertNativeModule(repo, work, phase, plan, manifest, modulePlan, { historical = false } = {}) {
  const requirements = loadProfile(repo, work.stack).evidenceRequirements;
  if (phase === 'V2') {
    assertGameOverlay(work, plan);
    return checkProduction(repo, work, plan, requirements);
  }
  if (phase !== 'V3') throw new WorkflowError('原生模块机器检查仅适用 V2 或 V3');
  const pass = manifest.items.filter((item) => item.status === 'PASS');
  for (const category of [...requirements.engineering, ...(work.visual ? requirements.visual : [])]) {
    if (!pass.some((item) => item.category === category)) throw new WorkflowError(`V3 缺少 ${work.stack} 的 ${category} 证据`);
  }
  const runtime = pass.filter((item) => item.category === 'module-runtime');
  if (runtime.length !== 1) throw new WorkflowError('V3 须登记一份 module-runtime 运行报告');
  const report = nativeReport(repo, work, runtime[0].path, 'V3 运行报告');
  if (!work.productionGroupsRef || report.productionGroupsRef?.sha256 !== work.productionGroupsRef.sha256 ||
      fileIdentityKey(repo, report.productionGroupsRef.path) !== fileIdentityKey(repo, work.productionGroupsRef.path)) {
    throw new WorkflowError('V3 运行报告未绑定本轮生产分组');
  }
  // 组清单或生产源本身不能作为执行输出，防止用静态源码伪装运行观察。
  const passPaths = new Set(pass.map((item) => fileIdentityKey(repo, item.path)));
  for (const ref of [runtime[0], work.productionGroupsRef, ...plan.groups.map(group => group.sourceRef)]) {
    passPaths.delete(fileIdentityKey(repo, ref.path));
  }
  checkObservations(repo, plan, report, passPaths);
  assertModuleEnvironment(repo, work, plan, report, pass, passPaths);
  checkEditorSources(repo, work, plan, report.observations, historical);
  assertGameOverlayRun(work, plan, report.observations);
  assertArtObservations(work, plan, report.observations);
  assertFeedbackObservations(plan, report.observations, modulePlan);
  assertUIObservations(plan, report.observations);
  // 预期来自已经冻结的 V1，运行报告不能通过自报另一份点位清单来改变检查范围。
  assertControlObservations(modulePlan, report.observations, plan, getWorkLanguages(work));
  assertPlacementObservations(modulePlan?.placements, report.observations);
  // 正式工作项在各栈原生消费检查之后，以同一设计坐标核对运行实测值。
  if (work.visual?.stageModel || plan.visualTarget) assertVisualRestoration(repo, work, plan, manifest, report);
}
