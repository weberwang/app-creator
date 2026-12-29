import { readMeasurements } from './target-measurements.mjs';
import { checkWorldHudFidelity } from './target-hud.mjs';
import { bindTargetFonts } from './target-assets.mjs';
import { runtimeSamples, fidelityChecks, assertFidelity } from './target-fidelity.mjs';
import { repairHistory } from './target-repair.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { assertVisualTarget } from './target-gate.mjs';
import { verifiedMasterPng } from './target-design-size.mjs';
import { validateRuntimeLayout } from './target-layout.mjs';
import { validateDialogObservations } from './dialog-backdrop.mjs';
import { validateBackgroundObservations } from './target-background.mjs';
import { validateSliceObservations } from './target-nine-slice.mjs';
import { assertRewardIcons } from './control-design.mjs';
import { needsVisualTarget, readTargetJson, requireEqual, targetFileKey, targetPng } from './target-records.mjs';

/** 只提取当前清单内的独立运行输出，不允许把源图、预览或调试附件当成实际画面。 */
function captureRef(repo, work, manifest, target, restoration) {
  const ref = restoration.runtimeImageRef;
  const capture = manifest.items.filter(item => item.category === 'runtime-capture' && item.status === 'PASS');
  const path = repoPath(repo, ref?.path, 'V3 实际运行画面').relative;
  const root = repoPath(repo, work.evidenceRoot).relative;
  if (capture.length !== 1 || capture[0].path !== path || !path.startsWith(root + '/')) {
    throw new WorkflowError('V3 实际运行画面须在本轮证据目录独立登记一份 runtime-capture PASS');
  }
  targetPng(repo, ref, 'V3 实际运行画面', target.viewport);
  const { states } = readTargetJson(repo, target.statePreviewsRef, 'V2.4 状态局部对照');
  const reserved = [target.masterRef, target.assembledPreviewRef, target.annotationRef,
    ...states.flatMap(({ sourceRef, materialRef, assembledRef }) => [sourceRef, materialRef, assembledRef]),
    ...target.variants.map(variant => variant.imageRef), ...(target.backgroundPreviews ?? []).map(row => row.imageRef),
    ...(target.backgroundLayerPreviews ?? []).map(row => row.imageRef)];
  const captureKey = targetFileKey(repo, ref);
  if (reserved.some(source => targetFileKey(repo, source) === captureKey)) throw new WorkflowError('运行画面不得引用主稿、差异稿或组合预览');
  return { runtimeImageRef: ref, states };
}

/** 同一个文件只取一次。栏位标识独立，避免没有文字的状态共用成图时切换按钮互相干扰。 */
function localComparisons(states, target) {
  const ids = new Map([[target.masterRef.path, 'master'], [target.assembledPreviewRef.path, 'assembled']]);
  return states.map(({ stateId, bounds, sourceRef, materialRef, assembledRef, components }, index) => {
    const viewport = { width: bounds.width, height: bounds.height };
    /** 客户端只持有固定编号，文件引用和读取尺寸留在已核验的服务端数据中。 */
    function view(kind, label, image) {
      const id = 'state-' + index + '-' + kind;
      if (!ids.has(image.path)) ids.set(image.path, id);
      return { id, label, image, viewport, itemId: ids.get(image.path) };
    }
    return { stateId, components, viewport, views: [
      view('source', '原稿局部', sourceRef), view('material', '正式素材（无字）', materialRef),
      view('assembled', '组合预览', assembledRef),
    ] };
  });
}

/** 只核对运行证据与实测几何。最终美术效果、偏差取舍和体验由用户在 V4 确认。 */
export function assertVisualRestoration(repo, work, plan, manifest, report) {
  if (work.visual?.designRoute === 'world-3d') return checkWorldHudFidelity(repo, work, plan, report.observations);
  if (!needsVisualTarget(work)) return;
  const target = plan.visualTarget;
  const restoration = report?.visualRestoration;
  if (!target || !restoration || restoration.source !== 'runtime-capture') {
    throw new WorkflowError('V3 module-runtime 缺少实际运行的 visualRestoration，请先完成 V2 视觉生产');
  }
  for (const field of ['stateId', 'masterRef', 'assembledPreviewRef', 'layoutRef', 'viewport', 'safeArea']) {
    requireEqual(restoration[field], target[field], 'V3 视觉还原 ' + field);
  }
  const { components } = readTargetJson(repo, target.decompositionRef, 'V2 拆解');
  const { nodes } = readTargetJson(repo, target.layoutRef, 'V2 布局');
  const { viewport, safeArea, stateId } = target;
  const { runtimeImageRef, states } = captureRef(repo, work, manifest, target, restoration);
  const captureKey = targetFileKey(repo, runtimeImageRef);
  const observations = new Map(report.observations.map(row => [JSON.stringify([row.groupId, row.stateId]), row]));
  const visibleArt = new Set();
  // 每个可见状态核对本组实际消费者，其他状态出现过该资源不能替代本状态的使用记录。
  for (const component of components) {
    if (!component.artTarget) continue;
    for (const id of component.stateIds) {
      visibleArt.add(JSON.stringify([component.groupId, id, component.artTarget]));
      const row = observations.get(JSON.stringify([component.groupId, id]));
      const actual = row?.art?.find(entry => entry.target === component.artTarget);
      const source = plan.groups.find(group => group.id === component.groupId)?.art?.find(entry => entry.target === component.artTarget);
      if (!source || !actual) throw new WorkflowError('V3 缺少对应状态的美术消费记录 ' + component.id + '/' + id);
      requireEqual(actual, source, 'V3 组件实际消费 ' + component.id);
      if (source.assetRef && targetFileKey(repo, source.assetRef) === captureKey) throw new WorkflowError('不能用素材原图代替运行画面');
    }
  }
  // 同一美术目标可能被多个节点共用。汇总全部使用状态后，再排除切换状态时残留的旧前景。
  for (const { groupId, stateId, art, controls } of report.observations) {
    // 有多个显示组时，控件的运行观察必须来自本状态实际承载该要素的组。
    if (controls !== undefined && !Array.isArray(controls)) throw new WorkflowError('V3 显示组 ' + groupId + ' 的 controls 须为数组');
    for (const control of controls ?? []) {
      if (!components.some(item => item.groupId === groupId && item.stateIds.includes(stateId) && item.elementIds.includes(control?.id))) {
        throw new WorkflowError('V3 控件 ' + (control?.id ?? '缺失') + ' 实际位于 ' + groupId + '/' + stateId + '，期望与 V2.2 拆解中的组件组和状态一致');
      }
    }
    for (const { target } of art ?? []) {
      if (!visibleArt.has(JSON.stringify([groupId, stateId, target]))) {
        throw new WorkflowError('V3 当前状态不应显示该美术目标 ' + groupId + '/' + stateId + '/' + target);
      }
    }
  }
  // 由冻结简报判断哪些入口需要广告图标，运行报告不能自行将文字标签改称图标。
  if (report.observations.some(row => row.controls?.some(control => control.placementId))) {
    assertRewardIcons(readTargetJson(repo, target.briefRef, 'V2 设计简报'), components, report.observations);
  }
  const baseline = readMeasurements(repo, target, target);
  const { runtimeNodes, variantNodes } = runtimeSamples(restoration, target, baseline);
  validateRuntimeLayout({ nodes, runtimeNodes, viewport, safeArea, components, stateId,
    layerType: work.visual.layerType, observations: report.observations });
  validateDialogObservations(components, nodes, report.observations, viewport, safeArea);
  validateBackgroundObservations(components, nodes, report.observations);
  if (components.some(item => item.production?.slicePolicy) || report.observations.some(row => row.nineSlices !== undefined)) {
    const { assets } = readTargetJson(repo, target.manifestRef, 'V2.3 九宫格素材清单');
    validateSliceObservations(components, assets, report.observations, restoration);
  }
  const preview = readTargetJson(repo, target.fidelityRef, 'V2 还原偏差报告');
  const { fonts } = readTargetJson(repo, target.manifestRef, 'V2.3 文字资源清单');
  const { layers } = readTargetJson(repo, target.layerMetricsRef, 'V2.4 正式图层度量');
  // 字库和字图在 V2.3 才绑定，不能仅凭 V2.2 的字族名称核验实际文件。
  const bound = bindTargetFonts(repo, { stack: work.stack }, { components }, fonts);
  const checks = [...preview.checks, ...fidelityChecks(baseline, bound.components, stateId, 'V3', [...runtimeNodes, ...variantNodes], layers)];
  assertFidelity(checks);
  const repairs = repairHistory(repo, work);
  repairs.push(...baseline.history);
  repairs.sort((left, right) => left.revision - right.revision);
  return { stateId, viewport, fidelity: { checks, repairs }, designMapping: target.designMapping, views: [
    { id: 'master', label: '原始设计稿', image: target.masterRef },
    { id: 'assembled', label: '素材组合预览', image: target.assembledPreviewRef },
    { id: 'runtime', label: '实际运行画面', image: runtimeImageRef },
  ], localPreviews: localComparisons(states, target), components: components.filter(item => item.stateIds.includes(stateId))
    .map(({ id, name, bounds, groupId, role }) => ({ id, name, bounds, groupId, role })) };
}

/** 仅原稿使用审阅过的坐标映射，工程预览和实际运行证据仍须逐像素匹配。 */
export function comparisonPng(repo, comparison, view) {
  return view.id === 'master' ? verifiedMasterPng(repo, view.image, view.label, comparison)
    : targetPng(repo, view.image, view.label, view.viewport ?? comparison.viewport);
}

/** 仅接受本轮视图签发的读取编号，禁止通过状态名或路径拼接访问其他文件。 */
export function comparisonView(comparison, itemId) {
  return comparison?.views.find(view => view.id === itemId)
    ?? comparison?.localPreviews?.flatMap(row => row.views).find(view => view.itemId === itemId);
}

/** 从控制器冻结的文件重建三视图。客户端只能选图和组件，不能传入任意路径。 */
export function readTargetComparison(repo, work) {
  if (work.visual?.stage !== 'V4' || !needsVisualTarget(work)) return;
  const plan = readTargetJson(repo, work.productionGroupsRef, 'V4 生产分组');
  // 审阅期间资产清单或任务来源被替换时，即使三张成图都未变化，旧卡也不得继续确认。
  const modulePlan = readTargetJson(repo, work.visual.modulePlanRef, 'V4 对应的 V1 方案');
  assertVisualTarget(repo, work, modulePlan, plan, { historical: work.globalState === 'COMPLETE' });
  const frozen = readTargetJson(repo, work.moduleRunRef, 'V3 运行冻结记录');
  requireEqual(frozen.designRef, work.productionGroupsRef, 'V3 冻结目标');
  const manifestRef = frozen.evidence.find(ref => ref.path === work.evidenceRef.path);
  const manifest = readTargetJson(repo, manifestRef, 'V3 证据清单');
  const reports = manifest.items.filter(item => item.category === 'module-runtime' && item.status === 'PASS');
  if (reports.length !== 1) throw new WorkflowError('V4 缺少独立运行报告');
  const reportRef = frozen.evidence.find(ref => ref.path === reports[0].path);
  const report = readTargetJson(repo, reportRef, 'V3 运行报告');
  requireEqual(report.productionGroupsRef, work.productionGroupsRef, 'V4 运行报告');
  const comparison = assertVisualRestoration(repo, work, plan, manifest, report);
  for (const view of comparison.views) {
    comparisonPng(repo, comparison, view);
    if (view.id === 'runtime') requireEqual(frozen.evidence.find(ref => ref.path === view.image.path), view.image, 'V4 运行画面');
  }
  return comparison;
}

/** 只向卡片公开定位、偏差和返修摘要，文件路径与原始证据留在服务端。 */
export function comparisonPanel({ stateId, viewport, designMapping, views, components, fidelity, localPreviews }) {
  return {
    stateId, designMapping, viewport: { width: viewport.width, height: viewport.height },
    views: views.map(({ id, label, itemId }) => ({ id, label, ...(itemId && { itemId }) })),
    ...(localPreviews && { localPreviews: localPreviews.map(comparisonPanel) }),
    components: components.map(({ id, name, bounds: { x, y, width, height }, groupId, role }) =>
      ({ id, name, bounds: { x, y, width, height }, groupId, role })),
    ...(fidelity && { fidelity: {
      checks: fidelity.checks.map(({ id, stateId, stage, metric, expected, actual, delta, status, reason }) =>
        ({ id, stateId, stage, metric, expected, actual, delta, status, ...(reason && { reason }) })),
      repairs: fidelity.repairs.map(({ cause, reason, revision }) => ({ cause, reason, revision })),
    } }),
  };
}
