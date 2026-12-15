import { readImageRoutePolicy } from './image-route-policy.mjs';
import { WorkflowError } from './io.mjs';

/** 读取原有合同的顶层或嵌套字段。 */
function field(value, name) {
  const camel = name.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase());
  const contract = value?.production_contract ?? value?.productionContract;
  return value?.[name] ?? value?.[camel] ?? contract?.[name] ?? contract?.[camel];
}

/** 提取文字专用资源，避免将字体图片或文字效果当作普通静态图片。 */
function textResourcePaths(manifest) {
  const contract = manifest?.scene_reconstruction_contract;
  const text = contract?.text_decomposition ?? contract?.textDecomposition;
  const nodes = text?.text_nodes ?? text?.textNodes ?? [];
  const paths = new Set();
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const resources = node?.required_resources ?? node?.requiredResources ?? node?.resources ?? [];
    for (const resource of Array.isArray(resources) ? resources : []) {
      const path = typeof resource === 'string' ? resource : resource?.path;
      if (typeof path === 'string') paths.add(path);
    }
  }
  return paths;
}

/** 既有素材和动画使用原有专业合同，避免将它们误认为新制静态单图。 */
function excluded(row, asset, textPaths) {
  const origin = asset?.origin ?? asset?.sourceKind;
  const mode = row?.implementation_plan?.mode ?? row?.implementationPlan?.mode;
  if ((['provided', 'licensed', 'existing', 'reuse'].includes(origin) && mode !== 'generate-now') || mode === 'reuse-existing'
    || field(row, 'production_method') === 'reuse' || asset?.route === 'frame-animation') return true;
  const paths = [asset?.source_file, asset?.sourceFile, asset?.output_file, asset?.outputFile,
    ...(Array.isArray(asset?.runtime_outputs) ? asset.runtime_outputs : [])];
  return paths.some((path) => textPaths.has(path));
}

/** 从同一生产合同筛选当前需要直接生图的静态资产。 */
export function formalImageGenerationTargets(manifest) {
  return [...new Map(formalImageRows(manifest).filter(({ imageGeneration, id }) => imageGeneration && typeof id === 'string' && id.trim())
    .map(({ id, row, item, asset }) => [id, { id, label: asset?.name || item?.name || id,
      regionId: row.region_id ?? row.regionId ?? row.id }])).values()];
}

/** 路线校验和卡片入口共用区域及素材筛选，排除复用、文字和现有动画。 */
function formalImageRows(manifest) {
  const selected = [];
  const list = Array.isArray(manifest?.assets) ? manifest.assets : [];
  const assets = new Map(list.map((asset) => [asset?.id ?? asset?.asset_id, asset]));
  const contract = manifest?.scene_reconstruction_contract;
  const rows = [
    ...(Array.isArray(manifest?.coverage_audit?.regions) ? manifest.coverage_audit.regions : []),
    ...(Array.isArray(contract?.coverage_regions) ? contract.coverage_regions : []),
    ...list,
  ];
  const textPaths = textResourcePaths(manifest);
  for (const row of rows) {
    const owner = field(row, 'owner_type');
    if (!row || (owner && owner !== 'fixed-production-visual')) continue;
    const method = field(row, 'production_method');
    const imageGeneration = method === 'image-generation' || field(row, 'image_generation_required') === true;
    const authoredRaster = field(row, 'production_origin') === 'independent-production' && method === 'authored-raster'
      && field(row, 'delivery_kind') === 'raster-image';
    if (!imageGeneration && !authoredRaster) continue;
    const expected = field(row, 'expected_assets');
    const expectedItems = Array.isArray(expected) && expected.length ? expected : imageGeneration ? [row] : [];
    for (const item of expectedItems) {
      const id = item.asset_id ?? item.assetId ?? item.id;
      const asset = assets.get(id);
      if (!excluded(row, asset, textPaths) && ![item.source_file, item.sourceFile, item.runtime_file, item.runtimeFile].some((path) => textPaths.has(path))) {
        selected.push({ id, row, item, asset, imageGeneration, authoredRaster });
      }
    }
  }
  return selected;
}

/** LAYOUT 到 V3 的新制单图核对实际制作方式，允许按素材选型或继承明确的项目路线。 */
export function assertFormalImageManifestRoute(repo, work, manifest, stage) {
  if (!['LAYOUT', 'ASSETS', 'V3'].includes(stage)) return;
  const policy = readImageRoutePolicy(repo, work);
  if (!policy) return;
  const methodsByAsset = new Map();
  for (const { id, item, imageGeneration, authoredRaster } of formalImageRows(manifest)) {
    if (imageGeneration && policy.formalImageMethod === 'svg-to-png') {
      throw new WorkflowError(`[${stage}] 正式单图已冻结 SVG 转 PNG，不能改用直接生图`);
    }
    if (authoredRaster && policy.formalImageMethod === 'direct-image-generation') {
      throw new WorkflowError(`[${stage}] 正式单图 ${id ?? '(缺少资源 ID)'} 已冻结直接生图，须使用 image-generation 生产合同`);
    }
    if (policy.formalImageMethod === 'per-asset') {
      // 同一素材可被多个区域引用，区域计划与实际资产必须沿用同一路线。
      const chosen = imageGeneration ? 'direct-image-generation' : 'svg-to-png';
      if ((authoredRaster && imageGeneration) || (methodsByAsset.has(id) && methodsByAsset.get(id) !== chosen)) {
        throw new WorkflowError(`[${stage}] 正式单图 ${id ?? '(缺少资源 ID)'} 的制作路线冲突`);
      }
      if (typeof id === 'string' && id.trim()) methodsByAsset.set(id, chosen);
    }
    if (authoredRaster && (typeof item.svg_source_file !== 'string' || !item.svg_source_file.trim())) {
      throw new WorkflowError(`[${stage}] 正式单图 ${id ?? '(缺少资源 ID)'} 缺少 SVG 路线要求的 svg_source_file`);
    }
  }
}

/** 素材评审可明确识别的 SVG 源必须与初始化路线一致。 */
export function assertFormalImageReviewRoute(repo, work, asset) {
  if (asset?.assetType !== 'image' || asset.sourceKind !== 'hand-authored' || !/\.svg$/i.test(asset.sourceRef ?? '')) return;
  const policy = readImageRoutePolicy(repo, work);
  if (policy?.formalImageMethod === 'direct-image-generation') {
    throw new WorkflowError(`正式单图 ${asset.assetId} 已冻结直接生图，不能改用 SVG`);
  }
}
