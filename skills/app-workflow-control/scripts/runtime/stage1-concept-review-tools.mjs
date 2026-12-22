import { workshopResourceUri } from './workshop-ui.mjs';
import { acceptsProjectReview, callProjectReviewTool, listProjectWorkshopReviewResults, projectReviewTools, readProjectReviewSubmission } from './project-review-card.mjs';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';
import { STAGES } from './constants.mjs';

/** 阶段 1 工具入口及卡片资源。 */
export const SHOW_STAGE1_CONCEPT_REVIEW = 'show_stage1_concept_review';
export const STAGE1_CONCEPT_REVIEW_UI = { resourceUri: workshopResourceUri('stage1-concept-review.html') };

/** 构想与关键决定可直接送审，已有正式来源也可按路径引用。 */
const config = {
  stage: 1,
  title: '阶段 1 立项构想审阅',
  description: '先确认立项，再走查实际取舍。构想有变时，将关键决定和修订后的构想同卡确认。没有新决定或修订时不重复送审。',
  show: SHOW_STAGE1_CONCEPT_REVIEW,
  read: 'read_stage1_concept_review',
  submit: 'submit_stage1_concept_review',
  ui: STAGE1_CONCEPT_REVIEW_UI,
  fields: {
    conceptText: { type: 'string', description: '直接传入构想或关键决定的 Markdown 正文，与 conceptPath 二选一。' },
    conceptPath: { type: 'string', description: '用户实际审阅的 UTF-8 构想或关键决定文件相对路径。' },
    kind: { type: 'string', enum: ['critical-decisions'], description: '省略时确认初次构想。走查后有实质变更时，用 critical-decisions 同卡提交「关键决定」「修订后的构想」两个二级标题及正文。仅有待确认的关键决定时无需修订章。' },
  },
  required: [],
  textField: 'conceptText',
  fileField: 'conceptPath',
  refField: 'conceptRef',
  directory: 'stage1-concept-reviews',
  tokenDirectory: 'stage1-concept-review',
  tokenEnv: 'STAGE1_CONCEPT_REVIEW_TOKENS_DIR',
  acceptsWork: acceptsProjectReview,
  stageError: '当前工作项不处于立项阶段',
  /** 关键决定独立登记，避免覆盖首次确认的立项构想。 */
  variant: ({ kind }) => kind === 'critical-decisions'
    ? { kind, label: '立项关键决定', confirmText: '确认关键决定', staleScope: '立项构想或走查决定' }
    : { label: '立项构想', confirmText: '确认立项构想' },
  /** 只有修订稿才要求成对章节，单独的走查取舍无须为未改变的构想开空白标签。 */
  prepare({ root, workItemPath, work, kind, text }) {
    if (kind !== 'critical-decisions') return;
    const initial = listProjectWorkshopReviewResults(root, workItemPath, work).find(row =>
      row.phaseId === STAGES[0] && !row.kind && row.currentDecision && row.decision === 'APPROVED');
    if (!initial) throw new WorkflowError('请先重新确认立项构想，再审阅关键决定');
    const basis = { initialDecisionRef: initial.reviewRef };
    const headings = workshopMarkdownHeadingRanges(text);
    if (!headings.some(h => h.tag === 'h2' && h.title === '修订后的构想')) return { basis };
    const lines = text.split(/\r?\n/u);
    for (const title of ['关键决定', '修订后的构想']) {
      const matches = headings.filter(h => h.tag === 'h2' && h.title === title);
      if (matches.length !== 1 || !lines.slice(matches[0].end, headings[headings.indexOf(matches[0]) + 1]?.start).join('\n').trim()) {
        throw new WorkflowError(`立项变更须包含唯一的二级标题「${title}」及实际正文`);
      }
    }
    return { basis: { ...basis, revisedConcept: true }, label: '关键决定与修订后的构想', confirmText: '确认关键决定与修订后的构想' };
  },
  /** 最终合并卡使用同一份原文和摘要，初次构想仍保留独立的签署依据。 */
  present: ({ text, ref, variant }) => variant.kind
    ? { reviewKind: variant.kind, reviewText: text, reviewRef: ref, ...(variant.basis.revisedConcept && { reviewLabel: variant.label }) }
    : { conceptText: text, conceptRef: ref },
};

/** 注册阶段 1 展示、读取和用户提交工具。 */
export const stage1ConceptReviewTools = projectReviewTools(config);
export { config as stage1ReviewConfig };

/** 只允许从原立项卡恢复本轮结果。 */
export function readStage1Submission(token) {
  return readProjectReviewSubmission(config, token);
}

/** 通过共用审阅机制处理当前阶段 1 工具调用。 */
export function callStage1ConceptReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}
