import { fileIdentityKey, readJson } from './io.mjs';
import { STAGES, GAME_STACKS } from './constants.mjs';
import { digest, readReferenced } from './stage5-review-records.mjs';
import { reviewFacts } from './review-equivalence.mjs';

/** 阶段重置使旧记录失效。只有当前三阶段都已经正式完成才能生成生产依据。 */
function productSources(work) {
  const rows = STAGES.slice(0, 3).map(stage => work.transitionHistory?.findLast(row =>
    row.projectReviewStage === stage || row.resetProductStages?.includes(stage)));
  return [rows.map(row => row?.projectReviewRef ?? null), rows[0]?.grillingRef ?? null,
    rows[0]?.grillingAfterUserMessageRef ?? null];
}

/** 保留原始审阅摘要用于审计，单独计算生产使用的版本。授权和发布始终按实际版本核对。 */
function approvalHash(work) {
  const source = GAME_STACKS.includes(work.stack)
    ? [1, 2, 3].map(stage => work.gameStageRefs?.[stage]?.sha256) : productSources(work);
  return digest(JSON.stringify(source));
}

/** 只沿用与本次完整批准链精确绑定的生产版本，未完成或后续换稿时不采信历史结果。 */
export function projectBindingHash(work, consumer) {
  const actual = approvalHash(work);
  if (work.globalState !== 'COMPLETE' || consumer?.workItemType === 'RELEASE' || consumer?.action?.approval) return actual;
  // 只有阶段 4 使用基础工程的复核结果。模块、集成和发布仍须消费本轮完整产品定义。
  if (consumer?.workItemType === 'FOUNDATION') {
    const current = work.transitionHistory?.at(-1)?.foundationBaseline;
    const prior = beforeReset(work.transitionHistory ?? []);
    if (prior && current?.approvalHash === actual && prior.approvalHash === current.previousApprovalHash
      && current.factsHash === prior.foundationHash && /^[a-f0-9]{64}$/.test(current.factsHash)
      && /^[a-f0-9]{64}$/.test(prior.foundationBindingHash)) return prior.foundationBindingHash;
  }
  const reuse = work.transitionHistory?.at(-1)?.baselineReuse;
  if (reuse?.approvalHash !== actual || !/^[a-f0-9]{64}$/.test(reuse.bindingHash)) return actual;
  // 复核结论必须能回查到最近一次重置前的原始记录，单独复制或损坏的结论不生效。
  const prior = beforeReset(work.transitionHistory);
  return prior && prior.approvalHash === reuse.previousApprovalHash && prior.bindingHash === reuse.bindingHash
    && prior.factsHash === reuse.factsHash && /^[a-f0-9]{64}$/.test(prior.factsHash) ? prior.bindingHash : actual;
}

/** 基础工程与使用方可以绑定不同产品版本，但两者都必须属于当前项目各自有效的版本。 */
export function sameFoundationProject(repo, foundation, consumer) {
  if (foundation?.workItemType !== 'FOUNDATION' || foundation.stack !== consumer.stack || foundation.projectId !== consumer.projectId) return false;
  for (const key of ['productProjectRef', 'gameProjectRef']) {
    const source = foundation[key], target = consumer[key];
    if (!source && !target) continue;
    if (!source?.path || !target?.path || !source.sha256 || fileIdentityKey(repo, source.path) !== fileIdentityKey(repo, target.path)) return false;
    if (source.sha256 === target.sha256) continue;
    // 跨版本只认已批准的同一个项目，不把任意旧模块视为新的产品消费者。
    const project = readJson(repo, target.path, '基础工程项目');
    if (project.workItemType !== 'PROJECT' || project.globalState !== 'COMPLETE' || project.stageId !== STAGES[2]
      || project.stack !== consumer.stack || project.projectId !== consumer.projectId
      || source.sha256 !== projectBindingHash(project, foundation) || target.sha256 !== projectBindingHash(project, consumer)) return false;
  }
  return true;
}

/** 最近一次离开完成态时没有完整依据就停止，不能向前寻找更早的确认。 */
function beforeReset(history) {
  return history.findLast(row => row.baselineBeforeReset || row.from === 'COMPLETE')?.baselineBeforeReset;
}

/** 游戏的阶段记录还包含内容规划、架构配置与试玩依据。仅将签署引用映射为核验过的决定内容。 */
function gameFacts(repo, work, { decision, checkMonetizationTarget, checkGrilling }, foundation) {
  /** 保留已签署的选择与原始文本，分开比较确认记录和确认事件。 */
  function approval(value) {
    const { cardDecisionRef, userMessageRef, decisionSource, ...scope } = value;
    return { ...scope, cardDecisionRef: decision(cardDecisionRef) };
  }
  return [1, 2, 3].map(stage => {
    const spec = JSON.parse(readReferenced(repo, work.gameStageRefs[stage], '游戏阶段记录', 32 * 1024 * 1024).bytes);
    if (stage === 1) {
      checkGrilling(work, spec.approval.cardDecisionRef, spec.grillingRef, spec.grillingAfterUserMessageRef);
      delete spec.grillingAfterUserMessageRef;
    }
    if (stage === 2) {
      // 只移除重复的说明引用，实际选择与其他阶段输入仍同时核对规格和卡片决定。
      checkMonetizationTarget(spec.monetizationReview);
      delete spec.monetizationReview.targetRef;
      if (foundation) {
        // 产品正文已按签署分组核验并提取公共输入，移除规格中重复的全文和章节摘要，保留原型、循环、图件等独立材料。
        delete spec.productRef.sha256;
        for (const entry of Object.values(spec.gddReviews)) delete entry.targetRef.sha256;
      }
    }
    for (const name of ['approval', 'finalApproval', 'monetizationReview']) {
      if (spec[name]) spec[name] = approval(spec[name]);
    }
    if (spec.gddReviews) {
      spec.gddReviews = Object.fromEntries(Object.entries(spec.gddReviews).map(([key, value]) => [key, approval(value)]));
    }
    return spec;
  });
}

/** 任一旧材料缺失时正常执行重置，只取消免重审资格。不会用文件名或相似文本推断等价。 */
function baselineFacts(repo, work, foundation = false) {
  try {
    const game = GAME_STACKS.includes(work.stack);
    const review = reviewFacts(repo, game ? work.gameStageRefs[2].sha256 : undefined, foundation);
    const [refs, grillingRef, after] = game ? [] : productSources(work);
    // 生产比较保留走查全文摘要和立项决定内容，签署消息编号仍由 approvalHash 单独冻结。
    if (refs?.[0]) review.checkGrilling(work, refs[0], grillingRef, after);
    const facts = game ? gameFacts(repo, work, review, foundation) : [refs.map(ref => ref && review.decision(ref)), grillingRef];
    return digest(JSON.stringify([work.projectId, work.workItemId, work.stack, facts]));
  } catch { return undefined; }
}

/** 清空阶段引用前保留核对依据，不保留可直接放行的旧授权。 */
export function captureProjectBaseline(repo, work) {
  if (work.globalState !== 'COMPLETE' || work.stageId !== STAGES[2]) return;
  const factsHash = baselineFacts(repo, work);
  const actual = approvalHash(work);
  // 原稿已先编辑时，使用完成阶段 3 时随签署链冻结的公共输入，不能用改过的正文倒推旧版本。
  const stored = work.transitionHistory?.at(-1)?.foundationBaseline;
  const foundationHash = stored?.approvalHash === actual ? stored.factsHash
    : factsHash && baselineFacts(repo, work, true);
  if (factsHash || foundationHash) return { factsHash, bindingHash: projectBindingHash(work), approvalHash: actual,
    foundationHash, foundationBindingHash: projectBindingHash(work, { workItemType: 'FOUNDATION' }) };
}

/** 在新的阶段 3 正式通过后随本次迁移一并落盘。不同内容打断沿用链，不回溯更早的相似版本。 */
export function reconcileProjectBaseline(repo, work) {
  const game = GAME_STACKS.includes(work.stack);
  if (work.globalState !== 'COMPLETE') return;
  const history = work.transitionHistory ??= [];
  const prior = beforeReset(history);
  const actual = approvalHash(work);
  const foundationHash = baselineFacts(repo, work, true);
  const full = prior?.factsHash && prior.factsHash === baselineFacts(repo, work);
  // 复用记录只随正式阶段迁移存档。游戏的阶段规格单独落盘，在项目历史中保留本次核对结果。
  if (!foundationHash && !full) return;
  if (game) history.push({ from: 'INTAKE', to: 'COMPLETE', revision: work.revision, operation: full ? 'reuse-baseline' : 'project-baseline' });
  const transition = history.at(-1);
  if (foundationHash) {
    transition.foundationBaseline = { approvalHash: actual, factsHash: foundationHash };
    if (prior?.foundationHash === foundationHash) transition.foundationBaseline.previousApprovalHash = prior.approvalHash;
  }
  if (full) transition.baselineReuse = { factsHash: prior.factsHash, bindingHash: prior.bindingHash,
    previousApprovalHash: prior.approvalHash, approvalHash: actual, reason: '重新核验全部项目决定、选择和材料，生产依据未变化' };
}
