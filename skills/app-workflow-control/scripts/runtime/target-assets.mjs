import { createReviewReader } from './stage5-review-records.mjs';
import { ASSET_METHODS } from './target-components.mjs';
import { WorkflowError } from './io.mjs';
import { loadProfile, requireOneOf, requireText } from './validation.mjs';
import { productionIdentity } from './production-scope.mjs';
import { assetLayer, checkBackgroundOptions, PIXEL_LIMIT } from './target-preview-assets.mjs';
import { renderTargetPreview } from './target-preview.mjs';
import { checkSliceAsset } from './target-nine-slice.mjs';
import { renderBackgroundPreviews } from './target-background-previews.mjs';
import { assertProducedAfter, readTargetJson, requireEqual, saveTargetJson, saveTargetPng } from './target-records.mjs';

/** 同一母稿可能被数十个组件沿用。核对一次原始清单和分组，缓存只在本次检查内有效。 */
function loadOrigin(repo, ref, sources, label) {
  const key = JSON.stringify([ref?.path, ref?.sha256]);
  if (sources.has(key)) return sources.get(key);
  const proof = readTargetJson(repo, ref, label + ' 原始素材来源');
  const origin = { proof };
  if (Array.isArray(proof?.assets) && proof.tasksRef && proof.groupsRef) {
    const tasks = readTargetJson(repo, proof.tasksRef, label + ' 原始制作任务');
    const groups = readTargetJson(repo, proof.groupsRef, label + ' 原始生产分组');
    if (!tasks?.workItemId || groups?.workItemId !== tasks.workItemId || !Array.isArray(tasks.tasks)
        || !Array.isArray(groups.groups)) throw new WorkflowError(label + ' 原始素材清单与制作任务或分组不一致');
    origin.tasks = new Map(tasks.tasks.map(task => [task.componentId, task]));
    origin.groups = new Map(groups.groups.map(group => [group.id, group]));
    origin.workItemId = tasks.workItemId;
  } else if (!proof?.workItemId || !proof.stack || !Array.isArray(proof.groupIds) || !proof.groupIds.length
      || !Array.isArray(proof.outputs) || !loadProfile(repo, proof.stack).evidenceRequirements.assetImport?.includes(proof.category)
      || ['status', 'verdict'].some(field => proof[field] !== undefined && proof[field] !== 'PASS')
      || ['decision', 'userMessageRef', 'confirmedBy'].some(field => Object.hasOwn(proof, field))) {
    throw new WorkflowError(label + ' 原始素材来源须为该技术栈的正式导入报告或 V2.3 素材清单');
  }
  sources.set(key, origin);
  return origin;
}

/** 历史资产可迁入新目录，原始任务、生产记录与消费组仍须指向同一份资产。 */
function checkReuse(repo, record, task, sources) {
  requireText(record.reason, task.name + ' 复用适配依据');
  const { proof, tasks, groups, workItemId } = loadOrigin(repo, record.sourceRef, sources, task.name);
  const hash = record.assetRef.sha256;
  if (!tasks) {
    if (!proof.outputs.some(ref => ref?.path && ref.sha256 === hash)) {
      throw new WorkflowError(task.name + ' 不属于所引用的原始素材导入清单');
    }
    return;
  }
  const prior = proof.assets.find(item => item?.assetRef?.sha256 === hash);
  const job = tasks.get(prior?.componentId);
  const art = groups.get(job?.groupId)?.art?.find(row => row.target === job.artTarget && row.kind === 'asset');
  if (!prior || !job || !art) throw new WorkflowError(task.name + ' 原始素材没有对应的任务和消费组');
  const previous = readTargetJson(repo, prior.recordRef, task.name + ' 历史生产记录');
  requireOneOf(previous.kind, ['asset-production', 'asset-reuse'], task.name + ' 原始素材记录类型');
  requireEqual(previous.workItemId, workItemId, task.name + ' 原始工作项');
  requireEqual(previous.componentId, prior.componentId, task.name + ' 原始组件');
  requireEqual(previous.assetRef, prior.assetRef, task.name + ' 被复用素材');
  requireEqual(art.assetRef, prior.assetRef, task.name + ' 原始消费记录');
  requireEqual(previous.tasksRef, proof.tasksRef, task.name + ' 原始任务来源');
}

/** 美术生产和存量复用各有独立依据。只声明一个文件名或填写文字说明不能代替素材交付。 */
function checkRecord(repo, work, tasksRef, task, row, { historical, registering }, sources) {
  const record = readTargetJson(repo, row.recordRef, task.name + ' 素材生产或复用记录');
  requireOneOf(record.kind, ['asset-production', 'asset-reuse'], task.name + ' 正式生产记录类型');
  if (record.componentId !== task.componentId || record.workItemId !== work.workItemId) {
    throw new WorkflowError(task.name + ' 素材记录未绑定当前工作项和组件');
  }
  requireEqual(record.tasksRef, tasksRef, task.name + ' 制作任务和区域参考');
  requireEqual(record.assetRef, row.assetRef, task.name + ' 正式产物');
  if (record.kind === 'asset-reuse') {
    checkReuse(repo, record, task, sources);
  } else {
    if (registering) assertProducedAfter(repo, tasksRef, row.assetRef, task.name + ' 新素材');
    requireText(record.prompt, task.name + ' 实际制作要求');
    requireOneOf(record.method, ASSET_METHODS, '正式素材方式');
    requireEqual(record.method, task.production.method, task.name + ' 对应的 V2.2 制作方式');
    requireEqual(record.masterRef, task.masterRef, task.name + ' 制作所用完整效果图');
    requireEqual(record.region, task.region, task.name + ' 制作所用局部参考');
    if (['artist-export', 'animation-frame', 'svg-to-png'].includes(record.method) && !historical) {
      productionIdentity(repo, record.sourceRef, task.name + ' 原始制作源');
    }
  }
}

/** 按拆解任务而非文件名一一核对，组内复用同一张图也要明确其实际用途。 */
export function checkTargetAssets(repo, work, data, layout, tasksRef, rows, options = {}) {
  if (!Array.isArray(rows) || rows.length !== layout.tasks.length || new Set(rows.map(row => row?.componentId)).size !== rows.length) {
    throw new WorkflowError('独立素材清单须逐一对应 V2.2 制作任务，不能遗漏或重复');
  }
  const tasks = new Map(layout.tasks.map(task => [task.componentId, task]));
  const groups = new Map(data.groups.map(group => [group.id, group]));
  const sources = new Map();
  for (const row of rows) {
    const task = tasks.get(row?.componentId);
    if (!task) throw new WorkflowError('素材不属于已拆解的组件');
    const art = groups.get(task.groupId)?.art?.find(entry => entry.target === task.artTarget);
    if (art?.kind !== 'asset') throw new WorkflowError('素材缺少唯一对应的显示组件 ' + task.componentId);
    requireEqual(row.assetRef, art.assetRef, task.name + ' 正式组的素材');
    if (row.assetRef.sha256 === task.masterRef.sha256 || row.assetRef.sha256 === task.region.imageRef.sha256) {
      throw new WorkflowError('禁止整张效果图充当独立组件 ' + task.name);
    }
    if (!options.historical) productionIdentity(repo, row.assetRef, task.name + ' 正式素材');
    requireEqual(row.transparent, task.production.transparent, task.name + ' 透明背景要求');
    checkBackgroundOptions(row, task.production, task.name);
    if (row.nineSlice !== undefined || task.production.slicePolicy !== undefined) {
      const component = layout.components.find(item => item.id === row.componentId);
      checkSliceAsset(row, task.production, component.bounds, task.name);
    }
    checkRecord(repo, work, tasksRef, task, row, options, sources);
  }
}

/** 在提交清单时检查全部原件尺寸。仅差异态出现的资产也必须能按正式规则装配。 */
export async function saveTargetAssets(repo, work, directory, data, layout, tasksRef, spec, stateId) {
  const { assets } = spec;
  checkTargetAssets(repo, work, data, layout, tasksRef, assets, { registering: true });
  if (assets.length) {
    const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
    const read = createReviewReader();
    for (const row of assets) {
      const task = layout.tasks.find(item => item.componentId === row.componentId);
      const component = layout.components.find(item => item.id === row.componentId);
      // 底图整帧必须不透明，独立装饰须保留透明边缘。代表态和差异态均在登记时验证。
      if (task.production.background !== undefined || task.production.backgroundLayer !== undefined) {
        await assetLayer(sharp, read, repo, row, component.bounds, component.name, task.production);
        continue;
      }
      const { bytes } = read(repo, row.assetRef, task.name, 64 * 1024 * 1024);
      const original = await sharp(bytes, { limitInputPixels: PIXEL_LIMIT, failOn: 'error' }).metadata();
      const source = row.frame ?? original;
      if (source.width !== task.production.width || source.height !== task.production.height) {
        throw new WorkflowError(task.name + ' 实际素材或选帧尺寸与制作任务不符');
      }
      if (!component.stateIds.includes(stateId)) await assetLayer(sharp, read, repo, row, component.bounds, component.name);
    }
  }
  const groupsRef = await saveTargetJson(repo, directory + '/assets/groups.json', data);
  const manifestRef = await saveTargetJson(repo, directory + '/assets/manifest.json', { tasksRef, groupsRef, assets });
  return { manifestRef, groupsRef };
}

/** 预览只能由冻结的实际源和布局生成，命令不接受调用者自备的拼图、合成截图或图层顺序。 */
export async function assembleTarget(repo, directory, context) {
  const { brief, layout, data, assets } = context;
  const { viewport, safeArea, stateId } = brief;
  const { components, nodes } = layout;
  const { assembled, annotation } = await renderTargetPreview({
    repo, viewport, safeArea, components, nodes, groups: data.groups, stateId, assets,
  });
  return {
    assembledPreviewRef: await saveTargetPng(repo, directory + '/preview/assembled.png', assembled),
    annotationRef: await saveTargetPng(repo, directory + '/preview/layout-annotation.png', annotation),
    ...await renderBackgroundPreviews(repo, directory, layout, assets),
  };
}
