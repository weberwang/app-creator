import { workshopResourceUri } from './workshop-ui.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { acceptsProjectReview, callProjectReviewTool, currentGddDecisionRef, listProjectWorkshopReviewResults,
  productSectionDecisionRefs, projectReviewTools, readProjectReviewSubmission } from './project-review-card.mjs';
import { isGameProject } from './game-project.mjs';
import { languageSchema, languageSelection, scopeReviewTitle } from './stage2-languages.mjs';
import { PRD_FINAL_REVIEW, PRODUCT_REVIEW_TITLES, monetizationDesignInstruction, productFinalSections, productMonetizationScope } from './product-spec-review.mjs';

/** 阶段 2 工具入口及卡片资源。 */
export const SHOW_STAGE2_REVIEW = 'show_stage2_review';
export const STAGE2_REVIEW_UI = { resourceUri: workshopResourceUri('stage2-review.html') };

/** 沿用阶段卡片提交真实决定，按分组审阅文档并由末组冻结定稿。 */
const config = {
  stage: 2,
  title: '阶段 2 产品定义审阅',
  description: '先确认本版盈利模式和体验边界，客户端同卡选择支持语言、设备未匹配时的默认语言和是否允许在设置中切换，再分三组确认 GDD 或 PRD。游戏统一确认版本范围、成长与验收后试玩 HTML，非游戏可在交付范围与验收组附交互原型。具体盈利点在阶段 5 V1 按模块设计。',
  show: SHOW_STAGE2_REVIEW,
  read: 'read_stage2_review',
  submit: 'submit_stage2_review',
  ui: STAGE2_REVIEW_UI,
  fields: {
    languageDefaults: { ...languageSchema, description: '仅客户端 monetization 卡可带入项目语言和手动切换选项。按设备语言初始化，新项目默认英语 en，手动切换默认关闭，须经用户确认。' },
    briefText: { type: 'string', description: '盈利或试玩说明优先直接传 Markdown 正文，与 briefPath 二选一。GDD／PRD 必须使用实际文档路径。' },
    kind: { type: 'string', enum: ['monetization', 'core-loop', ...Object.keys(PRODUCT_REVIEW_TITLES)], description: '盈利模式、核心循环试玩，或与 GDD／PRD 章节相对应的审阅类别。' },
    briefPath: { type: 'string', description: '试玩或盈利说明的项目相对路径。分组确认时传入同一份 UTF-8 Markdown 产品文档路径。' },
    prototypePath: { type: 'string', description: '游戏核心循环试玩必填，非游戏 prd-release-scope 可选。传入可操作的单文件 HTML 原型的项目相对路径。' },
  },
  required: ['kind'],
  textField: 'briefText',
  options: STAGE2_MONETIZATION_OPTIONS,
  selectionDetails: languageSelection,
  fileField: 'briefPath',
  refField: 'reviewRef',
  directory: 'stage2-reviews',
  tokenDirectory: 'stage2-review',
  tokenEnv: 'STAGE2_REVIEW_TOKENS_DIR',
  acceptsWork: acceptsProjectReview,
  stageError: '当前工作项不处于产品定义阶段',
  /** 防止盈利选项和原型证据混到同一份确认记录。 */
  variant({ kind, prototypePath, languageDefaults }, { work }) {
    const game = isGameProject(work);
    const client = kind === 'monetization' && work.stack !== 'nodejs';
    if (!client && languageDefaults !== undefined) throw new WorkflowError('当前审阅不接受界面语言预选');
    if (Object.hasOwn(PRODUCT_REVIEW_TITLES, kind) && kind.startsWith(game ? 'gdd-' : 'prd-') && (prototypePath === undefined
      || (kind === PRD_FINAL_REVIEW && typeof prototypePath === 'string' && prototypePath.trim()))) {
      const label = PRODUCT_REVIEW_TITLES[kind];
      return { kind, label, prototype: prototypePath !== undefined, confirmText: `确认${label}`, staleScope: '产品文档、图件或审阅决定' };
    }
    if (kind === 'monetization' && prototypePath === undefined) {
      return { kind, label: scopeReviewTitle(work.stack), options: STAGE2_MONETIZATION_OPTIONS,
        client, staleScope: '审阅稿件、语言预选或轮次' };
    }
    if (!game) throw new WorkflowError('非游戏项目须先确认盈利模式，再按 PRD 实际章节送审');
    if (kind === 'core-loop' && typeof prototypePath === 'string' && prototypePath.trim()) {
      return { kind, label: '完整游戏循环试玩', confirmText: '确认完整游戏循环试玩', prototype: true, staleScope: '原型或轮次' };
    }
    throw new WorkflowError('核心循环审阅须提供原型路径，盈利模式和 GDD 章节审阅只接收实际文档');
  },
  /** 末组冻结同一份文档中仍有效的前置分组决定。 */
  prepare({ root, workItemPath, work, kind, ref, text }) {
    // 同一份末组材料的盈利方案与前置决定共用本次读取，下一次请求重新核对。
    if (kind === 'monetization') return;
    const results = listProjectWorkshopReviewResults(root, workItemPath, work);
    const choice = results.find((row) => row.kind === 'monetization' && row.monetizationCurrent);
    const monetizationRef = choice?.reviewRef;
    if (Object.hasOwn(PRODUCT_REVIEW_TITLES, kind)) {
      // 每一章绑定实际选择，盈利方案改变后旧章节无法拼装成新定稿。
      if (!monetizationRef) throw new WorkflowError(`请先确认当前盈利模式，再审阅 ${kind.startsWith('gdd-') ? 'GDD' : 'PRD'}`);
    }
    if (kind === 'core-loop') {
      const gddDecisionRef = currentGddDecisionRef(results);
      if (!gddDecisionRef) throw new WorkflowError('请先确认 GDD 三组方案，再进行最后的完整循环试玩');
      return { basis: { gddDecisionRef } };
    }
    if (!productFinalSections(kind)) return monetizationRef ? { basis: { monetizationRef } } : undefined;
    const sectionDecisions = productSectionDecisionRefs(results, kind, ref.path);
    if (!sectionDecisions) throw new WorkflowError('请先完成同一份产品文档的前置分组确认');
    // 依据已签署的模式检查实际末组，不把推荐稿或早期分组的占位内容当成已定方案。
    productMonetizationScope(kind, text, choice.selectedId);
    return { basis: { sectionDecisions, ...(monetizationRef && { monetizationRef }) } };
  },
  /** 卡片展示实际说明，以及适用的单选选项或原型引用。 */
  present: ({ text, ref, variant, prototypeRef, prototypeHtml }) => ({
    reviewKind: variant.kind, reviewText: text, reviewRef: ref,
    ...(Object.hasOwn(PRODUCT_REVIEW_TITLES, variant.kind) ? { reviewLabel: variant.label } : {}),
    ...(variant.options ? { options: variant.options } : {}),
    ...(variant.client && { reviewLabel: variant.label, languageOptions: variant.languageOptions, languageDefaults: variant.languageDefaults }),
    ...(prototypeRef ? { prototypeRef, prototypeHtml } : {}),
  }),
};

/** 注册阶段 2 展示、读取和用户提交工具。 */
export const stage2ReviewTools = projectReviewTools(config);

/** 根据原卡凭据核对产品决定、原型及语言选择。 */
export function readStage2Submission(token) {
  return readProjectReviewSubmission(config, token);
}

/** 通过共用审阅机制处理当前阶段 2 工具调用。 */
export function callStage2ReviewTool(repo, name, args, signal) {
  const result = callProjectReviewTool(config, repo, name, args, signal);
  // 只读查询同步返回已核验的决定，策划提示不进入用户签署的 approval 或原始稿件。
  if (name === config.read && result.reviewKind === 'monetization' && result.approval) {
    return { ...result, designInstruction: monetizationDesignInstruction(result.approval.selectedId, result.selectionDetails) };
  }
  return result;
}
