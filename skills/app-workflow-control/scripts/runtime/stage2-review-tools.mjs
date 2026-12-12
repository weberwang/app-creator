import { workshopResourceUri } from './workshop-ui.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { acceptsProjectReview, callProjectReviewTool, currentGddDecisionRef, listProjectWorkshopReviewResults, productSectionDecisionRefs, projectReviewTools } from './project-review-card.mjs';
import { isGameProject } from './game-project.mjs';
import { PRODUCT_REVIEW_TITLES, productFinalSections } from './product-spec-review.mjs';

/** 阶段 2 工具入口及卡片资源。 */
export const SHOW_STAGE2_REVIEW = 'show_stage2_review';
export const STAGE2_REVIEW_UI = { resourceUri: workshopResourceUri('stage2-review.html') };

/** 沿用阶段卡片提交真实决定，产品文档按章节审阅并由末项冻结定稿。 */
const config = {
  stage: 2,
  title: '阶段 2 产品定义审阅',
  description: '先确认本版盈利模式，再逐项审阅 GDD 或 PRD。完整游戏循环与完整用户流程可关联审阅图。游戏另有持续游玩设计和实际 HTML 试玩。',
  show: SHOW_STAGE2_REVIEW,
  read: 'read_stage2_review',
  submit: 'submit_stage2_review',
  ui: STAGE2_REVIEW_UI,
  fields: {
    briefText: { type: 'string', description: '盈利或试玩说明优先直接传 Markdown 正文，与 briefPath 二选一。GDD／PRD 必须使用实际文档路径。' },
    kind: { type: 'string', enum: ['monetization', 'core-loop', ...Object.keys(PRODUCT_REVIEW_TITLES)], description: '盈利模式、核心循环试玩，或与 GDD／PRD 章节相对应的审阅类别。' },
    briefPath: { type: 'string', description: '试玩或盈利说明的项目相对路径。逐项确认时传入同一份 UTF-8 Markdown 产品文档路径。' },
    prototypePath: { type: 'string', description: '最后的核心循环审阅必填，用户实际试玩的单文件 HTML 原型的项目相对路径。' },
  },
  required: ['kind'],
  textField: 'briefText',
  options: STAGE2_MONETIZATION_OPTIONS,
  fileField: 'briefPath',
  refField: 'reviewRef',
  directory: 'stage2-reviews',
  tokenDirectory: 'stage2-review',
  tokenEnv: 'STAGE2_REVIEW_TOKENS_DIR',
  acceptsWork: acceptsProjectReview,
  stageError: '当前工作项不处于产品定义阶段',
  /** 防止盈利选项和原型证据混到同一份确认记录。 */
  variant({ kind, prototypePath }, { work }) {
    const game = isGameProject(work);
    if (Object.hasOwn(PRODUCT_REVIEW_TITLES, kind) && kind.startsWith(game ? 'gdd-' : 'prd-') && prototypePath === undefined) {
      const label = PRODUCT_REVIEW_TITLES[kind];
      return { kind, label, confirmText: `确认${label}`, staleScope: '产品文档、图件或审阅决定' };
    }
    if (kind === 'monetization' && prototypePath === undefined) {
      return { kind, label: '盈利模式方案', options: STAGE2_MONETIZATION_OPTIONS };
    }
    if (!game) throw new WorkflowError('非游戏项目须先确认盈利模式，再按 PRD 实际章节送审');
    if (kind === 'core-loop' && typeof prototypePath === 'string' && prototypePath.trim()) {
      return { kind, label: '完整游戏循环试玩', confirmText: '确认完整游戏循环试玩', prototype: true, staleScope: '原型或轮次' };
    }
    throw new WorkflowError('核心循环审阅须提供原型路径，盈利模式和 GDD 章节审阅只接收实际文档');
  },
  /** 确保玩家价值或用户价值的末项紧跟该文档已通过的当前决定。 */
  prepare({ root, workItemPath, work, kind, ref }) {
    let monetizationRef;
    if (Object.hasOwn(PRODUCT_REVIEW_TITLES, kind)) {
      // 每一章绑定实际选择，盈利方案改变后旧章节无法拼装成新定稿。
      const choice = listProjectWorkshopReviewResults(root, workItemPath, work)
        .find((row) => row.kind === 'monetization' && row.monetizationCurrent);
      monetizationRef = choice?.reviewRef;
      if (!monetizationRef) throw new WorkflowError(`请先确认当前盈利模式，再审阅 ${kind.startsWith('gdd-') ? 'GDD' : 'PRD'}`);
    }
    if (kind === 'core-loop') {
      const gddDecisionRef = currentGddDecisionRef(listProjectWorkshopReviewResults(root, workItemPath, work));
      if (!gddDecisionRef) throw new WorkflowError('请先逐项确认 GDD 和持续游玩设计，再进行最后的完整循环试玩');
      return { basis: { gddDecisionRef } };
    }
    if (!productFinalSections(kind)) return monetizationRef ? { basis: { monetizationRef } } : undefined;
    const sectionDecisions = productSectionDecisionRefs(listProjectWorkshopReviewResults(root, workItemPath, work), kind, ref.path);
    if (!sectionDecisions) throw new WorkflowError('请先完成同一份产品文档前七项的逐项确认');
    return { basis: { sectionDecisions, ...(monetizationRef && { monetizationRef }) } };
  },
  /** 卡片展示实际说明，以及适用的单选选项或原型引用。 */
  present: ({ text, ref, variant, prototypeRef, prototypeHtml }) => ({
    reviewKind: variant.kind, reviewText: text, reviewRef: ref,
    ...(Object.hasOwn(PRODUCT_REVIEW_TITLES, variant.kind) ? { reviewLabel: variant.label } : {}),
    ...(variant.options ? { options: variant.options } : {}),
    ...(prototypeRef ? { prototypeRef, prototypeHtml } : {}),
  }),
};

/** 注册阶段 2 展示、读取和用户提交工具。 */
export const stage2ReviewTools = projectReviewTools(config);

/** 通过共用审阅机制处理当前阶段 2 工具调用。 */
export function callStage2ReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}
