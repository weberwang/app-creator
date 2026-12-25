import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { requireOneOf, requireText } from './validation.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { sameFoundationProject } from './project-baseline-reuse.mjs';
import { readBoundProductionScope } from './production-scope.mjs';
import { readTargetJson, requireEqual } from './target-records.mjs';
import { assertIndependentModuleDrafts } from './visual-baseline-identity.mjs';
import { assertFrozenModulePlan } from './module-stages.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, imageType, readReferenced, registeredSlot } from './stage5-review-records.mjs';
import { listGenericWorkshopReviewResults } from './stage5-review-tools.mjs';
import { requireArtDecision } from './stage4-art-review.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { verifyTuningReference } from './visual-tuning.mjs';

/** 一个模块一轮只有一个专项槽，避免临时换审阅号绕过退回或重置。 */
const card = { stage: 'V2', kind: 'module-art-design', reviewId: 'module-art-design' };
/** 分类用于比对同一资产的来源，不要求每个模块穷举项目的所有美术门类。 */
const categories = ['character', 'scene', 'building', 'prop', 'ui', 'effect', 'other'];

/** 有现成定稿且没有差异的条目只进入简报，不再次出现在待审清单中。 */
function needsApproval(row) {
  return !row.source || row.difference !== undefined;
}

/** 允许空范围。差异必须写明原版本及消费方的处理方式，不能以同名覆盖旧图。 */
function declarations(work, plan) {
  if (plan?.artDirection === undefined) return [];
  const rows = plan.artDirection;
  if (!Array.isArray(rows) || (!work.visual && rows.length)) throw new WorkflowError('artDirection 须为显示模块的专项设定数组');
  const ids = new Set();
  for (const row of rows) {
    requireText(row?.assetId, '专项设定 assetId');
    if (ids.has(row.assetId) || row.assetId.trim() !== row.assetId || row.assetId.length > 200) {
      throw new WorkflowError('专项设定 assetId 须唯一、无首尾空白且不超过 200 字');
    }
    ids.add(row.assetId);
    requireOneOf(row.category, categories, '专项设定 category');
    requireText(row.usage, row.assetId + ' 在本模块的实际用途 usage');
    if (row.source !== undefined) requireText(row.source?.workItemPath, '专项设定来源 workItemPath');
    if (row.difference === undefined) {
      if (row.impact !== undefined) throw new WorkflowError('仅共享设定换版需要 impact');
      continue;
    }
    requireText(row.difference, row.assetId + ' 换版差异 difference');
    if (!row.source || !Array.isArray(row.impact)) throw new WorkflowError('专项设定换版须提供 source 与消费者影响清单 impact');
    const consumers = new Set();
    for (const item of row.impact) {
      requireText(item?.workItemId, '受影响工作项 workItemId');
      requireText(item.action, '消费者沿用或迁移安排 action');
      if (consumers.has(item.workItemId)) throw new WorkflowError('专项设定的消费者影响登记重复');
      consumers.add(item.workItemId);
    }
  }
  if (rows.filter(needsApproval).length > 100) throw new WorkflowError('V2.0 单批新增或换版设定不得超过 100 项');
  return rows;
}

/** V1 的实际批准、冻结方案与项目视觉版本共同决定专项的适用范围。 */
function signedPlan(repo, work) {
  assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
  const plan = assertFrozenModulePlan(repo, work, undefined, { historical: true });
  readReferenced(repo, work.globalVisualBaselineRef, 'V2.0 全局视觉基线');
  return plan;
}

/** 统一校验送审原件和已确认原件，禁止使用阶段四代表稿、旧版本副本或漏项图片。 */
function verifyBatch(repo, work, rows, manifest) {
  const pending = new Map(rows.filter(needsApproval).map(row => [row.assetId, row]));
  if (!pending.size || manifest?.schemaVersion !== '1.0' || manifest.workItemId !== work.workItemId
    || Object.keys(card).some(key => manifest[key] !== card[key]) || manifest.mode !== 'all'
    || !Array.isArray(manifest.items) || manifest.items.length !== pending.size) {
    throw new WorkflowError('V2.0 须用 module-art-design 整批确认且仅确认本轮新增或差异设定');
  }
  requireEqual(manifest.modulePlanRef, work.visual.modulePlanRef, 'V2.0 模块方案');
  requireEqual(manifest.globalVisualBaselineRef, work.globalVisualBaselineRef, 'V2.0 全局视觉基线');
  const hashes = new Set(rows.map(row => row.source?.imageRef?.sha256).filter(Boolean));
  for (const item of manifest.items) {
    if (!pending.delete(item?.id)) throw new WorkflowError('V2.0 设定 id 重复或不在本轮待审范围');
    requireText(item.description, '专项设定 ' + item.id + ' 说明');
    if (item.tuningRef) verifyTuningReference(repo, work, item);
    imageType(readReferenced(repo, item.image, 'V2.0 设定原图 ' + item.id, 15 * 1024 * 1024).bytes);
    if (hashes.has(item.image.sha256)) throw new WorkflowError('V2.0 不得将已确认原图或重复图片作为新设定');
    hashes.add(item.image.sha256);
    for (const ref of item.artifacts ?? []) readReferenced(repo, ref, 'V2.0 源文件');
  }
  assertIndependentModuleDrafts(repo, work, manifest.items.map(item => item.image));
}

/** 卡槽即项目登记依据。只读取当前工作项的固定槽，不另建可独立改写的资产状态表。 */
function approval(repo, work) {
  const path = getWorkSource(work);
  if (!path) throw new WorkflowError('V2.0 须从实际工作项核对专项设定');
  const slot = registeredSlot(bindingFor(repo, path, work, undefined, card));
  if (!slot?.decisionRef) return;
  const binding = bindingFor(repo, path, work, slot.manifestRef, card);
  const decision = currentDecision(binding, currentSlot(binding));
  if (decision?.decision !== 'APPROVED' || decision.reviewId !== card.reviewId) return;
  const manifest = readTargetJson(repo, slot.manifestRef, 'V2.0 已确认专项清单');
  if (consumesReview(manifest, slot.invalidInputs ?? [])) throw new WorkflowError('V2.0 专项设定上游已失效');
  return { decisionRef: slot.decisionRef, manifest };
}

/** 原模块续作只从控制器保存的变更归档取回曾经批准的原件，不能指定任意历史目录。 */
function sourceVersion(repo, source, ref) {
  const active = approval(repo, source);
  if (isDeepStrictEqual(active?.decisionRef, ref) && active) return { source, ...active };
  for (const event of (source.transitionHistory ?? []).slice().reverse()) {
    if (!event.moduleChangeRef) continue;
    const old = readTargetJson(repo, event.moduleChangeRef, '专项设定来源归档').work;
    if (old?.workItemId !== source.workItemId || old.projectId !== source.projectId || old.stack !== source.stack
      || old.visual?.objectId !== source.visual.objectId || !old.visual?.functionBaselineRef) continue;
    const archived = approval(repo, bindWorkSource(old, getWorkSource(source)));
    if (archived && isDeepStrictEqual(archived.decisionRef, ref)) return { source: old, ...archived };
  }
  throw new WorkflowError('专项设定来源缺少当前有效的 V2.0 批准或引用版本已变化');
}

/** 逐版本追溯差异所依据的原件。同一批多项复用共享读取，禁止引用其他项目或循环背书。 */
function resolveSource(repo, work, row, cache) {
  const { workItemPath, decisionRef, imageRef } = row.source;
  const path = repoPath(repo, workItemPath, '专项设定来源工作项').relative;
  const key = JSON.stringify([path, decisionRef?.path, decisionRef?.sha256]);
  if (!cache.has(key)) {
    const peer = bindWorkSource(readJson(repo, path, '专项设定来源工作项'), path);
    if (peer.projectId !== work.projectId || peer.stack !== work.stack) throw new WorkflowError('专项设定须引用同一项目和技术栈的批准版本');
    requireEqual(peer.foundationVisualRef, work.foundationVisualRef, '专项设定项目视觉来源');
    if (peer.workItemType === 'FOUNDATION') {
      const foundation = readTargetJson(repo, work.foundationVisualRef, '基础视觉冻结清单');
      if (peer.globalState !== 'COMPLETE' || !sameFoundationProject(repo, peer, work) || foundation.foundationWorkItemPath !== path) {
        throw new WorkflowError('角色设定须引用本项目已完成的基础工程');
      }
      const { manifest } = requireArtDecision(repo, path, peer, decisionRef, 'global-character-design');
      cache.set(key, { owner: peer.workItemId, items: manifest.items });
    } else {
      if (peer.stageId !== 'scene-production' || !peer.visual) throw new WorkflowError('专项设定来源须为正式显示模块');
      const { source, manifest } = sourceVersion(repo, peer, decisionRef);
      requireEqual(source.foundationVisualRef, work.foundationVisualRef, '专项设定来源版本');
      const rows = declarations(source, signedPlan(repo, source));
      verifyBatch(repo, source, rows, manifest);
      cache.set(key, { owner: source.workItemId, items: manifest.items, rows });
    }
  }
  const { owner, items, rows } = cache.get(key);
  const item = items.find(entry => entry.id === row.assetId);
  const declaration = rows?.find(entry => entry.assetId === row.assetId);
  if (!item || (rows ? declaration?.category : 'character') !== row.category) throw new WorkflowError('共享设定 assetId 或类别与原批准项不匹配');
  requireEqual(imageRef, item.image, '专项设定原图 ' + row.assetId);
  if (declaration?.source) {
    // 同一资产换版只能向前追溯，重复出现同一决定意味着来源链出现环。
    const marker = key + ':' + row.assetId;
    if (cache.get(marker) === 'checking') throw new WorkflowError('专项设定版本引用形成循环');
    if (!cache.has(marker)) {
      cache.set(marker, 'checking');
      resolveSource(repo, work, declaration, cache);
      cache.set(marker, 'checked');
    }
  }
  return owner;
}

/** 合并标准工作项目录与本批自定义路径。消费方只从已冻结的方案反查，不把未确认草案作为依赖。 */
function projectConsumers(repo, work, includeCurrent = false) {
  const peers = new Map(projectWorkItems(repo, work, ['SCENE', 'PAGE', 'DISPLAY_LAYER', 'FOUNDATION'])
    .map(({ path, work: peer }) => [path, peer]));
  const foundation = work.foundationVisualRef && readTargetJson(repo, work.foundationVisualRef, '共享设定基础视觉来源');
  const paths = [...(readBoundProductionScope(repo, work)?.scope.versionVisual?.workItemPaths ?? []),
    ...(work.productionDependencies ?? []).map(item => item.workItemRef.path), foundation?.foundationWorkItemPath,
    ...(includeCurrent ? [getWorkSource(work)] : [])];
  for (const path of paths) {
    // 总范围可包含尚未启动的后续模块，只核对已经落盘的工作项。
    if (path && !peers.has(path) && existsSync(repoPath(repo, path).absolute)) peers.set(path, readJson(repo, path, '美术设定消费方'));
  }
  const result = [];
  for (const [path, peer] of peers) {
    if ((!includeCurrent && peer.workItemId === work.workItemId) || peer.projectId !== work.projectId || peer.stack !== work.stack
      || !isDeepStrictEqual(work.foundationVisualRef, peer.foundationVisualRef)) continue;
    if (peer.workItemType === 'FOUNDATION') {
      if (foundation?.foundationWorkItemPath !== path || peer.globalState !== 'COMPLETE') continue;
      for (const item of listGenericWorkshopReviewResults(repo, path, peer, { dependenciesOnly: true })) {
        if (item.kind === 'global-character-design' && item.decision === 'APPROVED') {
          result.push({ path, owner: peer.workItemId, approved: item.items, decisionRef: item.decisionRef });
        }
      }
    } else if (peer.visual?.functionBaselineRef && peer.visual.modulePlanRef) {
      const plan = readTargetJson(repo, peer.visual.modulePlanRef, '共享设定消费方案');
      if (!plan.artDirection?.length) continue;
      const approved = approval(repo, bindWorkSource(peer, path));
      result.push({ path, owner: peer.workItemId, rows: plan.artDirection, approved: approved?.manifest.items,
        decisionRef: approved?.decisionRef });
    }
  }
  return result;
}

/** 按来源决定区分同一资产的不同版本，新版本不接管仍然引用旧版的消费者。 */
function consumersOf(peers, owner, row) {
  const affected = new Set([owner]);
  for (const peer of peers) {
    if (peer.rows?.some(item => item.assetId === row.assetId && isDeepStrictEqual(item.source?.decisionRef, row.source.decisionRef))) {
      affected.add(peer.owner);
    }
  }
  return affected;
}

/** 目录只返回可直接填入方案的已批版本，按整卡缓存验签，所有现役模块共享同一套反查结果。 */
export function listProjectArt(repo, work) {
  if (!work.foundationVisualRef) throw new WorkflowError('请先绑定当前项目的基础视觉冻结清单 foundationVisualRef，再查询共享美术设定');
  const peers = projectConsumers(repo, work, true);
  const cache = new Map();
  const result = [];
  for (const peer of peers) {
    for (const item of peer.approved ?? []) {
      const declaration = peer.rows?.find(row => row.assetId === item.id);
      const source = { workItemPath: peer.path, decisionRef: peer.decisionRef, imageRef: item.image };
      const row = { assetId: item.id, category: declaration?.category ?? 'character',
        usage: declaration?.usage ?? item.description ?? item.title, source };
      resolveSource(repo, work, row, cache);
      result.push({ ...row, consumers: [...consumersOf(peers, peer.owner, row)].sort() });
    }
  }
  return result;
}

/** 在签署前复查并行模块新增的消费者。已签署版本保留当时范围，后续新消费者不会反向废止旧决定。 */
function validateSources(repo, work, rows, checkImpact, previous) {
  const cache = new Map();
  const peers = checkImpact && rows.some(needsApproval) ? projectConsumers(repo, work) : [];
  for (const row of rows) {
    const owner = row.source && resolveSource(repo, work, row, cache);
    if (!checkImpact || !needsApproval(row)) continue;
    if (previous) {
      // 重发整卡会轮换全部图页的批准身份，即使仅一张改图，也要保护本批其余图页的既有消费者。
      const affected = consumersOf(peers, work.workItemId, { assetId: row.assetId, source: previous });
      affected.delete(work.workItemId);
      if (affected.size) throw new WorkflowError(row.assetId + ' 已被其他模块消费，须在 V1 声明差异和影响后换版：' + [...affected].join('、'));
    }
    if (!row.source) {
      const prior = peers.find(peer => peer.approved?.some(item => item.id === row.assetId));
      if (prior) throw new WorkflowError(row.assetId + ' 已由 ' + prior.owner + ' 确认，请引用 source，仅差异需要送审');
      continue;
    }
    const affected = consumersOf(peers, owner, row);
    for (const item of row.impact) affected.delete(item.workItemId);
    if (affected.size) throw new WorkflowError(row.assetId + ' 换版 impact 遗漏消费者：' + [...affected].join('、'));
  }
}

/** V1 只登记玩法实际需要的设定与复用来源，不提前要求新图。 */
export function assertModuleArtPlan(repo, work, plan) {
  const rows = declarations(work, plan);
  if (rows.length && work.visual.stage === 'V1') validateSources(repo, work, rows, true);
}

/** 审阅只显示增量，原版、变化与影响说明由已冻结方案投影到展示副本。 */
export function validateModuleArtReview(repo, work, manifest, items) {
  const rows = declarations(work, signedPlan(repo, work));
  verifyBatch(repo, work, rows, manifest);
  const previous = approval(repo, work);
  validateSources(repo, work, rows, !isDeepStrictEqual(previous?.manifest, manifest), previous);
  for (const item of items ?? []) {
    const row = rows.find(entry => entry.assetId === item.id);
    item.description = [item.description, '本模块用途：' + row.usage, ...(row.source ? [
      '原版：' + row.source.imageRef.path, '本轮差异：' + row.difference,
      ...row.impact.map(impact => '影响 ' + impact.workItemId + '：' + impact.action),
    ] : [])].join('\n\n');
    item.descriptionHtml = renderWorkshopMarkdown(item.description);
  }
}

/** 复用与首次确认汇成同一份按 V1 顺序排列的图源登记，供状态指令、V2.1 和三维交接使用。 */
export function moduleArtStatus(repo, work, plan) {
  if (!work.visual?.modulePlanRef || work.visual.stage === 'V1') return;
  const rows = declarations(work, plan ?? readTargetJson(repo, work.visual.modulePlanRef, 'V1 专项设定范围'));
  if (!rows.length) return;
  const pending = rows.filter(needsApproval);
  const current = pending.length ? approval(repo, work) : undefined;
  validateSources(repo, work, rows, !current && work.visual.stage === 'V2');
  if (current) verifyBatch(repo, work, rows, current.manifest);
  const references = [];
  for (const row of rows) {
    const { assetId, category, usage } = row;
    if (needsApproval(row) && !current) continue;
    const source = needsApproval(row) ? { workItemPath: getWorkSource(work), decisionRef: current.decisionRef,
      imageRef: current.manifest.items.find(item => item.id === assetId).image } : row.source;
    references.push({ assetId, category, usage, workItemPath: source.workItemPath, decisionRef: source.decisionRef, imageRef: source.imageRef });
  }
  return { pending: Boolean(!current && pending.length), items: current ? [] : pending, references };
}

/** 无专项时不增加流程，有专项时必须先取得所有本轮设定的真实签署。 */
export function assertModuleArtReady(repo, work, plan) {
  const status = moduleArtStatus(repo, work, plan);
  if (status?.pending) throw new WorkflowError('请先用 module-art-design 确认 V2.0 专项美术设定：'
    + status.items.map(row => row.assetId).join('、'), 'MODULE_ART_REQUIRED');
  return status?.references;
}
