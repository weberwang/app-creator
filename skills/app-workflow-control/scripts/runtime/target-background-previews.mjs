import { WorkflowError } from './io.mjs';
import { createReviewReader } from './stage5-review-records.mjs';
import { compositeLayers } from './target-preview.mjs';
import { assetLayer, PIXEL_LIMIT } from './target-preview-assets.mjs';
import { requireEqual, saveTargetPng, targetPng } from './target-records.mjs';

/** 基准画幅已有完整组合预览，其他画幅只展示底图裁切，避免把推测的前景布局当成运行效果。 */
function* additionalViewports({ components, nodes }) {
  for (const [index, { id, background }] of nodes.entries()) {
    if (!background) continue;
    for (const viewport of background.viewports.slice(1)) {
      yield { componentId: id, viewport, production: components[index].production };
    }
  }
}

/** 每个底图只拆一次。按冻结组件顺序收集可见装饰，状态只改前景时复用同一张组合。 */
function* layerPlans({ components, nodes }) {
  for (const [i, base] of nodes.entries()) {
    if (!base.background) continue;
    const { id, stateIds, production } = components[i];
    const visible = new Map(stateIds.map(state => [state, []]));
    // 只有底图时完整预览已经能展示它，容器和其他状态的前景不算遮挡。
    if (!components.some(item => item.id !== id && item.role !== 'container'
      && item.stateIds.some(state => visible.has(state)))) continue;
    const [viewport] = base.background.viewports;
    yield { kind: 'base', componentId: id, stateIds, viewport, production };
    for (const [j, node] of nodes.entries()) {
      if (node.backgroundLayer?.baseId !== id) continue;
      const layer = components[j];
      yield { kind: 'layer', componentId: node.id, stateIds: layer.stateIds, viewport: node.bounds, production: layer.production };
      const entry = { node };
      for (const state of layer.stateIds) visible.get(state).push(entry);
    }
    const combinations = new Map();
    for (const [state, layers] of visible) {
      if (!layers.length) continue;
      const key = JSON.stringify(layers.map(({ node }) => node.id));
      if (!combinations.has(key)) {
        combinations.set(key, { kind: 'composition', componentId: id, stateIds: [], viewport, layers: [{ node: base }, ...layers] });
      }
      combinations.get(key).stateIds.push(state);
    }
    yield* combinations.values();
  }
}

/** 按底图依次消费计划，不累积所有状态的图层列表。 */
function* previewPlans(layout) {
  yield* additionalViewports(layout);
  yield* layerPlans(layout);
}

/** 按序号保存，组件名不进入路径。逐张处理，防止多画幅并行解码带来内存峰值。 */
export async function renderBackgroundPreviews(repo, directory, layout, assets) {
  const backgroundPreviews = [], backgroundLayerPreviews = [];
  const read = createReviewReader();
  const refs = new Map();
  /** 组合直接使用已核验的单层成品，避免每种状态都重新裁切源图或长期持有所有位图。 */
  function loadLayer({ node }) {
    const { bytes } = read(repo, refs.get(node.id), node.id, 16 * 1024 * 1024);
    return { input: bytes, left: node.bounds.x, top: node.bounds.y };
  }
  for (const plan of previewPlans(layout)) {
    const { kind, componentId, viewport, production, stateIds, layers } = plan;
    if (viewport.width * viewport.height > PIXEL_LIMIT) throw new WorkflowError(componentId + ' 背景预览像素数超限');
    const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
    const image = layers ? await compositeLayers(sharp, viewport, layers, loadLayer)
      : await assetLayer(sharp, read, repo, assets.find(asset => asset.componentId === componentId), viewport, componentId, production);
    if (image.length > 16 * 1024 * 1024) throw new WorkflowError(componentId + ' 背景预览超过 16 MiB');
    const rows = kind ? backgroundLayerPreviews : backgroundPreviews;
    const path = directory + '/preview/background-' + (kind ? 'layer-' : '') + (rows.length + 1) + '.png';
    const imageRef = await saveTargetPng(repo, path, image);
    if (kind && !layers) refs.set(componentId, imageRef);
    rows.push(kind ? { kind, componentId, stateIds: [...stateIds], imageRef } : { componentId, viewport, imageRef });
  }
  return {
    ...(backgroundPreviews.length && { backgroundPreviews }),
    ...(backgroundLayerPreviews.length && { backgroundLayerPreviews }),
  };
}

/** 无预览时省略整个字段，不能用空数组或补交额外图片改写冻结清单。 */
function checkCount(expected, previews, label) {
  if (!expected.length && previews === undefined) return;
  if (!expected.length || !Array.isArray(previews) || previews.length !== expected.length) {
    throw new WorkflowError('V2.4 ' + label + '数量不一致');
  }
}

/** 回读时按冻结布局重建清单，阻断漏项、串用其他组件的画幅或预览文件换版。 */
export function checkBackgroundPreviews(repo, layout, previews, layerPreviews) {
  const expected = [...additionalViewports(layout)];
  checkCount(expected, previews, '底图裁切预览与冻结画幅');
  for (const [index, { componentId, viewport }] of expected.entries()) {
    const row = previews[index];
    requireEqual(row?.componentId, componentId, '底图裁切组件');
    requireEqual(row?.viewport, viewport, '底图裁切画幅');
    targetPng(repo, row.imageRef, 'V2.4 底图裁切预览', viewport);
  }
  const plans = [...layerPlans(layout)];
  checkCount(plans, layerPreviews, '背景分层预览与冻结图层');
  for (const [index, { kind, componentId, stateIds, viewport }] of plans.entries()) {
    const row = layerPreviews[index];
    requireEqual(row?.kind, kind, '背景分层类型');
    requireEqual(row.componentId, componentId, '背景分层组件');
    requireEqual(row.stateIds, stateIds, '背景分层状态');
    // 相同尺寸的底图和组合也不能互换引用。
    if (typeof row.imageRef?.path !== 'string' || !row.imageRef.path.endsWith('/preview/background-layer-' + (index + 1) + '.png')) {
      throw new WorkflowError('V2.4 背景分层预览编号与图层不一致');
    }
    targetPng(repo, row.imageRef, 'V2.4 背景分层预览', viewport);
  }
}
