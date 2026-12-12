import { workshopResourceUri } from './workshop-ui.mjs';
import { acceptsProjectReview, callProjectReviewTool, projectReviewTools } from './project-review-card.mjs';

/** 阶段 1 工具入口及卡片资源。 */
export const SHOW_STAGE1_CONCEPT_REVIEW = 'show_stage1_concept_review';
export const STAGE1_CONCEPT_REVIEW_UI = { resourceUri: workshopResourceUri('stage1-concept-review.html') };

/** 构想与关键决定可直接送审，已有正式来源也可按路径引用。 */
const config = {
  stage: 1,
  title: '阶段 1 立项构想审阅',
  description: '展示游戏玩法与题材、非游戏产品目标和用户场景，或确认立项走查后的关键决定。',
  show: SHOW_STAGE1_CONCEPT_REVIEW,
  read: 'read_stage1_concept_review',
  submit: 'submit_stage1_concept_review',
  ui: STAGE1_CONCEPT_REVIEW_UI,
  fields: {
    conceptText: { type: 'string', description: '直接传入构想或关键决定的 Markdown 正文，与 conceptPath 二选一。' },
    conceptPath: { type: 'string', description: '用户实际审阅的 UTF-8 构想或关键决定文件相对路径。' },
    kind: { type: 'string', enum: ['critical-decisions'], description: '立项走查的关键决定。省略时展示初次立项构想。' },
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
    ? { kind, label: '立项关键决定', confirmText: '确认关键决定' }
    : { label: '立项构想', confirmText: '确认立项构想' },
  /** 决定稿临用共用正文，构想仍绑定自己的首次确认工件。 */
  present: ({ text, ref, variant }) => variant.kind
    ? { reviewKind: variant.kind, reviewText: text, reviewRef: ref }
    : { conceptText: text, conceptRef: ref },
};

/** 注册阶段 1 展示、读取和用户提交工具。 */
export const stage1ConceptReviewTools = projectReviewTools(config);

/** 通过共用审阅机制处理当前阶段 1 工具调用。 */
export function callStage1ConceptReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}
