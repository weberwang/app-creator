import { readProductionDefinition } from './production-scope.mjs';
import { assertDisplayResponsibilities } from './display-responsibility.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { isDeepStrictEqual } from 'node:util';
import { readJson, WorkflowError } from './io.mjs';

/** 只记录决定适用范围的业务事实。标题、说明和展示顺序可以原地修改。 */
function pick(value, keys) {
  return Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
}

/** 集合按稳定标识排序，流程内部的执行顺序仍按原方案保留。 */
function listed(rows, keys) {
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) throw new WorkflowError('生产范围中的条目必须是数组');
  return rows.map(row => typeof row === 'string' ? row : pick(row, keys))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
}

/** 当前工作项和批次共同确定对象，不能用另一个宿主的同名组承接授权。 */
function identity(work) {
  return { ...pick(work, ['projectId', 'stack', 'workItemId', 'workItemType', 'productionBatchId', 'gameMount']),
    ...pick(work.visual, ['objectId', 'hostId', 'layerType', 'designRoute', 'levelAssemblyRequired']) };
}

/** 从总范围单独提取本批实际涉及的对象和状态。后续追加其他批次不应撤销本批结论。 */
function batchFacts(repo, work) {
  if (!work.productionScopeRef) return {};
  const { scope } = readProductionDefinition(repo, work, work.productionScopeRef.path);
  const batch = scope.batches?.find(row => row.batchId === work.productionBatchId);
  if (!batch) throw new WorkflowError('V1 缺少当前批次的生产范围');
  const steps = scope.steps?.filter(row => batch.stepIds?.includes(row.stepId));
  const transitions = scope.transitions?.filter(row => batch.transitionIds?.includes(row.transitionId));
  const stateIds = new Set([...(steps ?? []).flatMap(row => row.stateIds),
    ...(transitions ?? []).flatMap(row => [row.fromStateId, row.toStateId])]);
  return {
    path: work.productionScopeRef.path, ...pick(scope, ['scopeId']),
    batch: pick(batch, ['batchId', 'objectIds', 'stepIds', 'transitionIds', 'pathIds', 'dependsOn', 'contentIds', 'levelContent', 'contentPlan', 'collections']),
    objects: listed(scope.objects?.filter(row => batch.objectIds.includes(row.objectId)), ['objectId', 'workItemType', 'hostId', 'layerType', 'targetIds']),
    states: listed(scope.states?.filter(row => stateIds.has(row.stateId)), ['stateId', 'objectId', 'regionIds']),
    steps: listed(steps, ['stepId', 'objectIds', 'stateIds', 'caseId', 'precondition', 'action', 'expectedResult']),
    transitions: listed(transitions, ['transitionId', 'fromStateId', 'toStateId', 'caseId', 'trigger', 'expectedResult']),
    paths: listed(scope.paths?.filter(row => row.stepIds.some(id => batch.stepIds.includes(id))), ['pathId', 'stepIds', 'caseId']),
  };
}

/** 首次展示、确认和正式冻结均从工作项的原件推导，不采信卡片传入的检查清单。 */
export function planFacts(repo, work, plan) {
  const ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
  if (!ref) return;
  plan ??= readJson(repo, ref.path, 'V1 模块方案');
  const entries = (plan.entries ?? []).map(entry => ({
    ...pick(entry, ['kind', 'id', 'requirementId', 'command', 'acceptance', 'objectId', 'stateId', 'stateIds', 'assembly',
      'fromStateId', 'toStateId', 'controlIds', 'assetIds', 'groupId', 'inputTargetIds', 'displayRole']),
    ...(entry.displayRole !== undefined && pick(entry, ['control'])),
    impacts: listed(entry.design?.impacts, ['kind', 'id']),
    feedback: listed(entry.design?.feedbackCases, ['event', 'mode', 'targets', 'source', 'checks']),
  })).sort((a, b) => (a.kind + ':' + a.id).localeCompare(b.kind + ':' + b.id, 'en'));
  return { ...identity(work), path: ref.path, entries, production: batchFacts(repo, work),
    ...(work.visual?.hud && { hudScope: [...work.visual.hud.scopeIds].sort() }),
    analysis: listed(plan.productionAnalysis, ['functionIds']),
    entities: listed(plan.dataLayer?.records, ['id', 'entityId', 'owner', 'functionIds', 'fields']),
    dependencies: listed(plan.dependencies, ['id', 'objectId', 'workItemRef']),
    upstream: listed(work.productionDependencies, ['batchId', 'workItemRef']),
    sources: listed(work.visual?.functionDependencies, ['caseId', 'workItemRef', 'evidenceRef']),
    inputs: listed(plan.inputTargets, ['id', 'primary', 'platform']),
    controls: listed(plan.controls, ['id', 'stateId', 'placementId', 'interactive', 'semantic']),
    placements: listed(plan.placements, ['id', 'functionId', 'format']),
    assets: listed(plan.artDirection, ['assetId', 'category', 'source', 'groupId', 'stateIds', 'impact']),
    flows: listed(plan.rules?.flows, ['id', 'functionIds', 'stepIds', 'initialStateIds', 'stateIds', 'transitionIds']),
    combinations: listed(plan.rules?.combinations, ['id', 'functionIds', 'stateIds']),
  };
}

/** 不让业务代码组、豁免文字或一个已交付组遮蔽另一组真实存在的显示和资源责任。 */
export function assertGroupCapabilities(work, plan, data, repo) {
  capabilityFacts(work, data, repo);
  assertDisplayResponsibilities(work, plan, data.groups);
  const visible = new Set(['ui', 'hud', 'world']);
  const displays = new Set();
  const requiredAssets = new Set();
  for (const group of data.groups) {
    const display = visible.has(group.kind);
    if (display) for (const state of group.stateIds) displays.add(state);
    if (!display && (group.hudRestoration !== undefined || group.dynamic !== undefined ||
      group.inputTargets?.length || group.controls?.length || group.art?.length || group.assembly)) {
      throw new WorkflowError('V2 显示对象错误分类，须按实际用途登记 ' + group.id);
    }
    if (group.hudRestoration && group.kind !== 'hud') throw new WorkflowError('V2 HUD 还原证据错绑 ' + group.id);
    if (group.uiRestoration && group.kind !== 'ui') throw new WorkflowError('V2 UI 还原证据错绑 ' + group.id);
    if (group.kind === 'asset' || group.art?.some(row => row.kind === 'asset')) requiredAssets.add(group.id);
    if (group.entryKeys !== undefined && (!Array.isArray(group.entryKeys) || !group.entryKeys.length
      || new Set(group.entryKeys).size !== group.entryKeys.length
      || group.entryKeys.some(key => !plan.entries.some(entry => entry.kind + ':' + entry.id === key)))) {
      throw new WorkflowError('V2 生产组的 entryKeys 必须逐项指向当前 V1 条目 ' + group.id);
    }
  }
  if (!work.visual && (plan.entries.some(row => row.kind === 'element') || plan.inputTargets?.length
    || data.overlay || data.visualTarget?.masterRef || data.groups.some(group => visible.has(group.kind)))) {
    throw new WorkflowError('V1 实际存在显示对象，不能由无显示声明豁免');
  }
  if (data.noAssetsReason !== undefined && (requiredAssets.size || data.productionEvidence?.length)) {
    throw new WorkflowError('V2 不能用模块无素材声明豁免实际资源组 ' + [...requiredAssets].join('、'));
  }
  // 双向分组只能证明登记表内部一致；每个可见状态仍须有实际显示消费者。
  if (work.visual) for (const row of plan.entries) {
    if (row.kind === 'state' && !displays.has(row.id)) throw new WorkflowError('V2 状态缺少显示生产组 ' + row.id);
  }
}

/** 对照独立拆解、布局、制作任务和导入记录，逐个保留对象与消费关系，不能只冻结这些文件的路径。 */
function componentFacts(repo, data) {
  const target = data.visualTarget;
  if (!target?.decompositionRef) return {};
  const { components } = readJson(repo, target.decompositionRef.path, 'V2 组件拆解');
  const { nodes } = readJson(repo, target.layoutRef.path, 'V2 布局');
  const { tasks } = readJson(repo, target.tasksRef.path, 'V2 制作任务');
  const { assets } = readJson(repo, target.manifestRef.path, 'V2 资源清单');
  const groups = new Map(data.groups.map(group => [group.id, group]));
  for (const component of components) {
    const consumer = groups.get(component.groupId);
    if (!['ui', 'hud', 'world'].includes(consumer?.kind)
      || !component.stateIds?.length || component.stateIds.some(state => !consumer.stateIds.includes(state))) {
      throw new WorkflowError('V2 拆解对象缺少对应状态的显示消费者 ' + component.id);
    }
  }
  return {
    components: listed(components, ['id', 'role', 'groupId', 'elementIds', 'stateIds', 'referenceStateId', 'artTarget', 'parentId']),
    nodes: listed(nodes, ['id', 'parentId', 'stateIds', 'role', 'groupId']),
    tasks: listed(tasks, ['componentId', 'groupId', 'stateIds', 'artTarget', 'masterRef']),
    imports: listed(assets, ['componentId', 'assetRef', 'recordRef']),
  };
}

/** 每个对象分别判定平面布局、空间制作和资源导入。豁免仅是核对已推导结论的请求，不改变检查集合。 */
function capabilityFacts(work, data, repo) {
  const basisRef = work.visual?.modulePlanRef ?? work.modulePlanRef;
  if (data.exemptions !== undefined) throw new WorkflowError('V2 不接受模块级豁免，须逐对象核对具体检查项');
  const assetGroups = new Set(data.groups.filter(group => group.kind === 'asset').map(group => group.id));
  // 报告的登记条目只有路径，消费者必须来自文件原件。
  const imported = new Set((data.productionEvidence ?? []).flatMap(ref =>
    readJson(repo, ref.path, 'V2 导入原件').groupIds ?? []));
  return data.groups.map(group => {
    const display = ['ui', 'hud', 'world'].includes(group.kind);
    const space = group.kind === 'world' && work.visual?.designRoute === 'world-3d';
    const resource = assetGroups.has(group.id) || imported.has(group.id) || group.dependsOn.some(id => assetGroups.has(id))
      || Boolean(group.art?.some(row => row.kind === 'asset'));
    const checks = { 'display.layout': display && !space, 'display.space': space, 'resource.import': resource, 'runtime.observe': true };
    if (group.exemptions !== undefined) {
      const seen = new Set();
      if (!Array.isArray(group.exemptions) || !group.exemptions.length) throw new WorkflowError('豁免缺少检查项 ' + group.id);
      for (const item of group.exemptions) {
        const key = item?.capability + '.' + item?.check;
        if (!item || item.objectId !== group.id || !Object.hasOwn(checks, key) || checks[key] || seen.has(key)
          || typeof item.reason !== 'string' || !item.reason.trim() || !basisRef?.path || item.basisRef?.path !== basisRef.path) {
          throw new WorkflowError('V2 豁免与对象能力、适用范围或 V1 依据不符 ' + group.id + '/' + key);
        }
        seen.add(key);
      }
    }
    return { id: group.id, checks, basisRef };
  }).sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/** 原件与收据可在同一位置持续维护，不能据此撤掉已经冻结的分组、消费关系或专项制作步骤。 */
export function groupFacts(repo, work, data) {
  const groups = data.groups.map(group => ({
    ...pick(group, ['id', 'kind', 'sourceRef', 'assembly', 'objectId', 'hostId', 'dynamic', 'sceneIds', 'targetIds', 'compactControls', 'hudRestoration', 'uiRestoration']),
    states: [...group.stateIds].sort(), dependencies: [...group.dependsOn].sort(),
    entries: [...group.entryKeys ?? []].sort(), inputs: [...group.inputTargets ?? []].sort(),
    art: listed(group.art, ['target', 'kind', 'assetRef']),
    events: listed(group.feedbackEvents, ['event', 'functionId', 'channels', 'level']),
    variants: listed(group.variants, ['stateId']),
  })).sort((a, b) => a.id.localeCompare(b.id, 'en'));
  return { ...identity(work), path: work.productionGroupsRef.path, groups, ...componentFacts(repo, data), capabilities: capabilityFacts(work, data, repo),
    assets: listed(data.productionEvidence, ['category', 'path']),
    visual: pick(data.visualTarget, ['mode', 'scope', 'stateId', 'masterRef', 'decompositionRef', 'layoutRef', 'tasksRef',
      'manifestRef', 'assembledPreviewRef', 'previewStepRef', 'basisRef']),
    targets: listed(work.visual?.targets, ['targetId', 'scopeIds', 'stateId', 'referenceTarget']),
    hud: listed(work.visual?.hud?.targets, ['targetId', 'scopeIds', 'stateId', 'referenceTarget']),
  };
}

/** 预览和自动推进使用同一组跨阶段约束，未到达的阶段不要求提前产出。 */
export function diagnoseProductionIntegrity(repo, work) {
  const issues = [];
  const phase = work.visual?.stage ?? work.moduleStage;
  const history = work.transitionHistory ?? [];
  const objectId = work.visual?.objectId ?? work.workItemId;
  /** 诊断保留涉及的具体来源，便于只补缺失的范围。 */
  function problem(stage, check, message, ...paths) {
    issues.push({ stage, objectId, check, message, paths: [...new Set(paths.filter(Boolean))] });
  }
  if (isDesignProposal(work) || !['V2', 'V3', 'V4'].includes(phase)) {
    if ((!phase || isDesignProposal(work)) && history.some(row => row.productionArchiveRef)) {
      problem('V1', 'identity', '已进入生产的工作项不能删除阶段或改为轻量任务');
    }
    return issues;
  }
  // 缺少历史快照时仍从现存原件指出可定位的职责缺口，避免只有一条泛化的迁移错误。
  if (work.visual?.modulePlanRef?.path) {
    const ref = work.visual.modulePlanRef.path;
    try {
      const plan = readJson(repo, ref, 'V1 模块方案');
      assertDisplayResponsibilities(work, plan);
      if (phase !== 'V2' && work.productionGroupsRef?.path) {
        const groups = work.productionGroupsRef.path;
        try { assertDisplayResponsibilities(work, plan, readJson(repo, groups, 'V2 生产分组').groups); }
        catch (error) { problem('V2', 'display', error.message, ref, groups); }
      }
    } catch (error) { problem('V1', 'display', error.message, ref); }
  }
  for (const stage of phase === 'V2' ? ['V1'] : ['V1', 'V2']) {
    const next = stage === 'V1' ? 'V2' : 'V3';
    const event = history.findLast(row => row.from?.endsWith('/' + stage) && row.to?.endsWith('/' + next));
    const archive = event?.productionArchiveRef?.path;
    const ref = stage === 'V1' ? work.visual?.modulePlanRef ?? work.modulePlanRef : work.productionGroupsRef;
    try {
      if (!archive || !ref?.path) throw new WorkflowError(stage + ' 缺少可核实的生产范围或原件，请先评估影响并补齐依据');
      const snapshot = readJson(repo, archive, stage + ' 生产归档');
      if (archive !== snapshot.evidenceRoot + '/archive-' + stage + '-' + event.revision + '.json'
        || (stage === 'V2' && work.visual && work.visual.versionDesignSnapshotRef?.path !== archive)
        || (stage === 'V1' && !isDeepStrictEqual(snapshot.moduleIncrementRef ?? snapshot.modulePlanDecisionRef,
          work.moduleIncrementRef ?? work.modulePlanDecisionRef))
        || snapshot.workItemId !== work.workItemId || snapshot.revision + 1 !== event.revision
        || snapshot.visualStage !== stage || !snapshot.productionFacts) throw new WorkflowError(stage + ' 生产范围归档错绑或缺失');
      const data = readJson(repo, ref.path, stage + ' 当前生产范围');
      const facts = stage === 'V1' ? planFacts(repo, work, data) : groupFacts(repo, work, data);
      const original = snapshot.productionFacts;
      if (isDeepStrictEqual(original, facts)) continue;
      for (const field of new Set([...Object.keys(original), ...Object.keys(facts)])) {
        if (isDeepStrictEqual(original[field], facts[field])) continue;
        const diff = Array.isArray(original[field]) ? [...original[field], ...(facts[field] ?? [])].filter(row =>
          !original[field].some(old => isDeepStrictEqual(old, row)) || !facts[field]?.some(now => isDeepStrictEqual(now, row))) : [];
        // 版本范围是分层结构。即使删掉整项，也须从归档指出具体对象、步骤和状态。
        if (field === 'production') {
          for (const name of ['objects', 'states', 'steps', 'transitions', 'paths']) {
            const left = original.production?.[name] ?? [], right = facts.production?.[name] ?? [];
            for (const item of [...left, ...right]) {
              if (!left.some(row => isDeepStrictEqual(row, item)) || !right.some(row => isDeepStrictEqual(row, item))) {
                diff.push(item.stateId ?? item.objectId ?? item.stepId ?? item.transitionId ?? item.pathId);
              }
            }
          }
        }
        const ids = [...new Set(diff.map(row => row?.id ?? row?.targetId ?? row?.assetId ?? row?.componentId ?? row?.path ?? row?.caseId ?? row)
          .filter(id => typeof id === 'string'))];
        problem(stage, field, stage + ' 已冻结的 ' + field + ' 范围变化，须重新评估影响 ' + ids.join('、'), archive, ref.path);
        issues.at(-1).ids = ids;
      }
    } catch (error) { problem(stage, 'scope', error.message, archive, ref?.path); }
  }
  return issues;
}

/** 阻断实际放行，不修改用户决定、历史记录或当前进度。 */
export function assertProductionIntegrity(repo, work) {
  const issues = diagnoseProductionIntegrity(repo, work);
  if (issues.length) throw new WorkflowError(issues.map(row => row.message).join('；'), 'PRODUCTION_INCOMPLETE');
}
