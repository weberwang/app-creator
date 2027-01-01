import { statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from '../../../app-workflow-control/scripts/runtime/io.mjs';
import { formalLevelPath } from '../../../app-workflow-control/scripts/runtime/level-assembly.mjs';
import { productionIdentity } from '../../../app-workflow-control/scripts/runtime/production-scope.mjs';
import { requireText } from '../../../app-workflow-control/scripts/runtime/validation.mjs';

/** 状态和组的标识可能含分隔符，按二元组建立唯一索引。 */
function sampleKey(groupId, stateId) {
  return JSON.stringify([groupId, stateId]);
}

/** 显式适用状态优先，跨模块转换只在当前模块负责的端点要求采样。 */
function applicableStates(entry, states) {
  if (entry.kind === 'state') return [entry.id];
  if (entry.stateIds !== undefined && !Array.isArray(entry.stateIds)) throw new WorkflowError('V1 条目 stateIds 必须为数组 ' + entry.id);
  const direct = entry.kind === 'transition' ? [entry.fromStateId, entry.toStateId]
    : [entry.stateId, ...(entry.stateIds ?? []), ...(entry.design?.impacts ?? []).filter(row => row.kind === 'state').map(row => row.id)];
  const declared = direct.filter(id => id !== undefined);
  if (declared.length) {
    const local = declared.filter(id => states.has(id));
    if (!local.length || (entry.kind !== 'transition' && declared.length !== local.length)) {
      throw new WorkflowError('V1 条目引用了本组范围外的状态 ' + entry.kind + ':' + entry.id);
    }
    return local;
  }
  return [];
}

/** 从冻结的组、状态、组件拆解和反馈归属推导每个观测点应负责的条目，运行报告不能自选抽样范围。 */
export function moduleEntryCoverage(repo, plan, modulePlan) {
  if (!modulePlan?.entries?.length) throw new WorkflowError('V3 运行观察缺少已冻结的 V1 条目');
  const entries = new Map(modulePlan.entries.map(entry => [entry.kind + ':' + entry.id, entry]));
  const states = new Map(plan.states.map(row => [row.stateId, row.groupIds]));
  const points = [];
  for (const group of plan.groups) {
    const assigned = group.entryKeys ?? [];
    if (!Array.isArray(assigned) || new Set(assigned).size !== assigned.length || assigned.some(key => !entries.has(key))) {
      throw new WorkflowError('V2 组 ' + group.id + ' 的 entryKeys 重复或未在 V1 登记');
    }
    const ids = plan.states.filter(row => row.groupIds.includes(group.id)).map(row => row.stateId);
    for (const stateId of ids.length ? ids : [undefined]) points.push({ group, stateId, keys: [] });
  }
  const ref = plan.visualTarget?.decompositionRef;
  const components = ref ? readJson(repo, ref.path, 'V2 组件拆解').components : [];
  // 既有二维合同在没有 element 时以功能承接组件，分组规则与拆解入口保持一致。
  const displayKind = modulePlan.entries.some(entry => entry.kind === 'element') ? 'element' : 'function';
  for (const [key, entry] of entries) {
    const requiredStates = new Set(applicableStates(entry, states));
    const flowStates = new Set((modulePlan.rules?.flows ?? []).filter(flow => flow[entry.kind + 'Ids']?.includes(entry.id))
      .flatMap(flow => flow.stateIds).filter(id => states.has(id)));
    const declared = plan.groups.filter(group => group.entryKeys?.includes(key));
    const controls = entry.kind === 'element' ? (modulePlan.controls ?? []).filter(row => row.id === entry.id) : [];
    const elements = entry.kind === displayKind ? components.filter(row => row.elementIds.includes(entry.id)) : [];
    // 反馈与影响结果必须落在同一批已登记的组，不能借用无关数据组的运行结果。
    const effects = plan.groups.filter(group => group.feedbackEvents?.some(event => {
      const fn = entries.get('function:' + event.functionId);
      return fn === entry || fn?.design?.feedbackCases?.some(item => item.event === event.event && item.targets.includes(key));
    }));
    let candidates = points.filter(({ group, stateId }) => {
      if (entry.groupId !== undefined && entry.groupId !== group.id) return false;
      if (requiredStates.size && !requiredStates.has(stateId)) return false;
      // 流程中的其他状态不一定触发这个操作。按实际组缩小范围，允许独立服务只回读一次。
      if (!requiredStates.size && flowStates.size && !flowStates.has(stateId) && !(stateId === undefined && declared.includes(group))) return false;
      if (elements.length && !elements.some(row => row.groupId === group.id && row.stateIds.includes(stateId))) return false;
      if (controls.length && !controls.some(control => control.stateId === stateId)) return false;
      if (entry.assembly === 'dynamic-container' && group.id !== entry.id) return false;
      if (effects.length && entry.kind !== 'state' && !effects.includes(group)) return false;
      return true;
    });
    // 多组共享状态时，按紧凑控件或同名的正式组消歧。没有明确依据时要求 V2 标出负责组。
    if (entry.kind !== 'state' && !elements.length && !effects.length) {
      const matched = candidates.filter(({ group, stateId }) => entry.kind === 'element'
        && group.compactControls?.some(row => row.id === entry.id && row.stateId === stateId));
      if (matched.length) candidates = matched;
      else if (declared.length) candidates = candidates.filter(({ group }) => declared.includes(group));
      else if (candidates.some(({ group }) => group.id === entry.id)) candidates = candidates.filter(({ group }) => group.id === entry.id);
      else if (new Set(candidates.map(row => row.stateId)).size < candidates.length) {
        throw new WorkflowError('V2 多组无法确定 ' + key + ' 的消费归属，须在负责组填写 entryKeys');
      }
    }
    if (!candidates.length || declared.some(group => !candidates.some(row => row.group === group))
      || [...requiredStates].some(id => !candidates.some(row => row.stateId === id))
      || controls.some(control => !candidates.some(row => row.stateId === control.stateId))) {
      throw new WorkflowError('V2 生产组和状态未覆盖 V1 条目 ' + key);
    }
    for (const point of candidates) point.keys.push(key);
  }
  return new Map(points.map(({ group, stateId, keys }) => [sampleKey(group.id, stateId), keys]));
}

/** 结论、空值和待办标记都不是可复查的实际入口、操作或返回值。 */
function concrete(value, label) {
  requireText(value, label);
  if (/^(?:PASS|FAIL(?:ED)?|NOT_RUN|OK|TODO|TBD|N\/?A|通过|已通过|失败|未执行|待定|无|同上|略|<[^>]*>)[。.!！\s]*$/i.test(value.trim())) {
    throw new WorkflowError(label + ' 不能用结论或占位文字替代实测');
  }
}

/** 原始测量文件不承载任何人工或机器结论，独立专项结果仍按各自合同检查。 */
function rejectDecision(record, label) {
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || ['decision', 'userMessageRef', 'confirmedBy', 'verdict', 'status', 'passed'].some(key => Object.hasOwn(record, key))) {
    throw new WorkflowError(label + ' 不允许人工决定或自填 status、verdict 等结论');
  }
}

/** 单个原始输出可承载多组，但不能和工程输出、源码、截图或报告共享路径或硬链接。 */
function observationFile(repo, work, manifest, plan) {
  const items = manifest.items.filter(item => item.category === 'module-observations');
  const label = 'V3 module-observations 原始运行输出须为本轮独立 PASS 文件';
  if (items.length !== 1 || items[0].status !== 'PASS') throw new WorkflowError(label);
  const path = productionIdentity(repo, items[0], label);
  const key = fileIdentityKey(repo, path);
  const reserved = [work.productionGroupsRef, work.implementationPackageRef, plan.modulePlanRef, ...plan.groups.map(group => group.sourceRef)];
  if (!key.startsWith(fileIdentityKey(repo, work.evidenceRoot) + '/')
    || manifest.items.some(item => item !== items[0] && fileIdentityKey(repo, item.path) === key)
    || reserved.some(ref => ref?.path && fileIdentityKey(repo, ref.path) === key)
    || statSync(repoPath(repo, path).absolute).nlink > 1) throw new WorkflowError(label);
  return { key, raw: readJson(repo, path, 'V3 module-observations') };
}

/** 对照原始采样计算实际耗时，报告不得把超预算、缺失或未执行的观测直接标成通过。 */
function observedCoverage(repo, row, raw, group, keys) {
  const label = 'V3 ' + row.groupId + (row.stateId === undefined ? '' : '/' + row.stateId);
  rejectDecision(row, label);
  rejectDecision(raw, label + ' 原始记录');
  const { sourceRef, entryKeys, startMs, endMs, budgetMs, ...actual } = raw;
  // 实测中的界面消费者不能被声明成纯服务来规避布局、编辑器来源、控件或还原校验。
  if (!['ui', 'hud', 'world'].includes(group.kind) && ['editorSources', 'runtimeNodes', 'hudRestoration', 'controls', 'art']
    .some(field => actual[field]?.length || (actual[field] && !Array.isArray(actual[field])))) {
    throw new WorkflowError(label + ' 显示实测与生产组分类冲突，须重评生产范围');
  }
  const { outputRef, ...reported } = row;
  if (!isDeepStrictEqual(reported, actual)) throw new WorkflowError(label + ' 消费者、操作结果或专项实测与原始观测不一致');
  for (const name of ['consumer', 'action', 'result']) concrete(actual[name], label + ' ' + name);
  if (!sourceRef?.path || Object.keys(sourceRef).length !== 1 || fileIdentityKey(repo, sourceRef.path) !== fileIdentityKey(repo, group.sourceRef.path)) {
    throw new WorkflowError(label + ' 原始消费来源 sourceRef 与 V2 正式源不一致');
  }
  if (!Array.isArray(entryKeys) || entryKeys.length !== keys.length || keys.some(key => !entryKeys.includes(key))) {
    throw new WorkflowError(label + ' 原始观测 entryKeys 与冻结的 V1 条目不一致，应覆盖 ' + keys.join('、'));
  }
  const durationMs = endMs - startMs;
  if (![startMs, endMs, budgetMs].every(Number.isFinite) || startMs < 0 || durationMs <= 0 || durationMs > budgetMs) {
    throw new WorkflowError(label + ' 性能计时缺失、无效或超过 budgetMs');
  }
  const { groupId, stateId, consumer, action, result } = actual;
  // 无状态组省略字段，使内存中的体验记录与落盘 JSON 回读后的结构完全一致。
  return { groupId, ...(stateId !== undefined && { stateId }), consumer, action, result, sourceRef, entryKeys, durationMs, budgetMs };
}

/** 允许从未改动的正式生产组入口进入，文档、测试和采集日志不能充当用户实际入口。 */
function assertEntrySource(repo, work, plan, raw, historical) {
  const path = raw.entryRef?.path;
  if (!path || typeof path !== 'string' || Object.keys(raw.entryRef).length !== 1) throw new WorkflowError('V3 缺少入口交付文件 entryRef');
  const pack = readJson(repo, work.implementationPackageRef.path, '实施包');
  if (/(?:^|\/)(?:docs?|tests?|__tests__|\.workflow-control)(?:\/|$)|\.(?:md|log|meta)$|\.(?:test|spec)\.[^/]+$/i.test(path)
      || path.startsWith(work.evidenceRoot + '/')) throw new WorkflowError('V3 entryRef 必须指向真实工程入口，不能使用文档、测试或证据');
  const found = plan.groups.some(group => group.sourceRef?.path === path) || pack.executionUnits.some(unit => {
    // 正常运行入口以实测记录和实际交付交叉核对，允许在开发中调整目录。
    const result = readJson(repo, unit.resultPath, '入口实施结果');
    return result.unitId === unit.unitId && result.files.includes(path);
  });
  if (!found) throw new WorkflowError('V3 entryRef 不属于本轮实际交付或正式生产组');
  if (!historical) productionIdentity(repo, raw.entryRef, 'V3 实际体验入口');
}

/** 仅从独立实测生成 V4 的体验入口与覆盖，不信任送审摘要和运行报告中的自报结论。 */
export function assertModuleObservations(repo, work, plan, manifest, modulePlan, report, historical) {
  const { key, raw } = observationFile(repo, work, manifest, plan);
  rejectDecision(raw, 'V3 module-observations');
  if (raw.schemaVersion !== '1.0' || raw.workItemId !== work.workItemId || raw.stack !== work.stack
    || raw.objectId !== work.visual?.objectId || raw.hostId !== work.visual?.hostId
    || !isDeepStrictEqual(raw.productionGroupsRef, work.productionGroupsRef)
    || !isDeepStrictEqual(raw.implementationPackageRef, work.implementationPackageRef)) {
    throw new WorkflowError('V3 原始运行记录未绑定当前工作项、对象、宿主、生产分组和执行包');
  }
  for (const field of ['objectId', 'hostId', 'entryPoint', 'entryRef', 'unverified']) {
    if (Object.hasOwn(report, field) && !isDeepStrictEqual(report[field], raw[field])) throw new WorkflowError('V3 运行报告与原始记录不一致 ' + field);
  }
  assertEntrySource(repo, work, plan, raw, historical);
  concrete(raw.sessionId, 'V3 sessionId');
  concrete(raw.entryPoint, 'V3 entryPoint');
  if (raw.sessionId !== report.sessionId || (report.engineSessionId !== undefined && raw.sessionId !== report.engineSessionId)) {
    throw new WorkflowError('V3 原始记录与运行报告会话 sessionId 不一致');
  }
  if (!isDeepStrictEqual(raw.visualRestoration, report.visualRestoration)) throw new WorkflowError('V3 还原实测与原始观测不一致');
  const optional = new Set(['manual-experience', 'manual-visual', 'physical-device', 'external-system']);
  if (!Array.isArray(raw.unverified) || raw.unverified.some(item => !optional.delete(item))) {
    throw new WorkflowError('V3 unverified 须仅列出未验证的人工体验、视觉、真机或外部系统项目，不能跳过机器验收');
  }
  if (!Array.isArray(raw.observations) || raw.observations.length !== report.observations.length) {
    throw new WorkflowError('V3 原始运行记录 observations 须逐组逐态匹配运行报告');
  }
  const expected = moduleEntryCoverage(repo, plan, modulePlan);
  const groups = new Map(plan.groups.map(group => [group.id, group]));
  const attachments = new Set(manifest.items.filter(item => item?.path).map(item => fileIdentityKey(repo, item.path)));
  const samples = new Map(raw.observations.map(row => [sampleKey(row?.groupId, row?.stateId), row]));
  for (const group of groups.values()) {
    const source = formalLevelPath(repo, group.sourceRef.path, 'V3 ' + group.id + ' 实际工程来源');
    if (attachments.has(fileIdentityKey(repo, source))) throw new WorkflowError('V3 正式源不得使用验收附件 ' + group.id);
    if (!historical) productionIdentity(repo, group.sourceRef, 'V3 ' + group.id + ' 实际工程来源');
  }
  const coverage = [];
  for (const row of report.observations) {
    const id = sampleKey(row.groupId, row.stateId);
    if (fileIdentityKey(repo, row.outputRef.path) !== key) throw new WorkflowError('V3 运行输出须绑定独立 PASS 的 module-observations');
    coverage.push(observedCoverage(repo, row, samples.get(id), groups.get(row.groupId), expected.get(id)));
  }
  return { sessionId: raw.sessionId, entryRef: raw.entryRef, entryPoint: raw.entryPoint, coverage, unverified: raw.unverified };
}
