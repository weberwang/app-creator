import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { readTargetRuntimeLayoutRef } from './runtime-layout-evidence.mjs';
import { readAssetTextRestoration } from './asset-text-restoration.mjs';
import { isVisualComponentPath } from './visual-acceptance-evidence.mjs';
import { readApprovedTextTrial, verifyApprovedTextRuntime } from './visual-text-acceptance.mjs';

// 组件用途与文字外观一起冻结，避免复用时将价格、标题和操作标签互换。
const TEXT_TARGET_FIELDS = [
  ['text_node_id', 'textNodeId', 'id'], ['region_id', 'regionId'], ['layout_node_id', 'layoutNodeId'],
  ['parent_layout_node_id', 'parentLayoutNodeId'], ['semantic_role'],
  ['typography_target', 'typographyTarget', 'target_typography', 'targetTypography', 'typography'],
  ['target_bounds', 'targetBounds', 'bounds'], ['content', 'text', 'display_text', 'displayText'],
  ['content_source', 'contentSource', 'source', 'i18n_key', 'i18nKey'], ['dynamic'],
  ['localizable', 'localizable_text', 'localizableText'], ['content_cases', 'contentCases'], ['planned_test_id', 'plannedTestId'],
];

// 字框、换行、对齐和行数取决于容器。同一排版样式只共享字形、度量与绘制参数。
const SHARED_STYLE_FIELDS = ['font_size', 'font_size_unit', 'font_weight', 'font_style', 'line_height',
  'letter_spacing', 'fill', 'stroke', 'shadow'];

/** 在同一冻结布局内按名称复用已确认样式。试装决议包含多个语言用例时逐个比对。 */
function checkNamedStyles(targets, approved) {
  const styles = new Map();
  for (const [id, node] of targets) {
    const target = node.typography_target;
    const name = target?.style_id;
    if (name === undefined) continue;
    if (typeof name !== 'string' || !name.trim() || name !== name.trim()
      || typeof node.semantic_role !== 'string' || !node.semantic_role.trim()) {
      throw new WorkflowError(`文字节点 ${id} 的 style_id 或 semantic_role 无效`);
    }
    // 不用占位字体或待确认属性定义共享样式，防止把猜测推广到其他组件。
    const identity = target.font_identity;
    if (identity?.status !== 'resolved' || typeof identity.family !== 'string' || !identity.family.trim()
      || target.pending_attributes?.length) {
      throw new WorkflowError(`文字节点 ${id} 的共享样式 ${name} 须先确认字体及样式属性`);
    }
    const style = { font_family: identity.family };
    for (const field of SHARED_STYLE_FIELDS) {
      if (target[field] == null) throw new WorkflowError(`文字节点 ${id} 的共享样式 ${name} 缺少 ${field}`);
      style[field] = target[field];
    }
    const first = styles.get(name);
    if (!first) styles.set(name, { id, style });
    else for (const field of Object.keys(style)) {
      if (!isDeepStrictEqual(first.style[field], style[field])) {
        throw new WorkflowError(`文字节点 ${id} 与 ${first.id} 的共享样式 ${name} 在 ${field} 上不一致`);
      }
    }
    // 已确认试装路线会以试装值复验 V3，须先防止试装值偏离命名样式。
    for (const item of approved?.get(id)?.cases ?? []) {
      for (const [field, value] of Object.entries(style)) {
        if (!isDeepStrictEqual(value, item.actual_typography?.[field])) {
          throw new WorkflowError(`文字节点 ${id} 用例 ${item.content_case_id} 的 ${field} 偏离共享样式 ${name}`);
        }
      }
    }
  }
}

/** 提取 LAYOUT 已定的文字目标，试装与正式实测属于各自的交付阶段。 */
function textTargets(manifest) {
  const contract = manifest.scene_reconstruction_contract;
  const decomposition = contract?.text_decomposition ?? contract?.textDecomposition;
  const nodes = decomposition?.text_nodes ?? decomposition?.textNodes;
  if (!Array.isArray(nodes)) return new Map();
  const targets = new Map();
  for (const node of nodes) {
    const fields = TEXT_TARGET_FIELDS.map((names) => [names[0], node?.[names.find((name) => Object.hasOwn(node ?? {}, name))]]);
    const id = fields[0][1];
    if (targets.has(id)) throw new WorkflowError(`文字节点 ${id} 重复，无法逐项核对冻结样式`);
    targets.set(id, Object.fromEntries(fields));
  }
  return targets;
}

/** 核对正式目标的一次采集同时覆盖图片与可见文字组件。 */
function assertWebTrial(report, identity, targets, root) {
  if (report.schemaVersion !== 'web-native-text-readback/1.0' || report.measurementSource !== 'runtime-component'
    || report.visualStage !== 'ASSETS' || typeof report.runId !== 'string' || !report.runId.trim()
    || Object.entries(identity).some(([key, value]) => !isDeepStrictEqual(report[key], value))
    || !Array.isArray(report.nodes)) {
    throw new WorkflowError('ASSETS 文字试装未绑定当前工作项、候选、场景、状态和确认稿');
  }
  const actual = new Map(report.nodes.map((node) => [node?.textNodeId, node]));
  const paths = new Set();
  /** 文字和图片必须位于同一个已冻结的原生目标根。 */
  const withinRoot = (path) => isVisualComponentPath(path) && (path === root || path.startsWith(`${root}/`));
  if (report.formalIntegration.rootComponentPath !== root
    || report.formalIntegration.images.some((image) => !withinRoot(image.componentPath))) {
    throw new WorkflowError('ASSETS 图片消费者未绑定 LAYOUT 冻结的正式目标根');
  }
  if (actual.size !== report.nodes.length || actual.size !== targets.size) throw new WorkflowError('ASSETS 文字试装的节点范围与冻结目标不一致');
  for (const [nodeId, target] of targets) {
    const node = actual.get(nodeId);
    const measurement = node?.measurement;
    if (node?.layoutNodeId !== target.layout_node_id || !withinRoot(node?.componentPath)
      || paths.has(node.componentPath) || measurement?.actual_visible !== true
      || ![measurement.actual_content, measurement.actual_image_path].some((value) => typeof value === 'string' && value.trim())) {
      throw new WorkflowError(`ASSETS 文字节点 ${nodeId} 缺少本次试装的可见内容或实际组件`);
    }
    paths.add(node.componentPath);
  }
}

/** 补核领域清单已登记给当前目标的图像，防止资源评审漏列仍能通过。 */
function verifyDomainImageCoverage(repo, manifest, target, images) {
  const regions = Array.isArray(manifest.coverage_audit?.regions) ? manifest.coverage_audit.regions : [];
  const regionAssets = new Set(regions.filter((region) => region?.scene_id === target.sceneId && region.state_id === target.stateId)
    .flatMap((region) => region.asset_ids ?? [region.asset_id]));
  const captured = new Set(images.map(({ outputRef }) => fileIdentityKey(repo, outputRef.path)));
  for (const asset of Array.isArray(manifest.assets) ? manifest.assets : []) {
    if (!asset || (asset.state_id && asset.state_id !== target.stateId)) continue;
    const scopedToScene = asset.scene_id === target.sceneId && !asset.coverage_region_ids?.length;
    if (!scopedToScene && !regionAssets.has(asset.id)) continue;
    const files = [asset.output_file, ...(Array.isArray(asset.runtime_outputs) ? asset.runtime_outputs : [])];
    for (const file of files) {
      if (typeof file === 'string' && /\.(?:png|webp|jpe?g|gif|avif|svg|bmp|ktx2)$/i.test(file)
        && !captured.has(fileIdentityKey(repo, file))) throw new WorkflowError(`ASSETS 正式图文回读缺少当前领域清单图片 ${file}`);
    }
  }
}

/** ASSETS 文字与图片共用正式接入回读，V3 另取完整运行的公共布局证据。 */
export function webTextReadbackOptions(repo, work, manifest, target, stage) {
  const { targetId, sceneId, stateId, candidateId, referenceTarget, assetReviewRef } = target;
  const targets = textTargets(manifest);
  const hasText = targets.size > 0;
  const contract = manifest.scene_reconstruction_contract;
  const declaredText = contract?.text_decomposition ?? contract?.textDecomposition;
  if (stage === 'ASSETS' && !hasText && declaredText?.applicability === 'has-text') throw new WorkflowError('ASSETS 已声明的文字缺少逐节点还原范围');
  const formalTarget = validateWebTextStage(repo, manifest, target.reviews?.LAYOUTLayout, target);
  const trial = stage === 'ASSETS' && hasText;
  if (!hasText && ['ASSETS', 'V3'].includes(stage) && assetReviewRef?.path
    && readJson(repo, assetReviewRef.path, 'ASSETS 资源评审').textAcceptanceRef !== undefined) {
    throw new WorkflowError('文字试装决议缺少当前目标的文字用例');
  }
  const identity = { stack: work.stack, workItemId: work.workItemId, sceneId, stateId, candidateId, referenceTarget };
  const restored = hasText && ['ASSETS', 'V3'].includes(stage)
    ? readAssetTextRestoration(repo, work, candidateId, {
      stage, entryPaths: [formalTarget.entryPath], assetReviewRef: work.workItemType === 'SCENE' ? assetReviewRef ?? null : work.assetReviewRef,
    })
    : null;
  if (restored) assertWebTrial(restored.report, identity, targets, formalTarget.rootComponentPath);
  if (trial) verifyDomainImageCoverage(repo, manifest, target, restored.report.formalIntegration.images);
  const approvedTextTrial = restored && work.workItemType === 'SCENE' ? readApprovedTextTrial(repo, work, target, restored, targets, manifest) : null;
  if (approvedTextTrial) checkNamedStyles(targets, approvedTextTrial);
  const runtimeEvidenceRef = trial ? restored.ref
    : stage === 'V3' ? readTargetRuntimeLayoutRef(repo, work, targetId) : null;
  if (stage === 'V3' && approvedTextTrial) {
    verifyApprovedTextRuntime(repo, work, identity, restored.report.runId, runtimeEvidenceRef, approvedTextTrial);
  }
  return {
    requireNativeTextReadback: trial || stage === 'V3',
    ...(approvedTextTrial ? { approvedTextTrial } : {}),
    textTrialRunId: stage === 'V3' ? restored?.report?.runId : undefined,
    textReadbackIdentity: {
      ...identity,
      ...(trial ? { visualStage: 'ASSETS' } : {}), runtimeEvidenceRef,
    },
  };
}

/** 核对 LAYOUT 冻结的接入目标、文字样式及适用节点。 */
export function validateWebTextStage(repo, manifest, layoutReviewRef, { candidateId, sceneId, stateId, referenceTarget }, { requireFormalTarget = false } = {}) {
  const current = textTargets(manifest);
  if (!layoutReviewRef?.path && !current.size && !requireFormalTarget) return;
  const review = readJson(repo, layoutReviewRef?.path, 'LAYOUT 文字布局确认');
  const reference = review.layoutSpecRef;
  if (!reference && !current.size && !requireFormalTarget) return;
  if (!reference?.path || !/^[a-f0-9]{64}$/.test(reference.sha256 ?? '')) throw new WorkflowError('LAYOUT 文字布局确认须用 layoutSpecRef 冻结目标清单');
  const path = requireFile(repo, reference.path, 'LAYOUT 文字目标清单');
  const bytes = readFileSync(repoPath(repo, path).absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== reference.sha256) throw new WorkflowError('LAYOUT 文字目标清单摘要已变化');
  const frozen = JSON.parse(bytes.toString('utf8'));
  const upstream = textTargets(frozen);
  if (!upstream.size && !current.size && !requireFormalTarget) return;
  const target = frozen.reference_target;
  const conditions = frozen.scene_reconstruction_contract?.target_conditions;
  if (frozen.visualStage !== 'LAYOUT' || frozen.candidateVersion !== candidateId || target?.original_file !== referenceTarget.path
    || String(target?.target_sha256 ?? '').replace(/^sha256:/, '') !== referenceTarget.sha256
    || conditions?.scene_id !== sceneId || (stateId !== undefined && conditions?.state_id !== stateId)) {
    throw new WorkflowError('LAYOUT 文字目标清单未绑定当前候选、场景、状态和已确认目标');
  }
  const differences = [];
  for (const nodeId of new Set([...upstream.keys(), ...current.keys()])) {
    const before = upstream.get(nodeId);
    const after = current.get(nodeId);
    if (!before || !after) differences.push(`文字节点 ${nodeId} 缺少 LAYOUT 目标或当前交接`);
    else for (const [field, value] of Object.entries(before)) {
      if (!isDeepStrictEqual(value, after[field])) differences.push(`文字节点 ${nodeId} 的 ${field} 已偏离 LAYOUT 冻结目标`);
    }
  }
  if (differences.length) throw new WorkflowError(differences.join('；'));
  checkNamedStyles(upstream);
  const formalTarget = frozen.formalTarget;
  if (typeof formalTarget?.entryPath !== 'string' || !isVisualComponentPath(formalTarget.rootComponentPath)) {
    throw new WorkflowError('LAYOUT 文字布局规格缺少 formalTarget 正式入口和组件根');
  }
  repoPath(repo, formalTarget.entryPath, 'LAYOUT 正式视觉入口');
  return formalTarget;
}
