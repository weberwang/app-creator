import { isUtf8 } from 'node:buffer';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { assertDisplayAssessment, changesDisplay } from './change-display.mjs';
import { workCategory } from './constants.mjs';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';

/** 游戏和应用都必须从真实使用流程及生命周期反向检查覆盖。 */
const COMMON_AREAS = Object.freeze(['flow', 'state-data', 'failure-recovery', 'persistence', 'platform']);
/** 类型只决定应检查的领域，不代表项目必须引入对应系统。 */
const GAME_AREAS = Object.freeze(['combat', 'economy', 'progression', 'content', 'player-feedback', 'advertising']);
const APP_AREAS = Object.freeze(['identity-access', 'business-rules', 'content', 'integration']);
const GAME_STACKS = new Set(['unity', 'cocos', 'phaser', 'threejs', 'roblox']);
const ACTIVE_STATUSES = new Set(['implement', 'reuse']);
const MODULE_STATUSES = new Set(['implement', 'reuse', 'defer', 'exclude', 'pending']);
const REQUIREMENT_SCOPES = new Set(['current', 'later', 'excluded']);

/** 返回当前技术栈必须逐项检查的领域，不自动启用这些功能。 */
export function systemCoverageAreas(stack) {
  return [...COMMON_AREAS, ...(GAME_STACKS.has(stack) ? GAME_AREAS : APP_AREAS)];
}

/** 直接回读原始实施包时与控制器生成规则保持一致，保留已绑定的真实结果路径。 */
export function unitResultPath(work, unit) {
  return unit.resultPath ?? `${work.evidenceRoot}/unit-${unit.unitId}.json`;
}

/** 只读取绑定当前单元的实际交付。影响预览可以早于实施，正式审计不能用计划路径补足缺失的结果。 */
export function readUnitDelivery(repo, work, unit, { optional = false, records } = {}) {
  if (optional && !unit.resultPath && !work.evidenceRoot) return;
  const path = unitResultPath(work, unit);
  if (optional && !existsSync(repoPath(repo, path).absolute)) return;
  const result = readJson(repo, path, '执行单元交付结果');
  if (result?.schemaVersion !== '1.0' || result.workItemId !== work.workItemId || result.stack !== work.stack
    || result.unitId !== unit.unitId || result.sequence !== unit.sequence || result.status !== 'PASS' || result.exitCode !== 0
    || typeof result.implementationPackageRef !== 'string'
    || fileIdentityKey(repo, result.implementationPackageRef) !== fileIdentityKey(repo, work.implementationPackageRef.path)
    || !Array.isArray(result.files) || !Array.isArray(result.deletedFiles ?? []) || !Array.isArray(result.unattributedFiles ?? [])) {
    throw new WorkflowError('执行单元交付结果身份、状态或文件清单无效：' + unit.unitId);
  }
  records?.set(path, result);
  return result;
}

/** 拒绝缺失字段和未声明字段，避免拼写错误被当作有效覆盖。 */
function fields(value, required, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkflowError(`${label} 必须为对象`);
  for (const key of Object.keys(value)) if (!required.includes(key)) throw new WorkflowError(`${label} 包含不支持字段：${key}`);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new WorkflowError(`${label} 缺少字段：${key}`);
}

/** 非空文本包含真实内容，不能仅填空格。 */
function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowError(`${label} 必须为非空字符串`);
}

/** 校验不重复的标识列表；是否允许空集合由调用位置决定。 */
function ids(value, label, { nonEmpty = false } = {}) {
  if (!Array.isArray(value) || (nonEmpty && !value.length)) throw new WorkflowError(`${label} 必须为${nonEmpty ? '非空' : ''}数组`);
  value.forEach((item) => text(item, label));
  if (new Set(value).size !== value.length) throw new WorkflowError(`${label} 不允许重复`);
}

/** 仅普通文本来源可随项目演进，控制器自己的记录始终保留证据身份。 */
export function isDocumentPath(path) {
  return !/^\.workflow-control\//iu.test(path) && /\.(?:md|markdown|txt|json|ya?ml|toml|csv)$/iu.test(path);
}

/** 每次使用均从项目读取真实文件。证据允许二进制，普通文档额外检查有效正文。 */
export function readCoverageSource(repo, value, label, { evidence = false } = {}) {
  fields(value, ['path'], label);
  const path = requireFile(repo, value.path, label);
  const document = !evidence && isDocumentPath(path);
  const bytes = readFileSync(repoPath(repo, path, label).absolute);
  if (!bytes.length) throw new WorkflowError(`${label} 不能为空文件`);
  if (document && (!isUtf8(bytes) || bytes.includes(0) || !bytes.toString('utf8').trim())) throw new WorkflowError(`${label} 须为非空 UTF-8 正文`);
  return bytes;
}

/** 从实际覆盖关系反查当前文档的使用方。只传路径，避免复制正文后读到过时的规则。 */
export function currentDocumentSources(repo, coverage) {
  const sources = new Map();
  const evidencePaths = new Set();
  /** 同一路径兼作签署或复用依据时，不能提示执行者直接改写它。 */
  function add(ref, ids) {
    if (!ref?.path) return;
    if (!ids || !isDocumentPath(ref.path)) {
      evidencePaths.add(ref.path);
      return;
    }
    const key = fileIdentityKey(repo, ref.path);
    if (!sources.has(key)) sources.set(key, { path: ref.path, moduleIds: new Set() });
    for (const id of ids) sources.get(key).moduleIds.add(id);
  }
  add(coverage?.requirementsRef, (coverage?.requirements ?? []).filter(row => row.scope === 'current').flatMap(row => row.moduleIds));
  for (const row of coverage?.modules ?? []) {
    for (const ref of row.designRefs ?? []) add(ref, ACTIVE_STATUSES.has(row.status) ? [row.moduleId] : []);
    for (const ref of row.evidenceRefs ?? []) add(ref);
  }
  if (!sources.size) return [];
  for (const path of evidencePaths) sources.delete(fileIdentityKey(repo, path));
  return [...sources.values()].map(row => ({ path: row.path, moduleIds: [...row.moduleIds] }));
}

/** 设计允许混合日常规则和签署原件，证据列表一律要求冻结。 */
function refs(repo, values, label, options) {
  if (!Array.isArray(values)) throw new WorkflowError(`${label} 必须为数组`);
  values.forEach((value, index) => readCoverageSource(repo, value, `${label}[${index}]`, options));
}

/** 把具有唯一标识的对象数组建索引，避免同名条目互相覆盖。 */
function indexBy(values, key, label, { nonEmpty = false } = {}) {
  if (!Array.isArray(values) || (nonEmpty && !values.length)) throw new WorkflowError(`${label} 必须为${nonEmpty ? '非空' : ''}数组`);
  const result = new Map();
  for (const value of values) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkflowError(`${label} 条目必须为对象`);
    text(value[key], `${label}.${key}`);
    if (result.has(value[key])) throw new WorkflowError(`${label}.${key} 不允许重复：${value[key]}`);
    result.set(value[key], value);
  }
  return result;
}

/** 验证模块依赖闭包，阻止未决定或后置前置被当前实现消费。 */
function validateModuleDependencies(modules) {
  const visiting = new Set();
  const visited = new Set();
  /** 深度优先遍历同时发现未知依赖和依赖环。 */
  function visit(module) {
    if (visiting.has(module.moduleId)) throw new WorkflowError(`系统模块依赖存在循环：${module.moduleId}`);
    if (visited.has(module.moduleId)) return;
    visiting.add(module.moduleId);
    for (const dependencyId of module.dependsOn) {
      const dependency = modules.get(dependencyId);
      if (!dependency) throw new WorkflowError(`系统模块 ${module.moduleId} 依赖未知模块：${dependencyId}`);
      if (ACTIVE_STATUSES.has(module.status) && !ACTIVE_STATUSES.has(dependency.status)) throw new WorkflowError(`系统模块 ${module.moduleId} 依赖未就绪模块：${dependencyId}`);
      visit(dependency);
    }
    visiting.delete(module.moduleId);
    visited.add(module.moduleId);
  }
  for (const module of modules.values()) visit(module);
}

/** 判断验证单元是否为实现单元本身或在依赖链之后执行。 */
function followsUnit(verificationId, implementationId, units) {
  const pending = [verificationId];
  const seen = new Set();
  while (pending.length) {
    const current = pending.pop();
    if (current === implementationId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    const dependencies = units.get(current)?.dependsOn;
    if (Array.isArray(dependencies)) pending.push(...dependencies);
  }
  return false;
}

/** 校验本批模块的设计依据、实现归属及实际验收命令映射。 */
function validateModule(repo, module, units, mappedUnits) {
  const label = `系统模块 ${module.moduleId}`;
  fields(module, ['moduleId', 'status', 'reason', 'dependsOn', 'designRefs', 'implementationUnitIds', 'verifications', 'evidenceRefs'], label);
  if (!MODULE_STATUSES.has(module.status)) throw new WorkflowError(`${label}.status 无效`);
  text(module.reason, `${label}.reason`);
  ids(module.dependsOn, `${label}.dependsOn`);
  ids(module.implementationUnitIds, `${label}.implementationUnitIds`);
  refs(repo, module.designRefs, `${label}.designRefs`);
  refs(repo, module.evidenceRefs, `${label}.evidenceRefs`, { evidence: true });
  if (!Array.isArray(module.verifications)) throw new WorkflowError(`${label}.verifications 必须为数组`);

  const active = ACTIVE_STATUSES.has(module.status);
  if (active && !module.designRefs.length) throw new WorkflowError(`${label} 缺少设计依据`);
  if (module.status === 'reuse' && !module.evidenceRefs.length) throw new WorkflowError(`${label} 复用缺少已有证据`);
  if (active && !module.verifications.length) throw new WorkflowError(`${label} 缺少本批验证`);
  if (module.status === 'implement' && !module.implementationUnitIds.length) throw new WorkflowError(`${label} 缺少实施单元`);
  if (module.status !== 'implement' && module.implementationUnitIds.length) throw new WorkflowError(`${label} 不允许声明实施单元`);
  if (!active && module.verifications.length) throw new WorkflowError(`${label} 当前不执行，不能声明验证`);

  for (const unitId of module.implementationUnitIds) {
    if (!units.has(unitId)) throw new WorkflowError(`${label} 引用未知实施单元：${unitId}`);
    mappedUnits.add(unitId);
  }
  const checks = new Set();
  for (const [index, verification] of module.verifications.entries()) {
    fields(verification, ['unitId', 'command'], `${label}.verifications[${index}]`);
    text(verification.unitId, `${label}.verifications[${index}].unitId`);
    text(verification.command, `${label}.verifications[${index}].command`);
    const unit = units.get(verification.unitId);
    if (!unit) throw new WorkflowError(`${label} 验证引用未知单元：${verification.unitId}`);
    if (!Array.isArray(unit.acceptanceCommands) || !unit.acceptanceCommands.includes(verification.command)) throw new WorkflowError(`${label} 验证命令不属于单元 ${verification.unitId}`);
    const key = JSON.stringify([verification.unitId, verification.command]);
    if (checks.has(key)) throw new WorkflowError(`${label} 验证命令重复`);
    checks.add(key);
    mappedUnits.add(verification.unitId);
  }
  // 验证必须处于实现之后；仅列出无依赖的其他单元不能证明本实现受检。
  for (const unitId of module.implementationUnitIds) {
    if (!module.verifications.some((verification) => followsUnit(verification.unitId, unitId, units))) throw new WorkflowError(`${label} 的实施单元 ${unitId} 缺少实施之后的验证`);
  }
}

/** 计划可引用已冻结的修订判断。写入包和回读比对时仅补足显示判断，不改动计划原文或复制分组信息。 */
export function resolvedSystemCoverage(work, coverage) {
  const assessment = work.moduleRevision?.assessment;
  const impact = coverage?.impact;
  if (!assessment || !impact || Object.hasOwn(impact, 'display') || Object.hasOwn(impact, 'noDisplayReason')) return coverage;
  const key = Object.hasOwn(assessment, 'display') ? 'display' : 'noDisplayReason';
  return { ...coverage, impact: { ...impact, [key]: assessment[key] } };
}

/** 计划阶段才发现显示变化时不能借轻量任务、原样复用或单纯工程返修直接开工。 */
function checkDisplayPlan(repo, work, impact) {
  if (!changesDisplay(impact)) return;
  const message = '新增或修改显示物体须先在所属显示工作项的 V2 出设计稿并确认';
  if (work.workflowMode === 'light') throw new WorkflowError(message + '，不能使用 light');
  // 纯业务模块只登记客户端联动，不能在本模块中承担显示制作。
  if (work.moduleStage && !work.visual && !work.moduleRevision?.assessment?.relatedWorkItems?.some(row => row.action === 'modify')) {
    throw new WorkflowError(message + '，无显示模块须先关联负责显示的工作项');
  }
  if (!['V3', 'V4'].includes(work.visual?.stage)) return;
  if (work.moduleRevision?.scope === 'implementation') throw new WorkflowError(message);
  // 直接 RETURN 到 V3 沿用旧设计，只有重新经过 V2 交接才能改变显示目标。
  const last = work.transitionHistory?.findLast(row => row.to === 'RETURN' || row.to?.endsWith('/V3'));
  if (last?.to === 'RETURN') throw new WorkflowError(message);
  if (work.visual.designRoute === 'world-3d') {
    if (!work.visual.moduleDesignRef || !work.visual.moduleDesignReviewRef) throw new WorkflowError(message);
    return;
  }
  readCoverageSource(repo, work.productionGroupsRef, 'V2 生产分组', { evidence: true });
  const { visualTarget } = readJson(repo, work.productionGroupsRef.path, 'V2 生产分组');
  if (visualTarget?.mode !== 'new' || !visualTarget.designDecisionRef) throw new WorkflowError(message + '，不得沿用旧稿审批');
}

/** 用已验证的模块状态区分直接修改、同步实施与保留复验，避免新增第二套任务和验收映射。 */
function validateImpact(repo, work, pack, modules, impact) {
  const label = 'systemCoverage.impact';
  const optional = ['display', 'noDisplayReason'].filter((key) => Object.hasOwn(impact ?? {}, key));
  fields(impact, ['directModuleIds', ...optional], label);
  ids(impact.directModuleIds, label + '.directModuleIds', { nonEmpty: true });
  // 只有本批完全没有实施模块时，才允许把有既有证据和本批验收的复用模块作为复验目标。
  const targetStatus = pack.systemCoverage.modules.some((module) => module.status === 'implement') ? 'implement' : 'reuse';
  for (const id of impact.directModuleIds) {
    if (modules.get(id)?.status !== targetStatus) throw new WorkflowError(`${label}.directModuleIds 必须引用本批 ${targetStatus} 模块：${id}`);
  }
  const types = [work.workItemType, pack.workItemType, ...pack.executionUnits.map((unit) => unit.type)];
  const required = Boolean(work.visual || pack.visualStage) || types.some((type) => workCategory(type) !== 'project');
  assertDisplayAssessment(impact, required);
  checkDisplayPlan(repo, work, impact);
  const frozen = work.moduleRevision?.assessment;
  if (!frozen) return;
  assertDisplayAssessment(frozen, required);
  // 完整性与互斥已由共用校验保证，保持项是调整项的补集。清单换序不改变评估结论。
  if (impact.noDisplayReason !== frozen.noDisplayReason || impact.display?.reason !== frozen.display?.reason
    || impact.display?.adjust.length !== frozen.display?.adjust.length
    || impact.display?.adjust.some((key) => !frozen.display.adjust.includes(key))) {
    throw new WorkflowError('systemCoverage.impact 显示评估与已冻结的 V4 修订不一致');
  }
}

/** 校验需求到模块、设计、当前单元和验收命令的完整声明与冻结来源。 */
export function validateSystemCoverage(repo, work, pack) {
  // 仅计划允许省略已冻结的显示判断。实施包后续会被最终集成独立读取，必须自带完整评估。
  const coverage = pack?.workItemId ? pack.systemCoverage : resolvedSystemCoverage(work, pack?.systemCoverage);
  fields(coverage, ['requirementsRef', 'requirements', 'modules', 'areas', 'impact'], 'systemCoverage');
  readCoverageSource(repo, coverage.requirementsRef, 'systemCoverage.requirementsRef');
  const requirements = indexBy(coverage.requirements, 'requirementId', 'requirements', { nonEmpty: true });
  const modules = indexBy(coverage.modules, 'moduleId', 'modules', { nonEmpty: true });
  const areas = indexBy(coverage.areas, 'areaId', 'areas');
  const units = indexBy(pack.executionUnits, 'unitId', 'executionUnits', { nonEmpty: true });
  const expectedAreas = systemCoverageAreas(work.stack);
  const areaModules = new Set();
  for (const area of areas.values()) {
    fields(area, ['areaId', 'reason', 'moduleIds'], `领域 ${area.areaId}`);
    if (!expectedAreas.includes(area.areaId)) throw new WorkflowError(`不支持的系统检查领域：${area.areaId}`);
    text(area.reason, `领域 ${area.areaId}.reason`);
    ids(area.moduleIds, `领域 ${area.areaId}.moduleIds`);
    for (const moduleId of area.moduleIds) {
      if (!modules.has(moduleId)) throw new WorkflowError(`领域 ${area.areaId} 引用未知模块：${moduleId}`);
      areaModules.add(moduleId);
    }
  }
  for (const areaId of expectedAreas) if (!areas.has(areaId)) throw new WorkflowError(`缺少系统检查领域：${areaId}`);

  const linkedModules = new Set();
  const currentModules = new Set();
  let currentCount = 0;
  for (const requirement of requirements.values()) {
    const label = `需求 ${requirement.requirementId}`;
    fields(requirement, ['requirementId', 'description', 'scope', 'reason', 'moduleIds'], label);
    text(requirement.description, `${label}.description`);
    text(requirement.reason, `${label}.reason`);
    if (!REQUIREMENT_SCOPES.has(requirement.scope)) throw new WorkflowError(`${label}.scope 无效`);
    ids(requirement.moduleIds, `${label}.moduleIds`, { nonEmpty: requirement.scope === 'current' });
    if (requirement.scope === 'current') currentCount += 1;
    for (const moduleId of requirement.moduleIds) {
      const module = modules.get(moduleId);
      if (!module) throw new WorkflowError(`${label} 引用未知模块：${moduleId}`);
      if (requirement.scope === 'current' && !ACTIVE_STATUSES.has(module.status)) throw new WorkflowError(`${label} 关联未就绪模块：${moduleId}`);
      linkedModules.add(moduleId);
      if (requirement.scope === 'current') currentModules.add(moduleId);
    }
  }
  // 本批实施必须有当前需求驱动，避免把全部范围标为后续仍执行任务。
  if (!currentCount) throw new WorkflowError('systemCoverage 至少需要一个 current 需求');
  const mappedUnits = new Set();
  for (const module of modules.values()) {
    if (!linkedModules.has(module.moduleId)) throw new WorkflowError(`系统模块缺少需求关联：${module.moduleId}`);
    if (ACTIVE_STATUSES.has(module.status) && !currentModules.has(module.moduleId)) throw new WorkflowError(`系统模块缺少 current 需求关联：${module.moduleId}`);
    // 本批模块必须落在至少一个实际检查领域，不能把所有领域都登记为不适用。
    if (ACTIVE_STATUSES.has(module.status) && !areaModules.has(module.moduleId)) throw new WorkflowError(`系统模块缺少检查领域关联：${module.moduleId}`);
    validateModule(repo, module, units, mappedUnits);
  }
  validateModuleDependencies(modules);
  assertReuseEvidenceSeparation(repo, coverage);
  validateImpact(repo, work, pack, modules, coverage.impact);
  for (const unitId of units.keys()) if (!mappedUnits.has(unitId)) throw new WorkflowError(`实施单元缺少系统模块关联：${unitId}`);
  return coverage;
}

/** 需求和设计只能说明计划，不能通过改名或硬链接充当已存在模块的工程证据。 */
function assertReuseEvidenceSeparation(repo, coverage) {
  /** 使用实际文件身份识别同一路径及硬链接别名。 */
  const identity = (ref) => {
    const info = statSync(repoPath(repo, ref.path).absolute, { bigint: true });
    return `${info.dev}:${info.ino}`;
  };
  const designFiles = new Set([coverage.requirementsRef, ...coverage.modules.flatMap((module) => module.designRefs)].map(identity));
  for (const module of coverage.modules.filter((entry) => entry.status === 'reuse')) {
    if (module.evidenceRefs.some((ref) => designFiles.has(identity(ref)))) throw new WorkflowError(`系统模块 ${module.moduleId} 的复用证据不能使用需求或设计文件自证`);
  }
}

/** 来源是实施输入，不能被结果、控制记录或实施单元覆盖。日常正文在实施之外原地维护。 */
export function collectSystemCoverageReferences(pack) {
  const coverage = pack?.systemCoverage;
  if (!coverage || typeof coverage !== 'object') return [];
  const values = [coverage.requirementsRef];
  if (Array.isArray(coverage.modules)) {
    for (const module of coverage.modules) {
      if (Array.isArray(module?.designRefs)) values.push(...module.designRefs);
      if (Array.isArray(module?.evidenceRefs)) values.push(...module.evidenceRefs);
    }
  }
  return values.filter((value) => typeof value?.path === 'string' && value.path.trim()).map((value) => value.path);
}
