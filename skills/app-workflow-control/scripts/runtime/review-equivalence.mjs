import { isDeepStrictEqual } from 'node:util';
import { createReviewReader, digest } from './stage5-review-records.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { checkedInlineText } from './project-review-storage.mjs';
import { assertProjectReviewDiagram } from './project-review-diagram.mjs';
import { assertCameraRefs } from './game-camera.mjs';
import { assertProjectGrilling } from './project-grilling.mjs';
import { checkedLanguageDecision } from './stage2-languages.mjs';
import { foundationProductFacts, PRODUCT_REVIEW_TITLES, productFinalSections, productReviewSource } from './product-spec-review.mjs';
import { lstatSync, readFileSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { STAGE2_MONETIZATION_OPTIONS, VERSION } from './constants.mjs';

/** 只解析项目审阅中已声明的决定引用。未知字段保留原值，不能凭名称猜测其含义。 */
const dependencies = ['monetizationRef', 'prdDecisionRef', 'gddDecisionRef', 'initialDecisionRef', 'positioningRef', 'cameraDecisionRef'];

/** 比较仅在一次操作中缓存已核验的文件，阶段切换后重新读取。 */
export function reviewFacts(repo, productStageSha256, foundation = false) {
  const read = createReviewReader();
  const cache = new Map();
  /** 前置分组按该组实际章节签署，不能拿整个文档的字节摘要代替。 */
  function checkTarget(record) {
    const { targetRef, kind } = record;
    if (targetRef?.inline) checkedInlineText(targetRef, record.inlineText);
    else if (Object.hasOwn(PRODUCT_REVIEW_TITLES, kind) && !productFinalSections(kind)) {
      const text = documentText(repo, targetRef.path);
      if (productReviewSource(kind, text, targetRef).ref.sha256 !== targetRef.sha256) throw new WorkflowError('审阅章节已变化');
    } else read(repo, targetRef, '已确认稿件', 32 * 1024 * 1024);
    if (record.reviewRef?.inline) checkedInlineText(record.reviewRef, record.inlineText);
    else if (record.reviewRef) read(repo, record.reviewRef, '审阅依据', 32 * 1024 * 1024);
    assertProjectReviewDiagram(repo, record.basis?.reviewDiagram);
    if (kind === 'game-camera') assertCameraRefs(repo, record.basis?.cameraRefs);
    for (const ref of [record.basis?.technicalRoutesRef, record.basis?.globalDataDraftRef]) {
      if (ref) read(repo, ref, '技术依据', 32 * 1024 * 1024);
    }
  }
  /** 只替换已验证的前置决定身份，原型、技术选择、图件和其他约束仍须严格一致。 */
  function basis(value, depth = 0) {
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkflowError('审阅依据无效');
    const result = { ...value };
    for (const key of dependencies) if (Object.hasOwn(value, key)) result[key] = decision(value[key], depth + 1);
    if (value.sectionDecisions) {
      result.sectionDecisions = Object.fromEntries(Object.entries(value.sectionDecisions)
        .map(([kind, ref]) => [kind, decision(ref, depth + 1)]));
    }
    return result;
  }
  /** 生产比较仅使用已核验的决定摘要，游戏阶段还要核对其重复保存的盈利说明引用。 */
  function decision(ref, depth = 0) {
    return checkedDecision(ref, depth).fingerprint;
  }
  /** 新旧稿分别验签后才提取生产输入，原始决定和审计引用保持不变。 */
  function checkedDecision(ref, depth) {
    if (depth > 8 || cache.size > 64) throw new WorkflowError('审阅依据超出可核对范围');
    const key = JSON.stringify([ref.path, ref.sha256]);
    if (cache.has(key)) return cache.get(key);
    const record = JSON.parse(read(repo, ref, '项目审阅决定', 1024 * 1024).bytes);
    if (record.schemaVersion !== VERSION || ![1, 2, 3].includes(record.stage) || !record.projectId || !record.workItemId
      || !record.stack || !record.generation || record.decision !== 'APPROVED' || !isReviewDecisionIdentity(record)) {
      throw new WorkflowError('缺少可沿用的项目确认');
    }
    checkTarget(record);
    const { generation, userMessageRef, decisionSource, inheritedFrom, ...facts } = record;
    if (record.stage === 2 && record.kind === 'monetization') {
      if (!STAGE2_MONETIZATION_OPTIONS.some(({ id }) => id === record.selectedId)) throw new WorkflowError('盈利模式选择无效');
      checkedLanguageDecision(record);
      // 说明文案可重写。保留来源、图件、实际选择及确认文本，渠道承诺另由产品定稿全文绑定。
      const { sha256, ...source } = record.targetRef;
      facts.targetRef = source;
      if (record.targetRef.inline) delete facts.inlineText;
    }
    if (record.basis) {
      facts.basis = basis(record.basis, depth);
      // 预选语言只用于填写表单，签署后的完整语言选择仍参与比较。
      if (record.kind === 'monetization' && record.selectionDetails) delete facts.basis.languageDefaults;
      if (record.stage === 3 && productStageSha256 && facts.basis.productStageSha256 === productStageSha256) {
        delete facts.basis.productStageSha256;
      }
      if (!Object.keys(facts.basis).length) delete facts.basis;
    }
    if (foundation && record.stage === 2 && Object.hasOwn(PRODUCT_REVIEW_TITLES, record.kind)) {
      // 决定和图件仍按原件验签。分组的业务正文统一归入末组的基础工程输入，带原型时单独保留原型摘要。
      const field = record.reviewRef ? 'reviewRef' : 'targetRef';
      const { path } = record[field];
      facts[field] = { path };
      if (productFinalSections(record.kind)) {
        facts.basis.sectionSha256 = digest(JSON.stringify(foundationProductFacts(record.kind, documentText(repo, path))));
      }
    }
    const checked = { fingerprint: digest(JSON.stringify(facts)), record };
    cache.set(key, checked);
    return checked;
  }
  /** 游戏规格重复保存盈利说明。只有与已验签原件一致时才可从生产比较中去掉这份副本。 */
  function checkMonetizationTarget(approval) {
    const { record } = checkedDecision(approval.cardDecisionRef, 0);
    if (record.stage !== 2 || record.kind !== 'monetization' || !isDeepStrictEqual(approval.targetRef, record.targetRef)) {
      throw new WorkflowError('游戏阶段盈利说明与确认稿不一致');
    }
  }
  /** 走查须绑定初次构想的真实确认。只在验完这条关系后，才能忽略重签产生的新消息编号。 */
  function checkGrilling(work, ref, grillingRef, grillingAfterUserMessageRef) {
    const { record } = checkedDecision(ref, 0);
    const approval = record.kind === 'critical-decisions' ? checkedDecision(record.basis.initialDecisionRef, 1).record : record;
    if (approval.stage !== 1 || approval.kind || approval.workItemId !== work.workItemId || approval.projectId !== work.projectId
      || approval.stack !== work.stack) throw new WorkflowError('立项走查与原项目不一致');
    assertProjectGrilling(repo, work, { approval, grillingRef, grillingAfterUserMessageRef });
  }
  return { basis, decision, checkMonetizationTarget, checkGrilling };
}

/** 读取分组文档时沿用工作区边界和大小约束，拒绝把空白或无效输入视作相同。 */
function documentText(repo, path) {
  const file = repoPath(repo, path, '产品文档');
  const stat = lstatSync(file.absolute);
  if (!stat.isFile() || !stat.size || stat.size > 32 * 1024 * 1024) throw new WorkflowError('产品文档无效');
  return readFileSync(file.absolute, 'utf8');
}

/** 节点沿用只比较该卡展示的材料。新旧上游决定都要能验签，旧稿文件允许已被用户修改。 */
export function sameReviewMaterials(target, previousBasis) {
  const { root, variant, projectId, workItemId, stack } = target;
  const read = createReviewReader();
  /** 原稿变更和原票遗失不同。前者重新绑定当前决定，后者缺少可追溯的批准来源。 */
  function parent(ref, kind) {
    const record = JSON.parse(read(root, ref, '联动审阅依据', 1024 * 1024).bytes);
    if (record.schemaVersion !== VERSION || record.projectId !== projectId || record.workItemId !== workItemId
      || record.stack !== stack || record.decision !== 'APPROVED' || record.kind !== kind
      || record.stage !== (kind ? 2 : 1) || !record.generation || !isReviewDecisionIdentity(record)) {
      throw new WorkflowError('无法核对联动审阅依据');
    }
    // 原型间接依赖定位。用户改选时，即使说明和原型字节未变，也不能继承另一种玩法的试玩确认。
    if (kind === 'gdd-release-scope') return parent(record.basis.sectionDecisions['gdd-positioning'], 'gdd-positioning');
    if (kind === 'gdd-positioning') return [kind, record.userText];
    // 同一盈利说明可改写，实际签署的模式和语言属于产品分组的适用范围。
    return kind === 'monetization' ? [record.selectedId, record.selectionDetails] : kind;
  }
  /** 仅替换已知的上游签署身份。图件、参数、路线、实体、架构模板等本项输入全部保留。 */
  function local(basis) {
    const result = { ...basis };
    const sources = { initialDecisionRef: undefined, monetizationRef: 'monetization', prdDecisionRef: 'prd-release-scope',
      gddDecisionRef: 'gdd-release-scope', positioningRef: 'gdd-positioning', cameraDecisionRef: 'game-camera' };
    for (const [key, kind] of Object.entries(sources)) {
      if (Object.hasOwn(result, key)) result[key] = parent(result[key], kind);
    }
    if (result.sectionDecisions) result.sectionDecisions = Object.fromEntries(Object.entries(result.sectionDecisions)
      .map(([kind, ref]) => [kind, parent(ref, kind)]));
    // 游戏技术方案的产品记录由阶段门完整复核，旧记录允许随需求修订被同路径覆盖。
    if (variant.kind === 'technical-plan' && /^[a-f0-9]{64}$/.test(result.productStageSha256)) result.productStageSha256 = true;
    return result;
  }
  return isDeepStrictEqual(local(previousBasis), local(variant.basis));
}
