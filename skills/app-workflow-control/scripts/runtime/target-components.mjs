import { regionKey } from './target-measurements.mjs';
import { checkReferenceImages, planReferenceEdit, saveReferenceImages } from './target-reference-edit.mjs';
import { assertRepairContent, isRepairedTarget } from './target-repair.mjs';
import { isDeepStrictEqual } from 'node:util';
import { mapDesignRect } from '../../../app-domain-toolkit/scripts/visual/design-size.mjs';
import { hasDraftMarker } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { DISPLAY_KINDS } from './change-groups.mjs';
import { revisionEditIds } from './change-assessment.mjs';
import { WorkflowError } from './io.mjs';
import { requireOneOf, requireText } from './validation.mjs';
import { buildTargetLayout, validateTargetLayout } from './target-layout.mjs';
import { assertControlComponents } from './control-design.mjs';
import { bindCompactGroups } from './compact-controls.mjs';
import { checkReusedLayout } from './target-reuse.mjs';
import { readTargetJson, requireEqual, saveTargetJson, targetPng } from './target-records.mjs';

/** 明确新制方式，复用已有资产另走原始记录校验，不向生图工具派发任务。 */
export const ASSET_METHODS = Object.freeze(['direct-image-generation', 'svg-to-png', 'animation-frame', 'artist-export']);

/** 仅主稿允许直接从原图标注生成布局。相邻框共享同一条取整边界，避免分别舍入宽高产生缝隙。 */
function resolveComponentBounds(component, brief, mapping) {
  if (component?.bounds !== undefined || !component?.referenceBounds
      || (component.referenceStateId ?? brief.stateId) !== brief.stateId) return component;
  let rect;
  try { rect = mapDesignRect(mapping, component.referenceBounds); }
  catch (error) { throw new WorkflowError(component.id + ' 设计稿参考区域无效：' + error.message); }
  const x = Math.round(rect.x), y = Math.round(rect.y);
  return { ...component, bounds: { x, y, width: Math.round(rect.x + rect.width) - x, height: Math.round(rect.y + rect.height) - y } };
}

/** 素材裁片只取独立设计标注，亚像素标注向外取整以保留边缘。 */
function sourceRegion(measured) {
  const { x, y, width, height } = measured;
  return { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(x + width) - Math.floor(x), height: Math.ceil(y + height) - Math.floor(y) };
}

/** 用完整主稿或差异图的区域提供视觉依据，区域采用对应原图的像素坐标。 */
function componentRegion(repo, brief, design, component, baseline) {
  const stateId = component.referenceStateId ?? brief.stateId;
  // 互斥前景不能共用截图中的同一块位置。纯布局容器没有独立的可见外观。
  if (component.role !== 'container' && !component.stateIds.includes(stateId)) {
    throw new WorkflowError(component.id + ' 在参考状态中不可见，须回 V2.1 补齐差异设计稿并用 referenceStateId 引用对应状态');
  }
  let imageRef = design.masterRef;
  let { width, height } = design.designMapping.sourceSize;
  if (stateId !== brief.stateId) {
    const variant = design.variants.find(row => row.stateId === stateId);
    if (!variant || !component.stateIds.includes(stateId)) throw new WorkflowError(component.id + ' 引用了不存在或不适用的差异稿');
    imageRef = variant.imageRef;
    const bytes = targetPng(repo, imageRef, '组件差异依据');
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  }
  // 纯容器只提供层级关系，不把它的布局框伪装成有独立图形的原稿标注。
  if (component.role === 'container') return { region: { imageRef, stateId } };
  const region = baseline.regions.get(regionKey(stateId, component.id));
  if (!region) throw new WorkflowError(component.id + ' 缺少独立原稿测量');
  const bounds = sourceRegion(region.sourceBounds);
  if (component.referenceBounds) requireEqual(component.referenceBounds, bounds, component.id + ' 原稿参考区');
  if (![bounds?.x, bounds?.y, bounds?.width, bounds?.height].every(Number.isSafeInteger)
      || bounds.x < 0 || bounds.y < 0 || bounds.width <= 0 || bounds.height <= 0
      || bounds.x + bounds.width > width || bounds.y + bounds.height > height) {
    throw new WorkflowError(component.id + ' 缺少有效设计稿参考区域');
  }
  return { region: { imageRef, stateId, bounds }, sourceSize: { width, height } };
}

/** 每个任务完整携带共用主稿，区域只用于定位。局部提示不能替代主稿、风格和状态约束。 */
function assetTask(component, region, brief, design, layering) {
  const { id, name, groupId, artTarget, stateIds, production } = component;
  if (![production?.width, production?.height].every(n => Number.isSafeInteger(n) && n > 0)
      || production.width * production.height > 40_000_000 || typeof production.transparent !== 'boolean') {
    throw new WorkflowError(id + ' 缺少正式素材目标尺寸或透明背景要求');
  }
  requireOneOf(production.method, [...ASSET_METHODS, 'reuse'], id + ' 正式素材生产方式');
  if (brief.formalImageMethod !== 'per-asset' && ['direct-image-generation', 'svg-to-png'].includes(production.method)
      && production.method !== brief.formalImageMethod) {
    throw new WorkflowError(id + ' 与冻结的正式素材路线不一致');
  }
  for (const name of ['material', 'lighting', 'state']) requireText(production[name], id + ' 的 ' + name);
  return {
    componentId: id, name, groupId, artTarget, stateIds, masterRef: design.masterRef, region,
    globalVisualBaselineRef: brief.globalVisualBaselineRef, production, ...(layering && { layering }),
  };
}

/** 元素和状态双向覆盖，容器保留模板，不要求每一个关卡单元单独拆解。 */
function buildTasks(repo, plan, brief, design, components, layers, baseline) {
  const missing = new Set(plan.entries.filter(row => row.kind === 'element').map(row => row.id));
  // 部分已确认的 V1 只登记功能和状态。沿用已确认条目作为设计来源，无需重新发起 V1 审批。
  const elements = missing.size ? new Set(missing) : new Set(plan.entries.filter(row => row.kind === 'function').map(row => row.id));
  const states = new Set(plan.entries.filter(row => row.kind === 'state').map(row => row.id));
  const tasks = [], sources = [];
  for (const item of components) {
    requireText(item.name, item.id + ' 组件名称');
    requireText(item.groupId, item.id + ' 所属生产组');
    if (!Array.isArray(item.elementIds) || !item.elementIds.length || new Set(item.elementIds).size !== item.elementIds.length
        || item.elementIds.some(id => !elements.has(id)) || item.stateIds.some(id => !states.has(id))) {
      throw new WorkflowError(item.id + ' 的 elementIds 或 stateIds 未关联 V1 显示要素和状态');
    }
    // 空布局节点本身没有可见内容，仅可独立承接 V1 明确列出的数据容器。
    for (const id of item.elementIds) {
      if (item.role !== 'container' || plan.entries.some(row => row.kind === 'element' && row.id === id
          && row.assembly === 'dynamic-container' && item.groupId === id)) missing.delete(id);
    }
    if (item.role !== 'text' && item.text !== undefined) throw new WorkflowError(item.id + ' 的文字须拆为 text 组件');
    // 可点击对象必须由真实控件或玩法对象承载，不能通过透明装饰层绕过输入约束。
    if ((item.production?.background || item.production?.backgroundLayer) && brief.controlSpecs?.some(spec =>
      spec.interactive !== false && item.stateIds.includes(spec.stateId) && item.elementIds.includes(spec.id))) {
      throw new WorkflowError(item.id + ' 背景不能承载交互控件，请将控件单独装配');
    }
    const { region, sourceSize } = componentRegion(repo, brief, design, item, baseline);
    sources.push({ componentId: item.id, ...region });
    if (item.role === 'asset' || item.role === 'solid') requireText(item.artTarget, item.id + ' 美术目标');
    else if (item.artTarget !== undefined) throw new WorkflowError('文字和布局容器不能代替正式美术 ' + item.id);
    if (item.role === 'asset') {
      const task = assetTask(item, region, brief, design, layers.get(item.id));
      tasks.push(planReferenceEdit(task, baseline, sourceSize));
    }
    else if (item.production !== undefined) throw new WorkflowError('只有独立美术可携带素材任务 ' + item.id);
    if (item.role === 'text') {
      requireText(item.text?.value, item.id + ' 代表文案');
      if (hasDraftMarker(item.text.value)) throw new WorkflowError(item.id + ' 的 text.value 须使用正式方案文案');
      requireText(item.text?.fontFamily, item.id + ' 字体');
      if (['fontRef', 'imageRef', 'atlasRef', 'descriptorRef', 'sourceRef', 'licenseRef', 'variants', 'density', 'imageBaseline']
        .some(key => Object.hasOwn(item.text, key))) throw new WorkflowError('字体文件请在 V2.3 的 fonts 按组件登记');
    }
  }
  if (missing.size) throw new WorkflowError('V2.2 未覆盖 V1 要素 ' + [...missing].join('、'));
  const compact = assertControlComponents(brief, components);
  if (!components.some(item => item.role !== 'container' && item.stateIds.includes(brief.stateId))) {
    throw new WorkflowError('代表状态只有空容器，不能生成实际预览');
  }
  return { tasks, sources, compact };
}

/** 冻结双向锚点等语义决定和程序复算值，生产者与运行端读取同一份布局。 */
export async function decomposeTarget(repo, work, plan, brief, design, spec, directory, baseline) {
  const { decisions } = spec;
  const components = Array.isArray(spec.components)
    ? spec.components.map(item => resolveComponentBounds(item, brief, design.designMapping)) : spec.components;
  const { viewport, safeArea } = brief;
  const { nodes, layers } = buildTargetLayout({ stack: work.stack, layerType: work.visual.layerType, viewport, safeArea, components, decisions });
  assertRepairContent(repo, work, components);
  const origin = brief.mode === 'reuse' && !isRepairedTarget(repo, work)
    && checkReusedLayout(repo, brief, { components, decisions, nodes });
  const { tasks, sources } = buildTasks(repo, plan, brief, design, components, layers, baseline);
  const inherited = origin && readTargetJson(repo, origin.tasksRef, '原始制作任务').tasks;
  await saveReferenceImages(repo, directory, tasks, inherited);
  const decompositionRef = await saveTargetJson(repo, directory + '/decomposition/components.json', {
    masterRef: design.masterRef, designMapping: design.designMapping, components, sources,
  });
  const layoutRef = await saveTargetJson(repo, directory + '/decomposition/layout.json', {
    decompositionRef, viewport, safeArea, decisions, nodes,
  });
  const tasksRef = await saveTargetJson(repo, directory + '/assets/references/tasks.json', {
    workItemId: work.workItemId, decompositionRef, layoutRef, tasks,
  });
  return { decompositionRef, layoutRef, tasksRef };
}

/** 生产、冻结和交接共用相同的复算，防止修改决策以外的派生布局值。 */
export function loadTargetLayout(repo, work, plan, brief, design, refs, baseline) {
  const decomposition = readTargetJson(repo, refs.decompositionRef, 'V2.2 组件拆解');
  const layout = readTargetJson(repo, refs.layoutRef, 'V2.2 语义布局');
  const record = readTargetJson(repo, refs.tasksRef, 'V2.2 组件参考任务');
  const { components } = decomposition;
  const { nodes, decisions } = layout;
  const { viewport, safeArea } = brief;
  assertRepairContent(repo, work, components);
  const origin = brief.mode === 'reuse' && !isRepairedTarget(repo, work)
    && checkReusedLayout(repo, brief, { components, decisions, nodes });
  requireEqual(decomposition.masterRef, design.masterRef, '拆解主稿');
  requireEqual(decomposition.designMapping, design.designMapping, '拆解主稿坐标映射');
  requireEqual(layout.decompositionRef, refs.decompositionRef, '布局组件表');
  requireEqual(layout.viewport, viewport, '布局视口');
  requireEqual(layout.safeArea, safeArea, '布局安全区');
  const { layers } = validateTargetLayout({ stack: work.stack, layerType: work.visual.layerType, viewport, safeArea, components, decisions, nodes });
  const { tasks, sources, compact } = buildTasks(repo, plan, brief, design, components, layers, baseline);
  for (const [index, task] of tasks.entries()) checkReferenceImages(repo, task, record.tasks?.[index]);
  requireEqual(decomposition.sources, sources, '显示组件设计来源');
  requireEqual(record, { workItemId: work.workItemId, decompositionRef: refs.decompositionRef, layoutRef: refs.layoutRef, tasks },
    '组件任务与设计来源');
  // 同一批的其他状态和交稿前原件也不能充当组件，不能只排除当前裁片引用的那一张图。
  const designImages = [design.masterRef, ...(design.variants ?? []).map(row => row.imageRef)];
  if (design.recordRef) {
    const source = readTargetJson(repo, design.recordRef, '原始设计交稿');
    designImages.push(source.imageRef, ...(source.variants ?? []).map(row => row.imageRef));
  }
  return { components, nodes, decisions, tasks, compact, designImages, ...(origin && { reuseSourceRef: origin.manifestRef,
    reuseOwner: readTargetJson(repo, brief.sourceGroupsRef, '复用分组').workItemId }) };
}

/** 从实际父子、跨组参照和有意叠放推导联动组。它们只参与变更评估，不制造生产依赖环。 */
export function linkLayoutPeers(data, { components, nodes }) {
  if (!Array.isArray(data?.groups)) throw new WorkflowError('缺少生产组 groups');
  const owners = new Map(components.map(item => [item.id, item.groupId]));
  const relations = new Map();
  for (const node of nodes) {
    const owner = owners.get(node.id);
    for (const id of [node.parentId, node.referenceId, ...(node.overlaps ?? [])]) {
      const peer = owners.get(id);
      if (!peer || peer === owner) continue;
      if (!relations.has(owner)) relations.set(owner, new Set());
      relations.get(owner).add(peer);
    }
  }
  for (const group of data.groups) {
    if (!relations.has(group.id)) continue;
    const peers = group.layoutPeers ?? [];
    if (!Array.isArray(peers) || new Set(peers).size !== peers.length) throw new WorkflowError('layoutPeers 必须为不重复的标识数组');
    group.layoutPeers = [...new Set([...peers, ...relations.get(group.id)])];
  }
}

/** 对照事前评估核对实际差异。仅承诺复验的宽高、位置或适配不能随返工静默改变。 */
function checkAssessedGeometry(revision, before, after) {
  const display = revision?.assessment?.display;
  if (!display) return;
  const affected = new Set();
  if (!before || !after) affected.add('layout');
  else {
    if (['width', 'height'].some(key => before.bounds[key] !== after.bounds[key])) affected.add('size');
    if (['x', 'y'].some(key => before.bounds[key] !== after.bounds[key])) affected.add('position');
    if (['parentId', 'referenceId', 'axisAlignment', 'root', 'zOrder', 'clipPolicy', 'visualOverflow', 'overlaps']
      .some(key => !isDeepStrictEqual(before[key], after[key]))) affected.add('layout');
    if (['sizePolicy', 'responsiveRule', 'dynamic', 'background', 'backgroundLayer'].some(key =>
      !isDeepStrictEqual(before[key], after[key]))) affected.add('adaptation');
  }
  for (const aspect of affected) {
    if (!display.adjust.includes(aspect)) throw new WorkflowError('实际布局改动超出事前评估 ' + aspect + '，须重新 assess-change');
  }
}

/** 原稿审批只覆盖原样显示。已出新稿的局部返修仍须符合原先评估的组和几何范围。 */
export function checkLayoutChange(repo, work, brief, data, layout) {
  assertRepairContent(repo, work, layout.components, data);
  if (brief.mode === 'reuse' && !isRepairedTarget(repo, work)) return checkReusedLayout(repo, brief, layout, data);
  if (!work.moduleRevision) return;
  const previous = readTargetJson(repo, work.moduleRevision.previousGroupsRef, '修改前分组');
  const old = previous.visualTarget;
  if (!old) throw new WorkflowError('原始生产缺少视觉依据，请先迁回 V2 制作新稿');
  const { components } = readTargetJson(repo, old.decompositionRef, '原始组件表');
  const { nodes } = readTargetJson(repo, old.layoutRef, '原始布局');
  const editable = revisionEditIds(work.moduleRevision);
  const remaining = new Map(layout.components.map((item, i) => [item.id, { item, node: layout.nodes[i] }]));
  for (const [i, item] of components.entries()) {
    const current = remaining.get(item.id);
    remaining.delete(item.id);
    if (current && isDeepStrictEqual(current.item, item) && isDeepStrictEqual(current.node, nodes[i])) continue;
    if (!editable.has(item.groupId) || (current && !editable.has(current.item.groupId))) {
      throw new WorkflowError('组件布局或尺寸超出已评估的修改组 ' + item.groupId + '，请重新 assess-change');
    }
    checkAssessedGeometry(work.moduleRevision, nodes[i], current?.node);
  }
  if ([...remaining.values()].some(({ item }) => !editable.has(item.groupId))) {
    throw new WorkflowError('新增组件须位于允许修改的显示组');
  }
  if (remaining.size) checkAssessedGeometry(work.moduleRevision, null, remaining.values().next().value.node);
}

/** 正式分组逐一覆盖组件、状态及素材。即使某个变体不在代表帧，也不能漏登记。 */
export function checkComponentCoverage(data, { components, nodes, compact = [] }) {
  bindCompactGroups(data.groups, compact, true);
  const groups = new Map(data.groups.filter(item => DISPLAY_KINDS.has(item.kind)).map(item => [item.id, item]));
  const missing = new Map([...groups].map(([id, item]) => [id, new Set(item.stateIds)]));
  const art = new Map([...groups].map(([id, item]) => [id, new Set(item.art.map(entry => entry.target))]));
  for (const component of components) {
    const group = groups.get(component.groupId);
    if (!group || component.stateIds.some(state => !group.stateIds.includes(state))) {
      throw new WorkflowError(component.id + ' 对应的生产组或状态超出已拆解范围');
    }
    // 组的可见状态必须有可见组件，空容器不能替整个状态提供设计依据。
    if (component.role !== 'container') for (const state of component.stateIds) missing.get(group.id).delete(state);
    if (group.kind === 'world' && (component.dialogBackdrop || component.assembly === 'dynamic-container')) {
      throw new WorkflowError(component.id + ' 弹窗蒙版或界面数据容器须绑定 ui 或 hud 组');
    }
    if (component.role === 'container' && component.assembly === 'dynamic-container' && group.assembly !== component.assembly) {
      throw new WorkflowError(component.id + ' 数据容器与正式组装配方式不一致');
    }
    if (component.artTarget) {
      const source = group.art.find(entry => entry.target === component.artTarget);
      if (!source || component.role !== source.kind) throw new WorkflowError(component.id + ' 的美术生产方式或目标不匹配');
      art.get(group.id).delete(component.artTarget);
    }
  }
  for (const [id, group] of groups) {
    if (missing.get(id).size || art.get(id).size) throw new WorkflowError('显示组缺少状态或美术的对应设计来源 ' + id);
    if (group.assembly === 'dynamic-container' && !components.some((component, index) => component.groupId === id
        && component.elementIds.includes(id) && component.role === 'container' && nodes[index].sizePolicy === 'dynamic'
        && nodes[index].dynamic.source === group.dynamic.dataSource)) {
      throw new WorkflowError('数据容器必须绑定真实模板和同源动态布局 ' + id);
    }
  }
}
