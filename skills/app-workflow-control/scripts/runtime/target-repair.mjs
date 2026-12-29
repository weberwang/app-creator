import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { needsVisualTarget, readTargetJson, readTargetSteps, requireEqual, targetDirectory, TARGET_STEPS } from './target-records.mjs';
import { readTargetReview, requireDesignApproval } from './target-review.mjs';

/** 只回到最早出错的环节。重测也是重拆，但需要先在原图上另签一份测量依据。 */
const steps = new Map([
  ['measurement', 'remeasure'], ['layout', 'layout'], ['assets', 'assets'], ['preview', 'preview'],
  ['implementation', 'V3'], ['capture', 'V3'], ['design', 'brief'],
]);

/** 只有同稿重做 V2 下游步骤时才限制最早可写位置。新稿和纯工程修复各走原有入口。 */
export function repairStep(work) {
  const step = steps.get(work.moduleRevision?.repairCause);
  if (step === 'remeasure') return 'layout';
  if (['layout', 'assets', 'preview'].includes(step)) return step;
}

/** 原基准仍挂在同稿上时先提示重测，避免按旧测量派发新的拆解任务。 */
export function needsRemeasure(repo, work, design) {
  if (work.moduleRevision?.repairCause !== 'measurement') return false;
  const original = readTargetJson(repo, work.moduleRevision.previousGroupsRef, '重测前分组');
  return isDeepStrictEqual(design.measurementsRef, original.visualTarget.measurementsRef);
}

/** 预览、锁内提交和归档复核共享同一分流，避免补填结论时改变根因或扩大到新需求。 */
export function repairPlan(work, spec = {}) {
  const { repairCause, scope } = spec;
  if (repairCause === undefined) return;
  const nextStep = steps.get(repairCause);
  if (!nextStep) throw new WorkflowError('repairCause 须为 ' + [...steps.keys()].join('、'));
  const expected = nextStep === 'V3' ? 'implementation' : 'production';
  if (scope !== undefined && scope !== expected) throw new WorkflowError('scope 与 repairCause 的返修环节不一致');
  if (spec.changes !== undefined || spec.refreshPlan !== undefined || spec.newModule !== undefined) {
    throw new WorkflowError('repairCause 仅用于已有组的局部修订，新增需求或改方案须分开评估');
  }
  const state = work.globalState;
  const stage = work.visual?.stage;
  const eligible = (stage === 'V3' && ['PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING'].includes(state))
    || (stage === 'V4' && ['VALIDATING', 'PASSED', 'COMPLETE'].includes(state));
  if (!eligible || !needsVisualTarget(work) || work.stageId !== 'scene-production' || work.workflowMode === 'light'
      || !work.productionGroupsRef || !work.visual.targetProgressRef || !targetDirectory(work)) {
    throw new WorkflowError('repairCause 仅用于已冻结二维视觉目标的正式 V3、V4 或已验收模块');
  }
  return { repairCause, scope: expected, nextStep };
}

/** 原批准不能由新票替换，任何下游返修都必须从原 V2.5 冻结链取回前一步收据。 */
export function rewindTarget(repo, work, revision) {
  const first = repairStep({ moduleRevision: revision });
  if (!first) return;
  const original = readTargetSteps(repo, work);
  requireEqual(original.freeze?.result.productionGroupsRef, revision.previousGroupsRef, '返修前的 V2.5 正式分组');
  const index = TARGET_STEPS.indexOf(first);
  for (const key of TARGET_STEPS.slice(index)) {
    (work.invalidatedRefs ??= []).push({ path: original[key].ref.path, state: 'V2' });
    // 正式分组由模块统一归档，人工批准则是本轮必须保留的唯一上游依据。
    for (const [name, ref] of Object.entries(original[key].result)) {
      if (ref?.path && !['designDecisionRef', 'productionGroupsRef'].includes(name)) {
        work.invalidatedRefs.push({ path: ref.path, state: 'V2' });
      }
    }
  }
  work.visual.targetProgressRef = original[TARGET_STEPS[index - 1]].ref;
}

/** 只接受同图、多次顺序修正的测量记录，不能换简报、交稿来源、差异图或原始映射。 */
function checkMeasurements(repo, original, current, before, work) {
  const { measurementsRef: source, ...design } = original.result;
  const { measurementsRef, ...updated } = current.master.result;
  requireEqual(updated, design, '同稿重测的设计来源');
  if (isDeepStrictEqual(current.master.ref, original.ref)) {
    if (current.layout) throw new WorkflowError('测量返修须在重新拆解前执行 remeasure');
    return;
  }
  if (!source || !measurementsRef || current.master.revision <= before.revision + 1 || isDeepStrictEqual(source, measurementsRef)) {
    throw new WorkflowError('同稿重测缺少本轮新测量依据');
  }
  let ref = measurementsRef;
  // 每次重测均会推进工作项轮次，用实际可用轮次限制回溯长度，避免循环引用或跨轮借用。
  for (let i = before.revision + 1; i < work.revision; i++) {
    const row = readTargetJson(repo, ref, '同稿重测依据');
    if (isDeepStrictEqual(row.previousRef, source)) return;
    if (!row.previousRef) break;
    ref = row.previousRef;
  }
  throw new WorkflowError('同稿重测未接续返修前测量依据');
}

/** 新步骤必须晚于本次退回。仅校验工作项链头不足以防止从新收据串回已撤销的旧拆解。 */
function verifyRetainedTarget(repo, work, before, impact) {
  const first = repairStep({ moduleRevision: impact });
  const original = readTargetSteps(repo, before);
  const current = readTargetSteps(repo, work);
  requireEqual(original.freeze?.result.productionGroupsRef, impact.previousGroupsRef, '原 V2.5 正式分组');
  requireEqual(targetDirectory(work), targetDirectory(before), '同稿返修的原审阅目录');
  requireEqual(current.brief?.ref, original.brief.ref, '同稿返修的简报');
  if (!current.master) throw new WorkflowError('同稿返修缺少原设计稿');
  if (impact.repairCause === 'measurement') checkMeasurements(repo, original.master, current, before, work);
  else requireEqual(current.master.ref, original.master.ref, '同稿返修的设计稿');
  const { briefRef } = current.brief.result;
  const brief = readTargetJson(repo, briefRef, '同稿返修的原简报');
  const review = readTargetReview(repo, work, brief, briefRef, current.master.result);
  const decision = requireDesignApproval(review);
  requireEqual(decision, original.layout.result.designDecisionRef, '同稿返修的原批准');
  if (current.layout) requireEqual(current.layout.result.designDecisionRef, decision, '重拆所用原批准');
  const index = TARGET_STEPS.indexOf(first);
  for (const step of TARGET_STEPS.slice(2, index)) {
    requireEqual(current[step]?.ref, original[step].ref, '同稿返修保留的 ' + step);
  }
  for (const step of TARGET_STEPS.slice(index)) {
    const receipt = current[step];
    if (!receipt) continue;
    // 每次实际重制都分配独立输出目录，不能以新收据重新挂上旧拆解或旧清单。
    const directory = receipt.ref.path.slice(0, -'step.json'.length);
    if (receipt.revision <= before.revision + 1 || !receipt.ref.path.endsWith('/step.json')
        || Object.entries(receipt.result).some(([name, ref]) =>
          name !== 'designDecisionRef' && ref?.path && !ref.path.startsWith(directory))) {
      throw new WorkflowError('同稿返修不能沿用已失效的 ' + step + ' 收据');
    }
  }
}

/** 校验当前修订及实际归档的绑定。实施或采集返修不得改变已冻结的整条 V2 链。 */
export function verifyRepair(repo, work, archive) {
  const { work: before, impact, preview } = archive;
  const route = repairPlan(before, impact);
  if (!route) return;
  const event = work.transitionHistory?.findLast(row => row.revision === before.revision + 1);
  requireEqual(event?.repairRef, work.moduleRevision.archiveRef, '返修历史归档');
  for (const key of ['repairCause', 'scope', 'nextStep']) requireEqual(preview[key], route[key], '返修根因与去向');
  if (impact.scope === 'implementation') {
    requireEqual(work.visual.targetProgressRef, before.visual.targetProgressRef, '实施返修的 V2 冻结链');
  } else if (impact.repairCause !== 'design') verifyRetainedTarget(repo, work, before, impact);
}

/** 沿历史事件回读不可变归档，原因说明和返修环节都不采信展示层临时输入。 */
function readRepair(repo, work, event) {
  const archive = readTargetJson(repo, event.repairRef, '返修归档');
  const { work: before, impact } = archive;
  if (!before || !steps.has(impact?.repairCause) || before.workItemId !== work.workItemId
      || before.projectId !== work.projectId || before.stack !== work.stack || before.visual?.objectId !== work.visual?.objectId
      || before.revision + 1 !== event.revision || event.revision > work.revision
      || event.repairRef.path !== before.evidenceRoot + '/revision-' + event.revision + '.json'
      || archive.preview?.basisVersion !== impact.assessment?.basisVersion) {
    throw new WorkflowError('返修历史未绑定本模块的实际修订');
  }
  return archive;
}

/** 每次修订都会替换 moduleRevision；从事件归档保留历次纠偏原因，供交付审阅追溯。 */
export function repairHistory(repo, work) {
  return (work.transitionHistory ?? []).filter(event => event.repairRef).map(event => {
    const { impact } = readRepair(repo, work, event);
    return { cause: impact.repairCause, reason: impact.reason, revision: event.revision };
  });
}

/** 后续工程修订可能已替换当前影响评估。只承认同一 V2 目录、同一已确认稿的最近一次纠偏。 */
export function repairedOrigin(repo, work) {
  if (repairStep(work)) return work.moduleRevision;
  if (!work.visual?.targetProgressRef) return;
  for (let i = (work.transitionHistory?.length ?? 0) - 1; i >= 0; i--) {
    const event = work.transitionHistory[i];
    if (!event.repairRef) continue;
    const { work: before, impact } = readRepair(repo, work, event);
    if (targetDirectory(before) !== targetDirectory(work) || impact.repairCause === 'design') return;
    if (!repairStep({ moduleRevision: impact })) continue;
    verifyRetainedTarget(repo, work, before, impact);
    return impact;
  }
}

/** 原样复用只有在确有同稿纠错归档时，才按已确认内容与修正后的几何分别复核。 */
export function isRepairedTarget(repo, work) {
  return Boolean(repairedOrigin(repo, work));
}

/** 排版纠错允许重新选取实际字库和字号；文案、颜色、组、原稿状态及材质等设计约束保留。 */
function componentContent({ bounds, referenceBounds, visibleBounds, production, text, ...component }) {
  if (text) {
    // 原稿中已知的排版属性由独立标注再次核对，允许修正字面相对底板的位置和字距。
    const { fontFamily, fontRef, fontSize, baseline, lineHeight, letterSpacing, ...content } = text;
    component.text = content;
  }
  if (production) {
    const { width, height, ...art } = production;
    component.production = art;
  }
  return component;
}

/** 源码可原地更新，几何可产生新的相邻关系，独立素材可重制。可见内容和状态组合必须保留。 */
function groupContent({ groups, states, gameStyle, overlay }) {
  return { states, gameStyle, overlay, groups: groups.map(({ sourceRef, layoutPeers, compactControls, art, ...group }) => ({
    ...group, source: sourceRef?.path, art: art?.map(({ assetRef, ...item }) => item),
  })) };
}

/** 提交拆解、入库及后续回读使用相同的同稿约束，不能借测量或素材修复改变显示设计。 */
export function assertRepairContent(repo, work, components, data) {
  const revision = repairedOrigin(repo, work);
  if (!revision) return;
  const before = readTargetJson(repo, revision.previousGroupsRef, '同稿返修前分组');
  const old = readTargetJson(repo, before.visualTarget.decompositionRef, '同稿返修前组件');
  /** 无绘制容器允许按新父链重新拆分，可见组件必须继续一一对应。 */
  const visible = rows => rows.filter(item => item.role !== 'container').map(componentContent);
  if (!isDeepStrictEqual(visible(components), visible(old.components))
      || (data && !isDeepStrictEqual(groupContent(data), groupContent(before)))) {
    throw new WorkflowError('同稿纠错不可变更组件内容、要素、样式或生产组，设计变化请按 design 重新出稿确认');
  }
}
