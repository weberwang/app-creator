import { isDeepStrictEqual } from 'node:util';
import { createReviewReader, digest } from './stage5-review-records.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { checkedInlineText } from './project-review-storage.mjs';
import { assertProjectReviewDiagram } from './project-review-diagram.mjs';
import { assertCameraRefs } from './game-camera.mjs';
import { PRODUCT_REVIEW_TITLES, productFinalSections, productReviewSource } from './product-spec-review.mjs';
import { lstatSync, readFileSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { VERSION } from './constants.mjs';

/** 只解析项目审阅中已声明的决定引用。未知字段保留原值，不能凭名称猜测其含义。 */
const dependencies = ['monetizationRef', 'prdDecisionRef', 'gddDecisionRef', 'initialDecisionRef', 'positioningRef', 'cameraDecisionRef'];

/** 比较仅在一次操作中缓存已核验的文件，阶段切换后重新读取。 */
export function reviewFacts(repo, productStageSha256) {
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
  /** 仅忽略签署动作的身份。本轮游戏产品阶段记录已单独完整比较，技术稿对它的引用须先匹配。 */
  function decision(ref, depth = 0) {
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
    if (record.basis) {
      facts.basis = basis(record.basis, depth);
      // 预选语言只用于填写表单，签署后的完整语言选择仍参与比较。
      if (record.kind === 'monetization' && record.selectionDetails) delete facts.basis.languageDefaults;
      if (record.stage === 3 && productStageSha256 && facts.basis.productStageSha256 === productStageSha256) {
        delete facts.basis.productStageSha256;
      }
      if (!Object.keys(facts.basis).length) delete facts.basis;
    }
    const fingerprint = digest(JSON.stringify(facts));
    cache.set(key, fingerprint);
    return fingerprint;
  }
  return { basis, decision };
}

/** 读取分组文档时沿用工作区边界和大小约束，拒绝把空白或无效输入视作相同。 */
function documentText(repo, path) {
  const file = repoPath(repo, path, '产品文档');
  const stat = lstatSync(file.absolute);
  if (!stat.isFile() || !stat.size || stat.size > 32 * 1024 * 1024) throw new WorkflowError('产品文档无效');
  return readFileSync(file.absolute, 'utf8');
}

/** 核对联动重审的全部上下文，已核准内容相同才允许更换决定引用。 */
export function equivalentDecisionBasis(repo, previousBasis, nextBasis) {
  try {
    const { basis } = reviewFacts(repo);
    return isDeepStrictEqual(basis(previousBasis), basis(nextBasis));
  } catch { return false; }
}
