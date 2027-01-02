import { reviewDecisionSource } from './workshop-review-decision.mjs';
import { recordKey } from './reference-keys.mjs';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { readEntityReviewReset } from './entity-review-reset.mjs';
import { currentCombinedReview, parseEntityPlanBytes, rememberEntityRequests, withModuleEntityLock } from './module-entity-combined.mjs';
import { approveEntityDeletionPlan, assertEntityDeletionApplied, createEntityDeletionPlan } from './module-entity-deletion.mjs';
import { assertEntityReviewIdentity, assertFinalizedModuleEntityReview, assertModuleEntityReview, hasEntityConfirmation, isEntityReviewDecisionRef, moduleReviewEntities } from './module-entity-review.mjs';

/** 决议、属性动作与待处理状态沿用模块方案中的机器值。 */
const OPERATION = Object.freeze({ confirm: 'confirm', modify: 'modify', add: 'add', delete: 'delete' });
const STATUS = Object.freeze({ pending: 'pending', applied: 'applied', confirmed: 'confirmed', changed: 'change-requested' });
const FIELD_ACTION = Object.freeze({ edit: 'edit', delete: 'delete', add: 'add' });

/** 拒绝空字符串，避免提交空白说明或错误的命令参数。 */
function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空`);
  return value;
}

/** 表单文本统一换行后比较，保持其余文本完全不变。 */
function normalizeLineEndings(value) {
  return value.replace(/\r\n?/g, '\n');
}

/** 规范化两个仓库内的 JSON 路径，并核对方案与审阅记录不会互相覆盖。 */
function reviewPaths(repo, { planPath, reviewPath }) {
  const plan = requireFile(repo, planPath, 'V1 模块方案');
  const review = repoPath(repo, reviewPath, '数据实体审阅记录').relative;
  if (!plan.endsWith('.json') || !review.endsWith('.json') || fileIdentityKey(repo, plan) === fileIdentityKey(repo, review)) {
    throw new WorkflowError('模块方案与审阅记录必须是两个不同的项目内 JSON 文件');
  }
  return { plan, review };
}

/** 审阅记录格式错误时只报告文件类型，避免返回原始文件片段。 */
function readReviewRecord(repo, path) {
  try {
    return readJson(repo, path, '数据实体审阅记录');
  } catch (error) {
    if (error instanceof WorkflowError && error.code === 'INVALID_INPUT') {
      throw new WorkflowError('数据实体审阅记录无法读取或不是有效 JSON');
    }
    throw error;
  }
}

/** 审阅轮次按工作项、对象和路径绑定，编辑原文不影响逐项确认。 */
function loadSession(repo, { plan: planPath, review: reviewPath }) {
  const raw = readFileSync(repoPath(repo, planPath).absolute);
  const plan = parseEntityPlanBytes(raw);
  // 纯逻辑模块可以没有视觉对象，合并审阅使用工作项作为实体身份。
  if (plan?.scope !== 'global' && plan?.workItemId && !plan.objectId && Array.isArray(plan.entries)) plan.objectId = plan.workItemId;
  if (plan?.schemaVersion !== '1.0' || !plan.workItemId || !plan.objectId || !Array.isArray(plan.dataLayer?.records)) {
    throw new WorkflowError('V1 模块方案缺少当前工作项、对象或数据实体清单');
  }
  const exists = existsSync(repoPath(repo, reviewPath).absolute);
  if (!exists && plan.entityReview !== undefined) assertEntityReviewIdentity(plan, plan.entityReview);
  let review = exists ? readReviewRecord(repo, reviewPath) : {
    schemaVersion: '1.0', workItemId: plan.workItemId, objectId: plan.objectId,
    confirmations: [...(plan.entityReview?.confirmations ?? [])], requests: [],
  };
  assertEntityReviewIdentity(plan, review);
  const reset = readEntityReviewReset(repo, plan);
  if (reset && (!review.finalizationDecisionRef || review.finalizationDecisionRef === reset.decisionRef)) {
    // 旧确认留在历史记录，当前表单必须重新读取版本后才能提交。
    review = { ...review, confirmations: [] };
    for (const field of ['finalizedAt', 'finalizationDecisionRef', 'finalizationPlanVersion']) delete review[field];
    review.reviewVersion = recordKey(plan.workItemId, plan.objectId, reviewPath, reset.resetAt);
  }
  const combined = currentCombinedReview(repo, plan, planPath);
  if (combined && !review.requests.some(row => row.status === STATUS.pending)) {
    // 单独工具沿用模块卡的真实决定。只给内存快照附加记录，不改写已签署的方案或审计文件。
    review = { ...combined, requests: review.requests };
    plan.entityReview = review;
  }
  // 明确重置或反馈回写完成才开始新轮次，普通编辑不会换版。
  const reviewVersion = review.reviewVersion ?? review.finalizationPlanVersion
    ?? recordKey(plan.workItemId, plan.objectId, planPath, reviewPath);
  return { plan, review, exists, entities: moduleReviewEntities(plan), reviewVersion, combined: Boolean(combined) };
}

/** 当前方案的封存决定失效时，面板恢复显示逐项审阅状态。 */
function currentFinalizedAt(plan, review) {
  if (!review.finalizedAt || plan.entityReview?.finalizationDecisionRef !== review.finalizationDecisionRef) return null;
  try {
    assertFinalizedModuleEntityReview(plan);
    return review.finalizedAt;
  } catch (error) {
    if (error instanceof WorkflowError) return null;
    throw error;
  }
}

/** 投影当前实体状态，重新读取方案确保回写后的定义及时进入审阅。 */
function stateOf(session) {
  const { plan, reviewVersion, review, entities } = session;
  const pending = review.requests.filter((request) => request.status === STATUS.pending).map((request) => {
    const deletion = request.deletionPlan;
    // 审阅卡只展示影响和接手信息，回写校验使用的原始快照仍留在记录中。
    if (!deletion) return request;
    const { protectedEntries, sharedEntries, ...visible } = deletion;
    return { ...request, deletionPlan: { ...visible, stale: !visible.approval && visible.reviewVersion !== reviewVersion } };
  });
  return {
    workItemId: plan.workItemId,
    objectId: plan.objectId,
    ...(plan.scope === 'global' && { reviewScope: 'global', noDataReason: plan.dataLayer.noDataReason, checkedFlows: plan.checkedFlows }),
    reviewVersion,
    hasReview: session.exists || plan.entityReview !== undefined,
    pendingRequests: pending,
    finalizedAt: currentFinalizedAt(plan, review),
    entities: [...entities.values()].map((entity) => {
      const changes = pending.filter((request) => [OPERATION.modify, OPERATION.delete].includes(request.operation) && request.key === entity.key);
      return {
        ...entity,
        pendingFieldChanges: changes.flatMap(({ id, fieldChange }) => fieldChange ? [{ ...fieldChange, requestId: id }] : []),
        pendingEntityChange: changes.find((request) => !request.fieldChange) ?? null,
        status: changes.length ? STATUS.changed : hasEntityConfirmation(review, entity) ? STATUS.confirmed : STATUS.pending,
      };
    }),
    pendingAdditions: pending.filter((request) => request.operation === OPERATION.add).length,
    pendingModifications: pending.filter((request) => [OPERATION.modify, OPERATION.delete].includes(request.operation)).length,
  };
}

/** 将属性级操作绑定到用户看到的实体及字段版本，允许不同字段的请求独立排队。 */
function submitFieldChange(entity, change, pending) {
  const { action } = change ?? {};
  if (action === FIELD_ACTION.add) {
    const description = requireText(change.description, '新增属性说明');
    if (pending.some(({ fieldChange }) => fieldChange?.action === action
      && normalizeLineEndings(fieldChange.description) === normalizeLineEndings(description))) {
      throw new Error('相同的新增属性请求正在处理');
    }
    return { fieldChange: { action, description }, previousFieldIds: entity.fields.map(({ id }) => id) };
  }
  if (action !== FIELD_ACTION.edit && action !== FIELD_ACTION.delete) throw new Error('属性操作无效');
  const fieldId = requireText(change.fieldId, '属性标识');
  const field = entity.fields.find(({ id }) => id === fieldId);
  if (!field) throw new Error('该属性已变更，请刷新后操作');
  if (pending.some(({ fieldChange }) => fieldChange?.fieldId === fieldId)) throw new Error('该属性的请求正在处理');
  const fieldChange = { action, fieldId };
  if (action === FIELD_ACTION.edit) {
    const description = requireText(change.description, '修改属性说明');
    if (normalizeLineEndings(description) === normalizeLineEndings(field.meaning)) throw new Error('属性说明尚未修改');
    fieldChange.description = description;
  }
  return { fieldChange, previousMeaning: field.meaning };
}

/** 用户点击提交时按实际文本和当前实体标识分流，避免旧页面覆盖新方案。 */
function submitReview(session, input, decisionRef) {
  const { entities, review } = session;
  if (input.confirmAll) {
    if (!entities.size) throw new Error('当前模块没有数据实体');
    if (review.requests.some((item) => item.status === STATUS.pending)) throw new Error('仍有待回写请求');
    // 同一锁内按当前方案逐项绑定真实点击，已确认版本继续沿用原决定。
    for (const entity of entities.values()) {
      if (!hasEntityConfirmation(review, entity)) review.confirmations.push({ key: entity.key,
        decisionRef, confirmedAt: new Date().toISOString() });
    }
    return OPERATION.confirm;
  }
  if (input.key === undefined) {
    const description = requireText(input?.description, '说明');
    if (review.requests.some((item) => item.status === STATUS.pending && item.operation === OPERATION.add
      && normalizeLineEndings(item.description) === normalizeLineEndings(description))) {
      throw new Error('相同的新增请求正在处理');
    }
    review.requests.push({ id: randomUUID(), operation: OPERATION.add, description,
      status: STATUS.pending, previousKeys: [...entities.keys()], submittedAt: new Date().toISOString() });
    return OPERATION.add;
  }
  const key = requireText(input.key, '实体标识');
  const entity = entities.get(key);
  if (!entity) throw new Error('实体已变更，请刷新后重新确认');
  if (input.cancelRequest) {
    const request = review.requests.find((item) => item.id === input.cancelRequest && item.key === key && item.status === STATUS.pending);
    if (!request) throw new Error('该修改请求已处理或不存在');
    // 撤回只作用于尚未回写的请求，避免误撤已生效的方案变更。
    review.requests.splice(review.requests.indexOf(request), 1);
    return 'cancel';
  }
  if (input.approveDeletion) {
    const request = review.requests.find((item) => item.id === input.requestId && item.key === key
      && item.status === STATUS.pending && item.operation === OPERATION.delete);
    if (!request) throw new WorkflowError('删除请求已变化，请刷新审阅卡');
    approveEntityDeletionPlan(session, request, input, decisionRef);
    return 'approve-deletion';
  }
  const pending = review.requests.filter((item) => item.status === STATUS.pending && item.operation === OPERATION.modify && item.key === key);
  if (review.requests.some((item) => item.status === STATUS.pending && item.operation === OPERATION.delete && item.key === key)) {
    throw new Error('该实体的删除请求正在处理');
  }
  if (pending.some((request) => request.entityChange)) throw new Error('该实体的修改请求正在处理');
  if (input.deleteEntity) {
    if (pending.length) throw new Error('请先处理该实体已有的修改请求');
    review.requests.push({ id: randomUUID(), operation: OPERATION.delete, key,
      status: STATUS.pending, submittedAt: new Date().toISOString() });
    return OPERATION.delete;
  }
  if (input.editEntity) {
    const description = requireText(input.description, '实体修改说明');
    if (pending.length) throw new Error('请先处理该实体已有的修改请求');
    review.requests.push({ id: randomUUID(), operation: OPERATION.modify, key,
      entityChange: true, previousRecord: session.plan.dataLayer.records.find(row => `record:${row.id}` === key), description, status: STATUS.pending, submittedAt: new Date().toISOString() });
    return OPERATION.modify;
  }
  if (input.fieldChange !== undefined) {
    const change = submitFieldChange(entity, input.fieldChange, pending);
    review.requests.push({ id: randomUUID(), operation: OPERATION.modify, key,
      ...change, status: STATUS.pending, submittedAt: new Date().toISOString() });
    return OPERATION.modify;
  }
  if (typeof input.description !== 'string') throw new Error('实体说明必须为文本');
  const { description } = input;
  if (normalizeLineEndings(description) !== normalizeLineEndings(entity.description)) {
    if (pending.some((request) => !request.fieldChange)) throw new Error('该实体的说明修改请求正在处理');
    requireText(description, '修改说明');
    review.requests.push({ id: randomUUID(), operation: OPERATION.modify, key,
      description, previousDescription: normalizeLineEndings(entity.description), status: STATUS.pending, submittedAt: new Date().toISOString() });
    return OPERATION.modify;
  }
  if (pending.length) throw new Error('该实体还有待处理修改，请待写回后确认');
  // 只记录该次真实提交，重复点击同一版本保持幂等。
  if (!hasEntityConfirmation(review, entity)) review.confirmations.push({ key,
    decisionRef, confirmedAt: new Date().toISOString() });
  return OPERATION.confirm;
}

/** 核对目标字段的真实变更，避免其他字段或实体说明的变动冒充本次回写。 */
function assertFieldChangeApplied(entity, request, resultFieldIds, requests) {
  const { action, fieldId } = request.fieldChange;
  if (action === FIELD_ACTION.add) {
    const fields = new Set(entity.fields.map(({ id }) => id));
    const used = new Set(requests.filter((item) => item.key === request.key && item.status === STATUS.applied
      && item.fieldChange?.action === FIELD_ACTION.add).flatMap((item) => item.resultFieldIds ?? []));
    if (!Array.isArray(resultFieldIds) || !resultFieldIds.length || new Set(resultFieldIds).size !== resultFieldIds.length
      || resultFieldIds.some((id) => !fields.has(id) || request.previousFieldIds.includes(id) || used.has(id))) {
      throw new Error('新增属性须指定实际写回且尚未关联其他请求的属性标识');
    }
    return;
  }
  const field = entity.fields.find(({ id }) => id === fieldId);
  if (action === FIELD_ACTION.delete && field) throw new Error('指定属性尚未删除');
  if (action === FIELD_ACTION.edit && (!field || field.meaning === request.previousMeaning)) {
    throw new Error('指定属性尚未写回或未发生变化');
  }
}

/** 管理端必须先完成方案回写，才能将相应请求标记为已处理。 */
function resolveRequest(session, input) {
  const { review, entities } = session;
  const request = review.requests.find((item) => item.id === input.requestId);
  if (!request || request.status !== STATUS.pending) throw new Error('请求不存在或已经处理');
  if (!Array.isArray(input.keys) || !input.keys.length || new Set(input.keys).size !== input.keys.length) {
    throw new Error('处理结果必须指定互不重复的实体标识');
  }
  if (input.fieldIds !== undefined && request.fieldChange?.action !== FIELD_ACTION.add) {
    throw new Error('仅新增属性需要指定结果属性标识');
  }
  if (request.operation === OPERATION.modify) {
    const entity = entities.get(request.key);
    if (input.keys.length !== 1 || input.keys[0] !== request.key || !entity
      || (request.entityChange && isDeepStrictEqual(session.plan.dataLayer.records.find(row => `record:${row.id}` === request.key), request.previousRecord))) throw new Error('修改后的实体尚未写回或未发生变化');
    // 属性和实体说明可独立排队，其他字段变化不能结清实体说明请求。
    if (request.fieldChange) {
      assertFieldChangeApplied(entity, request, input.fieldIds, review.requests);
    } else if (!request.entityChange && normalizeLineEndings(entity.description) === request.previousDescription) {
      throw new Error('实体说明尚未写回');
    }
  } else if (request.operation === OPERATION.delete) {
    // 回写前必须有同一请求的影响确认，结清时复核原实体及保留功能。
    assertEntityDeletionApplied(session, request);
    if (input.keys.length !== 1 || input.keys[0] !== request.key || entities.has(request.key)) {
      throw new Error('指定实体尚未删除');
    }
  } else if (request.operation === OPERATION.add) {
    if (!Array.isArray(request.previousKeys) || input.keys.some((key) => !entities.has(key) || request.previousKeys.includes(key))) {
      throw new Error('新增实体尚未写回，或实体已在提交前存在');
    }
    // 并发提交的新增请求各自对应实际新增内容，不能共用同一个结果实体。
    const usedKeys = new Set(review.requests.filter((item) => item !== request && item.operation === OPERATION.add
      && item.status === STATUS.applied).flatMap((item) => item.resultKeys ?? []));
    if (input.keys.some((key) => usedKeys.has(key))) throw new Error('新增实体已被其他请求使用');
  } else throw new Error('未知请求类型');
  // 回写后的实体须重新由用户确认，处理记录不能代替该确认。
  review.confirmations = review.confirmations.filter((confirmation) => !input.keys.includes(confirmation.key));
  Object.assign(request, { status: STATUS.applied, resultKeys: input.keys, appliedAt: new Date().toISOString() });
  if (input.fieldIds !== undefined) request.resultFieldIds = input.fieldIds;
}

/** 调研者登记影响与接手方案，批准仍由用户在原实体卡完成。 */
export function prepareEntityDeletion(repo, target, input, { binding, signal } = {}) {
  return withReviewLock(repo, target, async (paths, session) => {
    signal?.throwIfAborted();
    if (binding && (session.plan.workItemId !== binding.workItemId || session.plan.objectId !== binding.objectId)) {
      throw new WorkflowError('模块身份已变化，请重新生成审阅链接');
    }
    const request = session.review.requests.find((item) => item.id === input.requestId
      && item.status === STATUS.pending && item.operation === OPERATION.delete);
    if (session.review.finalizedAt || !request || (binding?.key && request.key !== binding.key)
      || !session.entities.has(request.key) || input.reviewVersion !== session.reviewVersion) {
      throw new WorkflowError('原实体或方案已变化，请重新读取审阅卡');
    }
    if (request.deletionPlan?.approval) throw new WorkflowError('影响方案已获确认，修改范围请撤销旧请求并重新审阅');
    request.deletionPlan = createEntityDeletionPlan(session, request, input);
    await atomicWriteJson(repo, paths.review, session.review);
    return stateOf(session);
  });
}

/** 只读呈现当前审阅。链接需要区分已按请求移除的实体和失效引用。 */
export function inspectEntityReview(repo, target, { linkedEntityKey } = {}) {
  const session = loadSession(repo, reviewPaths(repo, target));
  const state = stateOf(session);
  if (linkedEntityKey && !session.entities.has(linkedEntityKey)) {
    state.linkedEntityDeletion = session.review.requests.some(({ key, operation, status }) =>
      key === linkedEntityKey && operation === OPERATION.delete && [STATUS.pending, STATUS.applied].includes(status));
  }
  return state;
}

/** 方案和记录均加短锁，确保多会话提交不会覆盖彼此。 */
function withReviewLock(repo, target, operation) {
  const paths = reviewPaths(repo, target);
  const [first, second] = [paths.plan, paths.review].sort((left, right) =>
    fileIdentityKey(repo, left).localeCompare(fileIdentityKey(repo, right)));
  /** 工作项锁保护全局清单与阶段冻结的竞争，模块审阅沿用原有文件锁。 */
  function lockReview() {
    return withWorkLock(repo, first, () => withWorkLock(repo, second, () => {
      const session = loadSession(repo, paths);
      if (session.combined) throw new WorkflowError('模块与实体审阅已封存，返工请先重置 V1 模块方案');
      if (session.plan.scope === 'global') {
        if (!target.workItemPath) throw new WorkflowError('全局数据审阅必须绑定基础工程工作项');
        const work = readJson(repo, target.workItemPath, '基础工程工作项');
        const base = repoPath(repo, work.evidenceRoot, '基础工程证据目录').relative;
        if (work.workItemType !== 'FOUNDATION' || work.stageId !== 'foundation-engineering'
          || work.workflowMode === 'light' || work.workItemId !== session.plan.workItemId
          || work.projectId !== session.plan.projectId || work.stack !== session.plan.stack
          || work.globalDataRef || !['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW', 'RETURN', 'BLOCKED'].includes(work.globalState)
          || fileIdentityKey(repo, paths.plan) !== fileIdentityKey(repo, `${base}/global-data.json`)
          || fileIdentityKey(repo, paths.review) !== fileIdentityKey(repo, `${base}/global-data-review.json`)) {
          throw new WorkflowError('全局数据清单已冻结或审阅轮次变化，请按影响范围回退');
        }
      }
      return operation(paths, session);
    }));
  }
  // 选锁时与锁内读取使用相同的解析规则，避免带 BOM 的清单能查看却不能提交。
  const { scope, workItemId } = parseEntityPlanBytes(readFileSync(repoPath(repo, paths.plan).absolute));
  if (scope === 'global' && target.workItemPath) return withWorkLock(repo, target.workItemPath, lockReview);
  return withModuleEntityLock(repo, requireText(workItemId, '实体所属工作项'), lockReview);
}

/** 审阅和封存共用同一套渠道校验，代理也必须有可核对的决定引用。 */
function assertCodexDecisionRef(decisionRef) {
  if (!isEntityReviewDecisionRef(decisionRef)) {
    throw new WorkflowError('缺少实际 Codex 审阅决议引用');
  }
}

/** 确认后提交实际决定，表单等待期间不锁住文件。 */
export function recordEntityDecision(repo, target, input, decisionRef, { signal } = {}) {
  assertCodexDecisionRef(decisionRef);
  return withReviewLock(repo, target, async (paths, session) => {
    signal?.throwIfAborted();
    if (session.review.finalizedAt) throw new WorkflowError('审阅已封存；返工须启用新的审阅记录');
    if (input.reviewVersion !== session.reviewVersion) throw new WorkflowError('模块方案已更新，请重新读取并确认当前版本');
    const previousReview = !session.exists && session.plan.entityReview ? structuredClone(session.review) : undefined;
    const operation = submitReview(session, input, decisionRef);
    // 同轮文案编辑不一定换版，防止代理确认因说明变化被当成修改请求写回。
    if (reviewDecisionSource(decisionRef) === 'agent' && operation !== OPERATION.confirm) {
      throw new WorkflowError('实体内容或操作已变化，请重新核对后代理确认');
    }
    await rememberEntityRequests(repo, session.plan, paths.review, session.review);
    // 先保留仍有效的确认，再作废旧快照，防止上一轮快照绕过当前待处理请求。
    if (previousReview) await atomicWriteJson(repo, paths.review, previousReview);
    signal?.throwIfAborted();
    if (session.plan.entityReview) {
      const { entityReview, ...draft } = session.plan;
      await atomicWriteJson(repo, paths.plan, draft);
    }
    await atomicWriteJson(repo, paths.review, session.review);
    return { operation, state: stateOf(loadSession(repo, paths)) };
  });
}

/** 在真实方案回写后结清对应的新增、修改或删除请求。 */
export function resolveEntityDecision(repo, target, input, { binding } = {}) {
  return withReviewLock(repo, target, async (paths, session) => {
    // 令牌授权与待处理请求必须在同一锁内复核，避免排队期间方案身份变化。
    if (binding && (session.plan.workItemId !== binding.workItemId || session.plan.objectId !== binding.objectId)) {
      throw new WorkflowError('模块身份已变化，请重新生成审阅链接');
    }
    if (binding?.key) {
      const request = session.review.requests.find((item) => item.id === input.requestId && item.status === STATUS.pending);
      // 删除请求的回写证据正是原实体已移除，其余操作仍须找到原实体。
      if (request?.key !== binding.key || (!session.entities.has(binding.key) && request.operation !== OPERATION.delete)
        || !Array.isArray(input.keys) || input.keys.some((key) => key !== binding.key)) {
        throw new WorkflowError('链接仅可结清该实体自己的回写请求');
      }
    }
    if (session.review.finalizedAt) throw new WorkflowError('审阅已封存');
    resolveRequest(session, input);
    // 结清最后一项请求后才换轮，避免同批其他删除方案被无关回写作废。
    if (!session.review.requests.some(row => row.status === STATUS.pending)) {
      session.reviewVersion = session.review.reviewVersion = randomUUID();
    }
    await atomicWriteJson(repo, paths.review, session.review);
    return stateOf(session);
  });
}

/** 用户看到最终确认表单之前，先核对所有待处理请求和当前实体版本。 */
export function inspectEntityReviewForFinalization(repo, target) {
  const session = loadSession(repo, reviewPaths(repo, target));
  assertModuleEntityReview(session.plan, session.review);
  return stateOf(session);
}

/** 用原生表单的最终确认封存方案，并在锁内复核所见版本和逐项状态。 */
export function finalizeEntityReview(repo, target, { reviewVersion, decisionRef, confirmAll = false }, { signal } = {}) {
  assertCodexDecisionRef(decisionRef);
  return withReviewLock(repo, target, async (paths, session) => {
    signal?.throwIfAborted();
    if (currentFinalizedAt(session.plan, session.review)) throw new WorkflowError('审阅已封存');
    if (reviewVersion !== session.reviewVersion) throw new WorkflowError('模块方案已更新，请重新核对后最终确认');
    // 整卡点击产生一次真实决定，在同一锁内绑定各实体后封存。
    if (confirmAll && session.entities.size) submitReview(session, { confirmAll: true }, decisionRef);
    assertModuleEntityReview(session.plan, session.review);
    session.review.finalizedAt = new Date().toISOString();
    session.review.finalizationDecisionRef = decisionRef;
    session.review.finalizationPlanVersion = reviewVersion;
    // 先封存记录，再更新方案；两步间中断时可安全重新提交封存。
    await atomicWriteJson(repo, paths.review, session.review);
    await atomicWriteJson(repo, paths.plan, { ...session.plan, entityReview: session.review });
    return stateOf(loadSession(repo, paths));
  });
}
