import { visualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-command.mjs';
import { join } from 'node:path';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { needsVisualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 固定的逻辑画布只用于隔离测试，三张图使用不同的合成字节，不模拟视觉结论。 */
export const viewport = { width: 320, height: 480 };
export const safeArea = { x: 0, y: 0, ...viewport };

/** 测试中的指令与 CLI 共用真实的工作项锁、收据和生产门禁。 */
export async function targetStep(binding, step, body, groups) {
  const work = await readWork(binding.repo, binding.workItem);
  const spec = body === undefined ? undefined : await putJson(binding.repo, work.evidenceRoot + '/inputs/' + step + '.json', body);
  const result = await visualTarget({ ...binding, step, spec, groups });
  return result.metadata;
}

/** 仅对隔离项目的合成卡片模拟用户操作，走真实的工坊令牌与决定存储。 */
export async function reviewTarget({ repo, workItem }, { reviewManifestRef }, feedback = '') {
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  try {
    const args = { workItemPath: workItem, manifestPath: reviewManifestRef.path };
    const card = await callStage5ReviewTool(repo, 'show_stage5_review', args);
    return await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token,
      ...(feedback ? { decision: 'REJECTED', feedback } : { decision: 'APPROVED' }) });
  } finally {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  }
}

/** 创建一张可读、独立于阶段 4 的合成主稿，并绑定控制器刚签发的任务。 */
export async function targetBrief(binding, args = {}) {
  const { repo, workItem } = binding;
  const work = await readWork(repo, workItem);
  const plan = await readWork(repo, work.visual.modulePlanRef.path);
  const stateId = plan.entries.find(entry => entry.kind === 'state').id;
  const levelId = plan.levelAssembly && (plan.levelAssembly.representativeLevelId ?? 'first');
  const levelRef = levelId && await frozenReview(repo, await putJson(repo, work.evidenceRoot + '/fixture-level.json', { levelId }));
  const { briefRef } = await targetStep(binding, 'brief', {
    mode: 'new', scope: work.visual.designRoute === 'world-2d' ? 'scene' : 'page', stateId, viewport, safeArea,
    composition: '一个完整的代表状态', constraints: '按安全区在视口内布局', ...(levelId && { levelId, levelRef }), ...args,
  });
  const brief = await readWork(repo, briefRef.path);
  const imageRef = await frozenReview(repo, await put(repo, work.evidenceRoot + '/test-design.png',
    syntheticDesignPng('master-' + brief.requestId, viewport.width, viewport.height)));
  return { kind: 'visual-master', briefRef, requestId: brief.requestId, stateId, method: brief.method,
    measurements: { source: 'annotation', regions: [{ id: 'main-content', stateId, role: 'solid', bounds: safeArea }] },
    objectId: work.visual.objectId, workItemId: work.workItemId, prompt: '合成完整设计交稿', imageRef };
}

/** 按原测试生产组生成非重叠元素与数据模板，不改变已有的业务断言。 */
export function fixtureLayout(plan, data) {
  const components = [], decisions = [];
  const elements = plan.entries.filter(row => row.kind === 'element').map(row => row.id);
  const elementIds = elements.length ? elements : [plan.entries.find(row => row.kind === 'function').id];
  const groups = data.groups.filter(group => ['ui', 'hud', 'world'].includes(group.kind));
  const height = Math.floor(viewport.height / groups.length);
  for (const [i, group] of groups.entries()) {
    const dynamic = group.assembly === 'dynamic-container';
    const common = { groupId: group.id, name: group.name, stateIds: group.stateIds, elementIds,
      bounds: { x: 0, y: i * height, width: viewport.width, height } };
    const axes = { parentId: null, axisAlignment: { horizontal: 'center', vertical: 'center' },
      clipPolicy: 'none', responsiveRule: '位置以安全区为准' };
    if (dynamic) {
      components.push({ ...common, id: group.id, role: 'container', assembly: group.assembly });
      decisions.push({ ...axes, id: group.id, zOrder: i * 2, sizePolicy: 'dynamic',
        dynamic: { source: group.dynamic.dataSource, rule: group.dynamic.rule, minCount: 0, maxCount: 20 } });
    }
    const id = group.id + '-content';
    const art = group.art[0];
    components.push({ ...common, id, ...(art ? { role: art.kind, artTarget: art.target } : {
      role: 'text', text: { value: 'UI', dynamic: true, fontFamily: 'Arial', fontSize: 16, color: '#151515' },
    }) });
    decisions.push({ ...axes, id, parentId: dynamic ? group.id : null, zOrder: i * 2 + 1, sizePolicy: 'fixed' });
  }
  return { components, decisions };
}

/** 正式使用机器给出的冻结路径，既有三维与非视觉合同继续按原路交付。 */
export async function freezeTarget(binding, groups) {
  const { repo, workItem } = binding;
  const work = await readWork(repo, workItem);
  if (!needsVisualTarget(work)) return groups;
  const plan = await readWork(repo, work.visual.modulePlanRef.path);
  const data = await readWork(repo, groups);
  // 生产返修与首制一样走本轮正式稿，不能沿用旧审阅票。
  const spec = await targetBrief(binding);
  // 每种合成稿按场景约定的等分画布准备原图标注，先交稿，再进入正式拆解。
  const groupsToDraw = data.groups.filter(row => ['ui', 'hud', 'world'].includes(row.kind));
  const height = Math.floor(viewport.height / groupsToDraw.length);
  spec.measurements.regions = groupsToDraw.map((group, index) => ({
    id: group.id + '-content', stateId: spec.stateId, bounds: { x: 0, y: index * height, width: viewport.width, height },
    ...(group.art[0] ? { role: group.art[0].kind } : { role: 'text', value: 'UI', pendingReason: '合成稿无字体标注' }),
  }));
  const master = await targetStep(binding, 'master', spec);
  await reviewTarget(binding, master);
  const layout = fixtureLayout(plan, data);
  if (work.visual.layerType === 'modal') {
    // 通用弹窗夹具的唯一纯色底层承担全屏拦截，沿视口拉伸，保留真实的蒙版冻结校验。
    layout.components[0].dialogBackdrop = 'modal';
    Object.assign(layout.decisions[0], { root: 'viewport', sizePolicy: 'stretch', responsiveRule: '四边贴齐视口' });
  }
  await targetStep(binding, 'layout', layout);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  return (await targetStep(binding, 'freeze')).productionGroupsRef.path;
}

/** 模拟独立运行证据及采样，实际生产必须由目标引擎报告。 */
export async function fixtureRestoration(repo, work, target, items) {
  if (!target?.masterRef) return {};
  const { stateId, viewport, safeArea, masterRef, layoutRef, assembledPreviewRef, decompositionRef } = target;
  const { components } = await readWork(repo, decompositionRef.path);
  const { nodes } = await readWork(repo, layoutRef.path);
  const path = await put(repo, work.evidenceRoot + '/actual.png',
    syntheticDesignPng('runtime-' + work.evidenceRoot, viewport.width, viewport.height));
  items.push({ path, category: 'runtime-capture', status: 'PASS' });
  const runtimeNodes = nodes.filter((_, index) => components[index].stateIds.includes(stateId))
    .map(({ id, parentId, bounds, zOrder, sizePolicy }) => ({
      id, parentId, bounds, zOrder, ...(sizePolicy === 'dynamic' && { itemCount: 2 }),
    }));
  // 运行夹具模拟原生可见范围与差异状态，生产端不得用冻结值回填。
  const { layers } = await readWork(repo, target.layerMetricsRef.path);
  const { measurements } = await readWork(repo, target.measurementsRef.path);
  const variantNodes = [];
  for (const layer of layers) {
    const { id, stateId: state, visibleBounds } = layer;
    const component = components.find(row => row.id === id);
    const observed = { visibleBounds, ...(layer.subjectBounds && { subjectBounds: layer.subjectBounds }) };
    if (component.role === 'text') {
      const { value, fontFamily, fontSize, color, align = 'center' } = component.text;
      Object.assign(observed, { value, fontFamily, fontSize, color, align, lineCount: 1, missingGlyphs: 0, clipped: false });
    }
    if (state === stateId) Object.assign(runtimeNodes.find(row => row.id === id), observed);
    else if (measurements.regions.some(region => region.id === id && region.stateId === state)) {
      variantNodes.push({ id, stateId: state, ...observed, bounds: nodes.find(row => row.id === id).bounds });
    }
  }
  return { visualRestoration: { variantNodes, source: 'runtime-capture', stateId, viewport, safeArea, masterRef, layoutRef,
    assembledPreviewRef, runtimeImageRef: await frozenReview(repo, path), runtimeNodes } };
}
