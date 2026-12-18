import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { bindingFor, currentDecision, currentSlot, digest, readReferenced } from './stage5-review-records.mjs';
import { assertEntityReviewIdentity, assertFinalizedModuleEntityReview, entityReviewDesignSha256,
  entityReviewScopeSha256, moduleReviewEntities } from './module-entity-review.mjs';
import { readEntityReviewReset } from './entity-review-reset.mjs';
import { assertEntityDeletionApplied } from './module-entity-deletion.mjs';

/** 同一模块的专用实体卡和整卡共享锁，改用另一份草案也不能越过未回写请求。 */
function entityIndex(workItemId) {
  return `.workflow-control/module-entity-reviews/${digest(workItemId)}`;
}

/** 用户批准模块的同时，禁止专用面板插入新的删除或修改请求。 */
export function withModuleEntityLock(repo, workItemId, operation) {
  return withWorkLock(repo, entityIndex(workItemId), operation);
}

/** 只登记专用卡产生的真实反馈，允许修改、撤销和完成回写继续沿用原审计文件。 */
export async function rememberEntityRequests(repo, plan, reviewPath, review) {
  if (plan.scope === 'global' || !review.requests.some(row => row.status === 'pending')) return;
  const path = entityIndex(plan.workItemId) + '.requests.json';
  const paths = existsSync(repoPath(repo, path).absolute) ? readJson(repo, path, 'V1 实体请求索引') : [];
  if (!paths.includes(reviewPath)) await atomicWriteJson(repo, path, [...paths, reviewPath]);
}

/** 专用卡的请求按工作项绑定，换一份方案文件也不能跳过先前的意见。 */
function entityRequests(repo, plan) {
  const path = entityIndex(plan.workItemId) + '.requests.json';
  if (!existsSync(repoPath(repo, path).absolute)) return [];
  return readJson(repo, path, 'V1 实体请求索引').flatMap(ref => {
    const review = readJson(repo, ref, 'V1 实体审阅记录');
    assertEntityReviewIdentity(plan, review);
    return review.requests;
  });
}

/** 仅有真实待处理意见时才附加专用卡入口。 */
export function hasPendingEntityRequests(repo, plan) {
  return entityRequests(repo, plan).some(row => row.status !== 'applied');
}

/** 已批准或曾随修改意见退回的实体不能在下一稿直接消失。 */
function previousEntities(repo, workItemId) {
  const path = entityIndex(workItemId) + '.module.json';
  return existsSync(repoPath(repo, path).absolute) ? readJson(repo, path, 'V1 合并审阅入口').entities : [];
}

/** 通过用户在专用实体卡确认的影响方案核对删除与职责移交，避免用整卡确认代替专项决定。 */
function assertRequestsClosed(repo, plan, entities) {
  const requests = entityRequests(repo, plan);
  if (requests.some(row => row.status !== 'applied')) {
    throw new WorkflowError('V1 实体仍有待处理请求，请先在专用实体卡确认适用的删除影响并完成回写', 'V1_ENTITY_REVIEW_REQUIRED');
  }
  const current = new Set(entities.map(row => row.key));
  for (const original of previousEntities(repo, plan.workItemId)) {
    if (current.has(original.key)) continue;
    const request = requests.findLast(row => row.operation === 'delete' && row.key === original.key
      && row.sha256 === original.sha256 && row.submittedAt >= original.since);
    assertEntityDeletionApplied({ plan }, request);
  }
}

/** 全局清单和模块方案共用解析入口。只移除文本开头的 BOM，验签始终使用原始字节。 */
export function parseEntityPlanBytes(bytes) {
  try { return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, '')); }
  catch { throw new WorkflowError('V1 模块方案不是有效 JSON'); }
}

/** 只解析已验签的方案，避免把同组的批次、素材清单当作实体来源。 */
function readPlan(repo, ref) {
  const { bytes } = readReferenced(repo, ref, 'V1 模块方案', Number.MAX_SAFE_INTEGER);
  return parseEntityPlanBytes(bytes);
}

/** 从绑定的原始方案取得待审数据，已独立确认且有效的记录不再重复送审。 */
export function combinedEntityPlan(repo, work, artifacts = []) {
  let ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
  let plan;
  if (ref) plan = readPlan(repo, ref);
  else {
    // 初次送审可能只有首组附件。多份候选必须先由工作项指定，批准时仍强制绑定。
    for (const draft of artifacts.filter(row => /\.json$/i.test(row.path))) {
      const candidate = readPlan(repo, draft);
      if (candidate?.workItemId !== work.workItemId || !Array.isArray(candidate.entries) || !candidate.dataLayer) continue;
      if (ref) throw new WorkflowError('模块首组存在多份实体方案，请先绑定 modulePlanRef');
      ref = draft;
      plan = candidate;
    }
    if (!ref) return;
  }
  const reviewed = existsSync(repoPath(repo, entityIndex(work.workItemId) + '.module.json').absolute)
    || existsSync(repoPath(repo, entityIndex(work.workItemId) + '.requests.json').absolute);
  if (!plan?.dataLayer?.records?.length && !plan?.entityReview && !reviewed) return;
  if (plan.workItemId !== work.workItemId || (work.visual && work.visual.objectId !== plan.objectId) || plan.scope === 'global') {
    throw new WorkflowError('V1 数据实体未绑定当前模块');
  }
  // 纯逻辑模块没有显示对象，实体审阅与工作项使用同一标识。
  plan.objectId ??= work.workItemId;
  if (!Array.isArray(plan.dataLayer?.records)) throw new WorkflowError('V1 已审实体需保留记录清单，删除时须先确认影响');
  if (plan.entityReview) {
    assertFinalizedModuleEntityReview(plan);
    if (readEntityReviewReset(repo, plan)) throw new WorkflowError('V1 数据实体审阅已重置，须重新统一确认');
  }
  return { plan, ref, entities: [...moduleReviewEntities(plan).values()] };
}

/** 每个实体和属性都用独立的稳定标识接收反馈，范围及说明始终从方案投影。 */
export function appendCombinedEntityItems(items, { entities, plan }) {
  if (plan.entityReview) return;
  const seen = new Set(items.flatMap(item => [item.id, ...(item.children ?? []).map(child => child.id)]));
  /** 禁止清单内自定义条目占用服务端的实体反馈标识。 */
  function item(id, title, description) {
    if (seen.has(id)) throw new WorkflowError(`V1 数据实体审阅标识重复：${id}`);
    seen.add(id);
    return { id, title, description, descriptionHtml: renderWorkshopMarkdown(description) };
  }
  if (!entities.length) items.push(item('module-entity:empty', '数据实体 · 已移除全部定义', plan.dataLayer.noDataReason || '请核对已确认的影响范围。'));
  for (const [index, entity] of entities.entries()) {
    const id = 'module-entity:' + encodeURIComponent(entity.key.slice('record:'.length));
    const details = entity.attributes.map(({ name, value }) =>
      `${name}　${typeof value === 'string' ? value : JSON.stringify(value)}`);
    const summary = [entity.description, ...details].filter(Boolean).join('\n\n');
    const group = item(id, '数据实体 · ' + entity.name, '随模块方案一并确认。删除实体或变更共享职责时，请先在专用实体卡核对影响。');
    group.children = [item(id + ':definition', entity.name, summary)];
    for (const [position, field] of entity.fields.entries()) {
      const definition = plan.dataLayer.records[index].fields[position];
      const facts = [field.meaning, definition.constraints, definition.update,
        ...(definition.impacts ?? []).map(row => `${row.kind} / ${row.id}　${row.effect}`)];
      group.children.push(item(id + ':field:' + encodeURIComponent(field.id),
        `${entity.name} / ${field.name}（${field.type}）`, facts.filter(Boolean).join('\n\n')));
    }
    items.push(group);
  }
}

/** 实体决定与模块决定一起原子落盘，不回写已被设计图与清单签名的方案文件。 */
export function combinedEntityReceipt(repo, data, decision) {
  if (!data) return;
  const { plan, ref, entities } = data;
  assertRequestsClosed(repo, plan, entities);
  if (plan.entityReview) return;
  const { userMessageRef, submittedAt } = decision;
  const review = {
    schemaVersion: '1.0', workItemId: plan.workItemId, objectId: plan.objectId,
    finalizationDecisionRef: userMessageRef, finalizedAt: submittedAt, finalizationPlanSha256: ref.sha256,
    finalizationDataSha256: entityReviewScopeSha256(plan), finalizationDesignSha256: entityReviewDesignSha256(plan),
    requests: [], confirmations: entities.map(({ key, sha256 }) => ({ key, sha256, decisionRef: userMessageRef, confirmedAt: submittedAt })),
  };
  assertFinalizedModuleEntityReview({ ...plan, entityReview: review });
  return review;
}

/** 推进时复验逐项决定、方案摘要和原始用户提交，旧批准不得替代当前实体的决定。 */
export function assertCombinedEntityReceipt(repo, data, decision) {
  const expected = combinedEntityReceipt(repo, data, decision);
  if (!isDeepStrictEqual(decision.entityReview, expected)) {
    throw new WorkflowError('V1 模块审阅未绑定本次数据实体确认', 'V1_ENTITY_REVIEW_REQUIRED');
  }
}

/** 索引只用于专用实体工具找回同一决定，不能单独授权，也不改动调用者指定的审计文件。 */
export function combinedReviewWrite(binding, data, decision) {
  const { repo, workItemPath, workItemId, manifestRef } = binding;
  const previous = new Map(previousEntities(repo, workItemId).map(row => [row.key, row]));
  // 拒绝不授权移除，保留未完成迁移的旧键。重新引入同名实体时禁止复用上次删除的批准。
  const baseline = decision.decision === 'APPROVED' ? new Map() : new Map(previous);
  for (const { key, sha256 } of data.entities) {
    const prior = previous.get(key);
    baseline.set(key, prior?.sha256 === sha256 ? prior : { key, sha256, since: decision.submittedAt });
  }
  return { path: entityIndex(workItemId) + '.module.json', value: { workItemPath, manifestRef, entities: [...baseline.values()] } };
}

/** 单卡沿用原保存入口，集中审阅把同一份索引写入计划交给批量事务。 */
export async function rememberCombinedReview(binding, data, decision) {
  const { path, value } = combinedReviewWrite(binding, data, decision);
  await atomicWriteJson(binding.repo, path, value);
}

/** 重开专用工具时沿工作项、清单和当前审阅槽回读，重置、返工或修改原方案后不再沿用。 */
export function currentCombinedReview(repo, plan, planPath, planSha256) {
  if (plan.scope === 'global' || plan.entityReview) return;
  const index = entityIndex(plan.workItemId) + '.module.json';
  if (!existsSync(repoPath(repo, index).absolute)) return;
  try {
    const { workItemPath, manifestRef } = readJson(repo, index, 'V1 合并审阅入口');
    const work = readJson(repo, workItemPath, 'V1 工作项');
    const ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
    if (work.workItemId !== plan.workItemId || ref?.sha256 !== planSha256
      || fileIdentityKey(repo, ref.path) !== fileIdentityKey(repo, planPath)) return;
    const manifest = JSON.parse(readReferenced(repo, manifestRef, 'V1 审阅清单', 1024 * 1024).bytes);
    if (manifest.stage !== 'V1' || manifest.kind !== 'module-plan' || manifest.workItemId !== work.workItemId) return;
    const binding = bindingFor(repo, workItemPath, work, manifestRef, manifest);
    const slot = currentSlot(binding);
    const decision = currentDecision(binding, slot);
    if (decision?.decision !== 'APPROVED' || !decision.entityReview || (work.modulePlanDecisionRef &&
        !isDeepStrictEqual(work.modulePlanDecisionRef, slot.decisionRef))) return;
    assertCombinedEntityReceipt(repo, combinedEntityPlan(repo, work), decision);
    return decision.entityReview;
  } catch {
    // 草稿仍可从专用面板打开修正，损坏或已换版的入口绝不能显示为已签署。
    return;
  }
}
