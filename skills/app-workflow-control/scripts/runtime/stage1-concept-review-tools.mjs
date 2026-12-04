import { callProjectReviewTool, projectReviewTools } from './project-review-card.mjs';

/** 阶段 1 工具入口及卡片资源。 */
export const SHOW_STAGE1_CONCEPT_REVIEW = 'show_stage1_concept_review';
export const STAGE1_CONCEPT_REVIEW_UI = { resourceUri: 'ui://app-workshop/stage1-concept-review.html' };

/** 阶段 1 以完整构想文件作为用户实际审阅的对象。 */
const config = {
  stage: 1,
  title: '阶段 1 立项构想审阅',
  description: '展示玩法与题材构想原文，请用户确认或提交修改意见。',
  show: SHOW_STAGE1_CONCEPT_REVIEW,
  read: 'read_stage1_concept_review',
  submit: 'submit_stage1_concept_review',
  ui: STAGE1_CONCEPT_REVIEW_UI,
  fields: { conceptPath: { type: 'string', description: '用户实际审阅的 UTF-8 构想文件相对路径。' } },
  required: ['conceptPath'],
  fileField: 'conceptPath',
  refField: 'conceptRef',
  directory: 'stage1-concept-reviews',
  tokenDirectory: 'stage1-concept-review',
  tokenEnv: 'STAGE1_CONCEPT_REVIEW_TOKENS_DIR',
  stageError: '当前工作项不处于游戏立项阶段',
  /** 立项阶段只审阅一种构想。 */
  variant: () => ({ label: '立项构想', confirmText: '确认立项构想' }),
  /** 投影普通文本和工件引用，保留阶段 1 卡片的构想字段。 */
  present: ({ text, ref }) => ({ conceptText: text, conceptRef: ref }),
};

/** 注册阶段 1 展示、读取和用户提交工具。 */
export const stage1ConceptReviewTools = projectReviewTools(config);

/** 通过共用审阅机制处理当前阶段 1 工具调用。 */
export function callStage1ConceptReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}
