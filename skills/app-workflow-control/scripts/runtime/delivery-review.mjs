import { grayboxPanel } from './game-graybox.mjs';
import { randomUUID } from 'node:crypto';
import { fileIdentityKey, repoPath, WorkflowError } from './io.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { deliveryForWork } from './production-scope.mjs';
import { sameContentRef } from './game-content-status.mjs';
import { isContentDesign } from './target-review.mjs';
import { currentDecision, currentSlot, consumesReview, digest, reviewSlotWrite, slotKey, slotPath } from './stage5-review-records.mjs';
import { withReviewLocks, commitReviewWrites } from './workshop-review-transaction.mjs';
import { combinedReviewWrite, withModuleEntityLock } from './module-entity-combined.mjs';
import { findExistingReviewToken } from './workshop-review-tokens.mjs';
import { existingWorkshopReviewTabs, withWorkshopTabSubmission } from './workshop-review-tabs.mjs';

/** 只接受已登记的正式模块，页面和显示层也可随同一份范围集中审阅。 */
const REVIEW_TYPES = ['SCENE', 'MODULE', 'PAGE', 'DISPLAY_LAYER'];

/** 只有同一增量中的整卡方案、正式稿或运行验收可以集中展示。末批收尾仍须单独核齐正式归档。 */
function eligible({ manifest, choices }) {
  // 集中卡支持逐项明确确认灰盒，其余独立取舍仍须在原卡作答。
  if (choices && !(choices.groups.length === 1 && choices.groups[0].graybox)) return false;
  if (manifest.mode !== 'all' || manifest.closeVersion) return false;
  return (manifest.stage === 'V1' && manifest.kind === 'module-plan')
    || (manifest.stage === 'V2' && manifest.kind === 'formal-design' && manifest.reviewId === 'visual-target')
    || isContentDesign(manifest)
    || (manifest.stage === 'V4' && manifest.kind === 'runtime-acceptance');
}

/** 已保存的逐项意见必须在原卡核对，集中确认不能覆盖尚未提交的修改。 */
function memberDraft(binding) {
  const { workItemPath, workItemId, generation, repo, manifestRef } = binding;
  const token = findExistingReviewToken('stage5', { repo, workItemPath, workItemId, generation, manifestRef },
    candidate => existingWorkshopReviewTabs(candidate)?.edits.length ? 2 : 1);
  const edits = token && existingWorkshopReviewTabs(token)?.edits;
  return { token, pending: edits?.some(edit => ['edit', 'delete', 'add'].includes(edit.operation)) };
}

/** 同项目、同一增量及同一审阅阶段才可合并，不能靠同名交付编号跨项目引用。 */
function sameDelivery(repo, work, other, stage) {
  return other.projectId === work.projectId && other.stack === work.stack
    && sameContentRef(repo, other.productionScopeRef, work.productionScopeRef)
    && (!work.gameProjectRef && !other.gameProjectRef || sameContentRef(repo, other.gameProjectRef, work.gameProjectRef))
    && (!work.productProjectRef && !other.productProjectRef || sameContentRef(repo, other.productProjectRef, work.productProjectRef))
    && other.stageId === 'scene-production' && (other.visual?.stage ?? other.moduleStage) === stage
    && !['BLOCKED', 'RETURN', 'COMPLETE', 'PASSED'].includes(other.globalState) && other.visual?.designIntent !== 'proposal';
}

/** 一次送审可同时登记多份正式材料。只建立待审槽，任一项无法按原流程核验时全部撤回。 */
export function openDeliveryReview(repo, args, api, open) {
  const others = args.deliveryManifests;
  if (!Array.isArray(others) || !others.length || others.some(item => !item || typeof item.workItemPath !== 'string'
    || typeof item.manifestPath !== 'string' || Object.keys(item).some(key => !['workItemPath', 'manifestPath'].includes(key)))) {
    throw new WorkflowError('同批送审须逐项提供 workItemPath 和 manifestPath');
  }
  const entries = [args, ...others];
  const paths = entries.map(item => repoPath(repo, item.workItemPath, '交付工作项').relative).sort();
  if (new Set(paths.map(path => fileIdentityKey(repo, path))).size !== paths.length) throw new WorkflowError('交付工作项重复');
  return withReviewLocks(repo, paths, async () => {
    const main = api.load(repo, args);
    const plan = deliveryForWork(repo, main.work, { includeReviewGroups: true });
    const { stage, kind } = main.binding;
    if (!plan || !eligible(main.content)) throw new WorkflowError('集中送审须绑定同一 reviewGroup 或关卡交付计划，并使用同阶段整卡，含选择题的方案须单独送审');
    const registered = new Set(projectWorkItems(repo, main.work, REVIEW_TYPES).map(row => row.path));
    const batches = new Set();
    const writes = [];
    for (const item of entries) {
      const { work, binding, content } = item === args ? main : api.load(repo, item, kind);
      if (!registered.has(binding.workItemPath) || !sameDelivery(repo, main.work, work, stage)
        || binding.kind !== kind || isContentDesign(content.manifest) !== isContentDesign(main.content.manifest)
        || !eligible(content) || !plan.batchIds.includes(work.productionBatchId)
        || batches.has(work.productionBatchId)) throw new WorkflowError('集中送审须属于同一交付范围，且每个生产批次只有一个待审工作项');
      batches.add(work.productionBatchId);
      api.ready(repo, work, content.manifest);
      const slot = currentSlot(binding);
      if (slot?.decisionRef) throw new WorkflowError('已决定的卡片不能再次纳入集中送审');
      if (!slot) writes.push(reviewSlotWrite(binding, content));
    }
    return commitReviewWrites(repo, [{ writes }], () => open(paths));
  });
}

/** 从本项目登记的活动槽读取成员，提交时不接受客户端指定工作项或清单路径。 */
export function deliveryPanel(root, api, requestedPaths) {
  const { binding, content, work, slot } = root;
  if (!work.productionScopeRef || slot.decisionRef || !eligible(content)) return;
  const { repo, stage, kind } = binding;
  const plan = deliveryForWork(repo, work, { includeReviewGroups: true });
  if (!plan) return;
  const { batchIds, deliveryId, representativeLevels, levelIdsByBatch, contentIdsByBatch } = plan;
  const batchId = work.productionBatchId;
  const delivery = { deliveryId, batchIds, batchId, representativeLevels, levelIds: levelIdsByBatch[batchId], peers: [] };
  if (contentIdsByBatch) delivery.contentIds = contentIdsByBatch[batchId];
  const members = [];
  const candidates = projectWorkItems(repo, work, REVIEW_TYPES).filter(({ work: other }) =>
    other.productionBatchId !== batchId && batchIds.includes(other.productionBatchId)
    && sameDelivery(repo, work, other, stage));
  for (const id of batchIds) {
    const available = [];
    for (const { path, work: other } of candidates.filter(entry => entry.work.productionBatchId === id)) {
      if (requestedPaths && !requestedPaths.includes(path)) continue;
      const rows = api.list(repo, path, other, { visualStage: stage, dependenciesOnly: true })
        .filter(row => row.kind === kind && row.decision === 'PENDING');
      for (const row of rows) {
        try {
          const peer = api.load(repo, { workItemPath: path, manifestPath: row.manifestRef.path }, kind);
          const active = currentSlot(peer.binding);
          if (!active || active.generation !== row.reviewVersion || active.decisionRef || !eligible(peer.content)
            || isContentDesign(peer.content.manifest) !== isContentDesign(content.manifest)
            || consumesReview(peer.content.manifest, active.invalidInputs ?? [])) continue;
          api.ready(repo, peer.work, peer.content.manifest);
          const identity = { ...peer.binding, generation: active.generation };
          if (memberDraft(identity).pending) continue;
          available.push({ identity, panel: api.panel(peer.binding, peer.content, active) });
        } catch (error) {
          // 文件换版、依赖退回的项仍在批次清单中，不能把它们的旧材料附到本卡。
          if (!(error instanceof WorkflowError)) throw error;
        }
      }
    }
    // 同一生产批次有多个候选时不猜测哪个是真实来源，保留各自独立入口。
    if (available.length !== 1) continue;
    const { identity, panel } = available[0];
    // 重连可能保留主项草稿。附项即使仍在同一个槽，换稿后也必须更换图片和提交身份。
    const key = digest(JSON.stringify([slotKey(identity), identity.generation, identity.manifestRef.sha256, work.productionScopeRef]));
    members.push({ key, batchId: id, binding: identity });
    delivery.peers.push({ ...panel, key, batchId: id, levelIds: levelIdsByBatch[id],
      ...(contentIdsByBatch && { contentIds: contentIdsByBatch[id] }) });
  }
  if (requestedPaths && members.length !== requestedPaths.length - 1) {
    throw new WorkflowError('同批材料未全部就绪，请核对原卡草稿和审阅版本');
  }
  if (members.length) binding.delivery = { deliveryId, batchId, scope: work.productionScopeRef, members };
  return delivery;
}

/** 图片读取只能使用本轮已展示的子卡身份。 */
export function deliveryImageBinding(binding, key) {
  if (key === undefined) return binding;
  const member = binding.delivery?.members.find(row => row.key === key);
  if (!member) throw new WorkflowError('图片不属于本轮交付审阅');
  return member.binding;
}

/** 逐项核对令牌绑定的范围及冻结版本，防止原路径替换工作项或跨项目复用决定。 */
function boundMember(root, entry, read) {
  const state = read(entry.binding);
  const { work } = state;
  if (work.productionBatchId !== entry.batchId || !sameContentRef(root.repo, work.productionScopeRef, root.delivery.scope)
    || entry.binding.repo !== root.repo || state.current.kind !== root.kind || state.current.stage !== root.stage
    || !eligible(state.content) || (work.visual?.stage ?? work.moduleStage) !== root.stage
    || ['BLOCKED', 'RETURN', 'COMPLETE', 'PASSED'].includes(work.globalState)) {
    throw new WorkflowError('交付范围或审阅阶段已变化，请重新打开卡片');
  }
  return state;
}

/** 断线回读和幂等重试必须能找到同一次事务的所有真实决定。 */
export function deliveryReceipts(binding, read) {
  const group = binding.delivery;
  if (!group) return;
  const primary = read(binding);
  const record = currentDecision(primary.current, primary.slot);
  if (!record?.deliverySubmissionId) return;
  return group.members.map(entry => {
    const { current, slot, content } = read(entry.binding);
    const saved = currentDecision(current, slot);
    if (saved?.deliverySubmissionId !== record.deliverySubmissionId) throw new WorkflowError('同批审阅记录已变化，请逐项核对');
    return { key: entry.key, batchId: entry.batchId, workItemPath: current.workItemPath, decision: saved.decision,
      ...(content.choices?.graybox && { graybox: grayboxPanel(content.choices, saved) }),
      ...(saved.choiceAnswers && { choiceAnswers: saved.choiceAnswers }),
      ...(saved.feedback && { feedback: saved.feedback }), decisionRef: slot.decisionRef };
  });
}

/** 子卡沿用各自的草稿锁，工作项与实体锁均按稳定顺序获取。 */
function withDraftLocks(entries, run, index = 0) {
  if (index === entries.length) return run();
  const member = entries[index];
  const { token, pending } = member.args.token ? member.args : memberDraft(member.binding);
  if (pending) throw new WorkflowError('同批工作项已有未提交的标签修改，请先在原卡处理');
  /** 获取后一项的锁之前先核对本项草稿。 */
  const next = () => withDraftLocks(entries, run, index + 1);
  return token ? withWorkshopTabSubmission({ token, ...member.args }, next) : next();
}

/** 逐项确认的 V1 实体与单独编辑共用锁。 */
function lockEntities(repo, ids, run, index = 0) {
  if (index === ids.length) return run();
  return withModuleEntityLock(repo, ids[index], () => lockEntities(repo, ids, run, index + 1));
}

/** 全部决定、活动槽和实体索引一起提交。历史与交接不参与放行，写入后可按同一令牌回读。 */
export async function submitDelivery(binding, args, signal, api) {
  const { repo, delivery } = binding;
  const choices = args.deliveryDecisions;
  if (!delivery || !Array.isArray(choices) || choices.length !== delivery.members.length
    || new Set(choices.map(row => row?.key)).size !== choices.length) throw new WorkflowError('请逐项核对本次交付的全部待审内容');
  const peers = delivery.members.map(member => {
    const choice = choices.find(row => row?.key === member.key);
    if (!choice) throw new WorkflowError('同批审阅成员已变化，请刷新后重试');
    return { ...member, args: { decision: choice.decision, feedback: choice.feedback, choiceAnswers: choice.choiceAnswers } };
  });
  const entries = [{ binding, batchId: delivery.batchId, args }, ...peers];
  const paths = entries.map(entry => entry.binding.workItemPath).sort();
  const ids = entries.map(entry => entry.binding.workItemId).sort();
  if (new Set(paths).size !== paths.length || new Set(ids).size !== ids.length) throw new WorkflowError('交付成员重复');
  /** 只对锁内重新读取且与展示时一致的工作项签发决定。 */
  async function commit() {
    let states = entries.map(entry => boundMember(binding, entry, api.read));
    if (states.some(state => !sameDelivery(repo, states[0].work, state.work, binding.stage))) {
      throw new WorkflowError('同批审阅工作项来源已变化');
    }
    const existing = states.filter(state => state.slot.decisionRef);
    if (existing.length && existing.length !== states.length) throw new WorkflowError('部分审阅已单独提交，请重新打开卡片');
    const plans = [];
    for (const [index, entry] of entries.entries()) {
      const plan = await api.prepare(entry.binding, entry.args, signal, states[index]);
      plans.push(plan);
    }
    if (!existing.length) {
      const deliverySubmissionId = randomUUID();
      const members = entries.map(({ batchId, binding: item }) => ({
        batchId, workItemPath: item.workItemPath, reviewId: item.reviewId, generation: item.generation,
      }));
      const items = plans.map(({ path, record }, index) => {
        const { current, content, slot } = states[index];
        record.deliverySubmissionId = deliverySubmissionId;
        if (!index) record.deliveryMembers = members;
        const decisionRef = { path, sha256: digest(Buffer.from(JSON.stringify(record, null, 2) + '\n')) };
        const writes = [{ path, value: record }, { path: slotPath(current), value: { ...slot, decisionRef } }];
        if (content.entityData) writes.push(combinedReviewWrite(current, content.entityData, record));
        return { writes };
      });
      signal?.throwIfAborted();
      states = await commitReviewWrites(repo, items, () => {
        signal?.throwIfAborted();
        return entries.map(entry => {
          const updated = boundMember(binding, entry, api.read);
          const { current, slot } = updated;
          if (currentDecision(current, slot)?.deliverySubmissionId !== deliverySubmissionId) throw new WorkflowError('交付提交期间材料已变化');
          return updated;
        });
      });
    }
    // 上一步已在锁内复核每个成员的全套附件，回执和历史复用同一次读取。
    const verified = new Map(entries.map((entry, index) => [entry.binding, states[index]]));
    const deliveryResults = deliveryReceipts(binding, member => verified.get(member));
    if (!deliveryResults) throw new WorkflowError('已有其他审阅决定，请刷新后核对');
    const panels = [];
    for (const entry of entries) {
      const { current, slot, content } = verified.get(entry.binding);
      panels.push(await api.archive(current, slot, api.panel(current, content, slot, entry.args.token)));
    }
    return { ...panels[0], deliveryResults };
  }
  const ordered = paths.map(path => entries.find(entry => entry.binding.workItemPath === path));
  return withDraftLocks(ordered, () => withReviewLocks(repo, paths,
    () => lockEntities(repo, binding.kind === 'module-plan' ? ids : [], commit)));
}
