import { hasPreciseApproval } from './approval.mjs';
import { readFileSync } from 'node:fs';
import { readJson, repoPath, requireFile, WorkflowError } from './io.mjs';

/** 将阶段引用和确认文件绑定到相同路径及内容，阻止换稿后沿用旧决定。 */
function sameRef(repo, actual, expected, label, identity) {
  if (identity(repo, actual, label) !== identity(repo, expected, label) || actual.sha256 !== expected.sha256) {
    throw new WorkflowError(`Taro ${label} 未绑定当前文件`);
  }
}

/** 验证用户确认中包含当前阶段所用的证据身份。 */
function confirmRef(repo, work, stage, field, expected, identity) {
  const review = readJson(repo, identity(repo, work.visual.reviews?.[stage], `Taro ${stage} 确认`), `Taro ${stage} 确认`);
  sameRef(repo, review[field], expected, `${stage} 确认 ${field}`, identity);
  if (work.workItemType === 'DISPLAY_LAYER' && (review.hostId !== work.visual.hostId || review.layerType !== work.visual.layerType)) {
    throw new WorkflowError(`Taro ${stage} 确认未绑定当前宿主或层类型`);
  }
}

/** 非空字段应来自真实工程配置或执行记录。 */
function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowError(`Taro ${label} 必须为非空字符串`);
}

/** 结合公共 Figma 确认校验 Taro 工程与各阶段证据。 */
export function validateTaro(repo, work, stage, doc, identity, { historical = false } = {}) {
  if (!['PAGE', 'DISPLAY_LAYER'].includes(work.workItemType)) throw new WorkflowError('Taro 视觉合同仅适用于 PAGE 或 DISPLAY_LAYER');
  const profile = readJson(repo, identity(repo, doc.platformProfileRef, 'Taro 平台配置'), 'Taro 平台配置');
  if (profile.schemaVersion !== '1.0' || !['weapp', 'h5'].includes(profile.platform)) throw new WorkflowError('Taro 平台配置必须指定 weapp 或 h5');
  for (const key of ['taroVersion', 'framework', 'buildTool']) text(profile[key], key);
  confirmRef(repo, work, 'V2', 'platformProfileRef', doc.platformProfileRef, identity);
  if (stage === 'V2') return;

  const layout = readJson(repo, identity(repo, doc.layoutSpecRef, 'Taro 布局规格'), 'Taro 布局规格');
  if (layout.schemaVersion !== '1.0' || layout.objectId !== work.visual.objectId) throw new WorkflowError('Taro 布局规格未绑定当前对象');
  sameRef(repo, layout.platformProfileRef, doc.platformProfileRef, '布局平台', identity);
  sameRef(repo, layout.figmaDesignRef, doc.figmaDesignRef, '布局设计稿', identity);
  if (!Array.isArray(layout.nodes) || !layout.nodes.length) throw new WorkflowError('Taro 布局规格缺少节点');
  if (stage === 'LAYOUT') return;

  const source = requireFile(repo, layout.sourcePath, 'Taro 正式布局源');
  const snapshot = identity(repo, doc.layoutSourceRef, 'Taro 正式布局源快照');
  if (repoPath(repo, source).relative === repoPath(repo, snapshot).relative) throw new WorkflowError('Taro 可变布局源不能充当冻结快照');
  // 当前阶段检查真实源码，历史复核使用冻结身份以允许后续增量修改。
  if (!historical && !readFileSync(repoPath(repo, source).absolute).equals(readFileSync(repoPath(repo, snapshot).absolute))) throw new WorkflowError('Taro 正式布局源与冻结快照不一致');
  const assets = readJson(repo, identity(repo, doc.assetManifestRef, 'Taro 资源清单'), 'Taro 资源清单');
  if (assets.schemaVersion !== '1.0' || assets.objectId !== work.visual.objectId || !Array.isArray(assets.items)) throw new WorkflowError('Taro 资源清单未绑定当前对象');
  sameRef(repo, assets.platformProfileRef, doc.platformProfileRef, '资源平台', identity);
  sameRef(repo, assets.layoutSpecRef, doc.layoutSpecRef, '资源布局', identity);
  if (!assets.items.length) text(assets.nativeOnlyReason, '无外部资源原因');
  const ids = new Set();
  for (const item of assets.items) {
    text(item?.id, '资源 id');
    if (ids.has(item.id)) throw new WorkflowError('Taro 资源 id 重复');
    ids.add(item.id);
    for (const field of ['sourceRef', 'runtimeRef', 'registrationRef']) identity(repo, item[field], `Taro 资源 ${item.id} ${field}`);
  }
  confirmRef(repo, work, 'ASSETS', 'assetManifestRef', doc.assetManifestRef, identity);
  if (stage !== 'V3') return;

  const runtime = readJson(repo, identity(repo, doc.runtimeContextRef, 'Taro 运行上下文'), 'Taro 运行上下文');
  for (const [key, expected] of Object.entries({ schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, candidateId: work.visual.candidateId, platform: profile.platform })) {
    if (runtime[key] !== expected) throw new WorkflowError(`Taro 运行上下文 ${key} 未绑定当前对象或平台`);
  }
  const environments = { weapp: ['wechat-devtools', 'wechat-device'], h5: ['web-browser'] };
  if (!environments[profile.platform].includes(runtime.environment)) throw new WorkflowError('Taro 运行环境与平台不一致');
  if (!['development', 'production'].includes(runtime.buildKind)) throw new WorkflowError('Taro 构建类型无效');
  if (runtime.environment === 'wechat-device' && (!work.action?.effects?.includes('device') || !hasPreciseApproval(work) || runtime.deviceTarget !== work.action.target || runtime.approvalUserMessageRef !== work.action.approval?.userMessageRef)) {
    throw new WorkflowError('Taro 真机运行缺少当前目标的明确 device 授权');
  }
  for (const field of ['platformProfileRef', 'layoutSpecRef', 'layoutSourceRef', 'assetManifestRef']) sameRef(repo, runtime[field], doc[field], `运行上下文 ${field}`, identity);
  const build = readJson(repo, identity(repo, runtime.buildIdentityRef, 'Taro 构建身份'), 'Taro 构建身份');
  if (build.schemaVersion !== '1.0' || build.platform !== profile.platform || build.buildKind !== runtime.buildKind) throw new WorkflowError('Taro 构建身份与平台或类型不一致');
  text(build.sourceRevision, '构建源码版本');
  for (const field of ['platformProfileRef', 'layoutSpecRef', 'layoutSourceRef', 'assetManifestRef']) sameRef(repo, build[field], doc[field], `构建身份 ${field}`, identity);
  for (const field of ['artifactRef', 'buildLogRef']) identity(repo, build[field], `Taro 构建 ${field}`);
  for (const field of ['runEvidenceRef', 'interactionEvidenceRef']) identity(repo, runtime[field], `Taro 运行 ${field}`);
  if (work.workItemType === 'DISPLAY_LAYER') {
    if (runtime.hostId !== work.visual.hostId || runtime.layerType !== work.visual.layerType) throw new WorkflowError('Taro 运行上下文未绑定显示层宿主');
    for (const action of ['open', 'close', 'focus-restore']) {
      const matches = Array.isArray(runtime.interactions) ? runtime.interactions.filter((item) => item?.action === action) : [];
      if (matches.length !== 1) throw new WorkflowError(`Taro 显示层缺少唯一的 ${action} 记录`);
      if (matches[0].status === 'PASS') identity(repo, matches[0].evidenceRef, `Taro ${action} 证据`);
      else if (matches[0].status !== 'NOT_APPLICABLE' || typeof matches[0].reason !== 'string' || !matches[0].reason.trim()) throw new WorkflowError(`Taro ${action} 须提供通过证据或不适用原因`);
    }
  }
  confirmRef(repo, work, 'V3', 'runtimeContextRef', doc.runtimeContextRef, identity);
}
