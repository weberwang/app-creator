import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { MAX_FEEDBACK_LENGTH, TOKEN } from './project-review-schema.mjs';
import { normalizeRouteChoices, technicalRoutePreview } from './stage3-technical-routes.mjs';

/** 草稿和最终提交共用结构，是否允许暂时为空的自定义内容由提交动作决定。 */
const selectionSchema = {
  type: 'object', additionalProperties: false, required: ['technicalRoutes'],
  properties: {
    technicalRoutes: { type: 'array', minItems: 1, items: {
      type: 'object', additionalProperties: false, required: ['targetId', 'optionId'],
      properties: { targetId: { type: 'string' }, optionId: { type: 'string' },
        customText: { type: 'string', maxLength: MAX_FEEDBACK_LENGTH }, note: { type: 'string', maxLength: MAX_FEEDBACK_LENGTH } },
    } },
  },
};

/** 乐观版本只针对当前轮次的选择，不因章节意见或实体草稿保存而滑动。 */
const routeDraftVersion = { type: 'integer', minimum: 0 };

/** 仅原卡可保存选择。只传令牌时回读，解决宿主重放首次展示快照时恢复到旧选择的问题。 */
export const routeDraftTool = {
  name: 'save_stage3_route_draft', title: '暂存技术路线选择',
  description: '在本轮技术方案审阅内保存草稿。只传令牌时恢复当前选择，不产生审阅决定。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['token'],
    properties: { token: { type: 'string', pattern: TOKEN.source }, routeDraftVersion, selectionDetails: selectionSchema } },
  _meta: { ui: { visibility: ['app'] } },
};

/** 判断正文声明是否与用户实际选择一致，补充说明不改变技术身份。 */
function reflects(applied, choice) {
  return applied.optionId === choice?.optionId && applied.customText === choice.customText;
}

/** 验证所有受影响章节确实改过，不能只把 applied 改成选项 ID 就拿去复审。 */
function checkSynchronized(before, current, choice, title, originalSections) {
  if (!current || !reflects(current.applied, choice) || !current.sections.length) {
    throw new WorkflowError(`请按已选技术路线「${title}」同步受影响章节，登记对应的 applied 实现后在原卡复审`);
  }
  const sections = new Map(current.sections);
  // 自定义可能新增原先未列出的影响范围，也要对照当时的整份正文，不能只补一个旧章节名。
  const affected = new Set([...new Map(before.sections).keys(), ...sections.keys()]);
  const unchanged = [...affected].filter((name) => !sections.has(name) || sections.get(name) === originalSections.get(name));
  if (unchanged.length) throw new WorkflowError(`技术路线「${title}」尚未同步章节：${unchanged.join('、')}`);
}

/** 换稿只迁移相同工作项、相同语义的选择。新一轮仍需在原卡实际点击确认。 */
export function createRouteDraft(target, previous, priorDecision) {
  const plan = target.variant.routePlan;
  const prior = previous?.routeDraft;
  // 章节反馈可以和改选同时提交。退回的是正文，路线仍须按照同次选择完成同步。
  const required = ['ROUTES_SELECTED', 'REJECTED'].includes(priorDecision?.decision) ? priorDecision.routeSyncRequired ?? [] : [];
  const priorChoices = priorDecision?.selectionDetails ?? prior?.selectionDetails;
  const choices = new Map(priorChoices?.technicalRoutes.map((row) => [row.targetId, row]));
  const bindings = new Map(prior?.bindings.map((row) => [row.id, row]));
  const originalSections = new Map(prior?.sectionHashes);
  for (const id of required) {
    const current = plan?.bindings.find((row) => row.id === id);
    const title = plan?.goals.find((goal) => goal.id === id)?.title ?? id;
    checkSynchronized(bindings.get(id), current, choices.get(id), title, originalSections);
  }
  if (!plan) return;
  if (plan.previousBlock && plan.previousBlock !== prior?.blockSha256) {
    throw new WorkflowError('「技术路线决定」末章不属于上次确认的预览，请保留工坊原文或移除该末章后再送审');
  }
  const retainedRouteIds = [];
  const reconfirmRouteIds = [];
  const technicalRoutes = plan.bindings.map((current, index) => {
    const { id, applied, fingerprint, sections } = current;
    const { recommendedId, title } = plan.goals[index];
    const before = bindings.get(id);
    const choice = choices.get(id);
    const resolved = required.includes(id);
    // 首版默认推荐。已选实现只能来自原决定或已验证的上一版正文，不能靠作者自报批准。
    if (!resolved && applied.optionId !== recommendedId && !isDeepStrictEqual(before?.applied, applied)) {
      throw new WorkflowError(`技术路线「${title}」的 applied 与此前确认的选择不符，首稿须按推荐实现编写`);
    }
    const same = before?.fingerprint === fingerprint && isDeepStrictEqual(new Map(before.sections), new Map(sections))
      && isDeepStrictEqual(before.applied, applied);
    if (prior && (resolved || !same)) reconfirmRouteIds.push(id);
    if (choice && (same || resolved)) {
      // 已同步的改选保留原值，但明确标出须核对的新内容，不能把它显示成未变化的目标。
      if (same && !resolved && (priorDecision || prior?.retainedRouteIds.includes(id))) retainedRouteIds.push(id);
      return choice;
    }
    // 章节或候选发生实质变化时重新展示推荐，绝不沿用失效的人工批准。
    return { targetId: id, optionId: recommendedId };
  });
  const selectionDetails = normalizeRouteChoices({ technicalRoutes }, { variant: target.variant, decision: 'PENDING' });
  const preview = technicalRoutePreview(plan, target.ref, selectionDetails);
  return { version: 0, bindings: plan.bindings, sectionHashes: plan.sectionHashes, retainedRouteIds, reconfirmRouteIds, selectionDetails,
    previewSha256: preview.routePreviewRef.sha256,
    ...(plan.previousBlock && { blockSha256: plan.previousBlock }) };
}

/** 原卡始终根据当前定义渲染，失效的草稿、错误绑定与变更的决定区均不得参与显示或确认。 */
export function routeReviewPanel(target, slot, record) {
  const plan = target.variant.routePlan;
  if (!plan) return;
  const draft = slot?.routeDraft ?? createRouteDraft(target);
  if (!isDeepStrictEqual(draft.bindings, plan.bindings) || !isDeepStrictEqual(draft.sectionHashes, plan.sectionHashes)
    || draft.blockSha256 !== plan.previousBlock) {
    throw new WorkflowError('技术路线与当前方案版本不符，请重新送审');
  }
  const selectionDetails = normalizeRouteChoices(record?.selectionDetails ?? draft.selectionDetails,
    { variant: target.variant, decision: record?.decision ?? 'PENDING' });
  const { reviewText, routePreviewRef, routeSyncRequired } = technicalRoutePreview(plan, target.ref, selectionDetails);
  if (draft.previewSha256 !== routePreviewRef.sha256) throw new WorkflowError('技术路线预览版本已变化，请重新送审');
  if (record && (record.decision === 'APPROVED' && (routeSyncRequired.length || routePreviewRef.sha256 !== target.ref.sha256)
    || record.decision === 'ROUTES_SELECTED' && (!routeSyncRequired.length || !isDeepStrictEqual(record.routeSyncRequired, routeSyncRequired)))) {
    throw new WorkflowError('技术路线决定与本轮预览不符');
  }
  return { technicalRoutes: plan.goals, technicalRoutesRef: plan.ref, selectionDetails, routeDraftVersion: draft.version,
    retainedRouteIds: draft.retainedRouteIds, reconfirmRouteIds: draft.reconfirmRouteIds, routeSyncRequired, routePreviewRef, reviewText };
}

/** 每次写入都比对已回读的服务端版本，同一令牌在多个窗口打开也不能后写覆盖。 */
export function verifyRouteDraftVersion(slot, version) {
  if (!slot.routeDraft || !Number.isSafeInteger(version) || slot.routeDraft.version !== version) {
    throw new WorkflowError('技术路线草稿已更新或版本无效，请刷新原卡后重试');
  }
}

/** 保存操作不签发决定，提交时只接受用户在该版预览中已看见的选择。 */
export function updateRouteDraft(target, slot, args) {
  verifyRouteDraftVersion(slot, args.routeDraftVersion);
  const selectionDetails = normalizeRouteChoices(args.selectionDetails, { variant: target.variant, decision: 'PENDING' });
  const draft = slot.routeDraft;
  if (isDeepStrictEqual(selectionDetails, draft.selectionDetails)) return false;
  const changed = selectionDetails.technicalRoutes.filter((choice, index) => !isDeepStrictEqual(choice, draft.selectionDetails.technicalRoutes[index]));
  draft.retainedRouteIds = draft.retainedRouteIds.filter((id) => !changed.some((choice) => choice.targetId === id));
  draft.selectionDetails = selectionDetails;
  draft.previewSha256 = technicalRoutePreview(target.variant.routePlan, target.ref, selectionDetails).routePreviewRef.sha256;
  draft.version += 1;
  return true;
}

/** 非推荐选择本身是有效决定。需要改写业务章节时只确认路线，原技术方案继续等待复审。 */
export function prepareRouteConfirmation(target, slot, details, decision, version) {
  if (!target.variant.routePlan) {
    if (version !== undefined) throw new WorkflowError('当前方案不接受技术路线草稿版本');
    return;
  }
  verifyRouteDraftVersion(slot, version);
  if (!isDeepStrictEqual(slot.routeDraft.selectionDetails, details)) {
    throw new WorkflowError('技术路线选择与当前草稿预览不一致，请保存最新选择后再确认');
  }
  const preview = technicalRoutePreview(target.variant.routePlan, target.ref, details);
  // 版本号还需对应服务端曾实际发出的预览，防止渲染规则或草稿在点击前被替换。
  if (preview.routePreviewRef.sha256 !== slot.routeDraft.previewSha256) throw new WorkflowError('技术路线预览已失效，请重新送审');
  const pending = decision === 'APPROVED' && preview.routeSyncRequired.length > 0;
  return { ...preview, decision: pending ? 'ROUTES_SELECTED' : decision };
}

/** 整卡确认和回读共用选择说明，普通修改意见仍只走原反馈字段。 */
export const routeSelectionDetails = {
  schema: selectionSchema, normalize: normalizeRouteChoices, submitFields: { routeDraftVersion },
  /** 保留选项稳定 ID，正文另有可读的实现和取舍依据。 */
  describe(details) {
    return details.technicalRoutes.map(({ targetId, optionId }) => `${targetId} → ${optionId}`).join('、');
  },
};
