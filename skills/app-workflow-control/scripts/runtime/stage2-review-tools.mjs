import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { acceptsProjectReview, callProjectReviewTool, projectReviewTools } from './project-review-card.mjs';
import { isGameProject } from './game-project.mjs';

/** 阶段 2 工具入口及卡片资源。 */
export const SHOW_STAGE2_REVIEW = 'show_stage2_review';
export const STAGE2_REVIEW_UI = { resourceUri: 'ui://app-workshop/stage2-review.html' };

/** 盈利方案供单选，核心循环同时绑定说明和用户实际试玩的原型。 */
const config = {
  stage: 2,
  title: '阶段 2 产品定义审阅',
  description: '展示本版盈利模式供用户选择，或展示当前可玩原型及核心循环说明供用户试玩后确认。',
  show: SHOW_STAGE2_REVIEW,
  read: 'read_stage2_review',
  submit: 'submit_stage2_review',
  ui: STAGE2_REVIEW_UI,
  fields: {
    kind: { type: 'string', enum: ['monetization', 'core-loop', 'requirements'], description: '盈利模式、游戏核心循环，或非游戏需求与验收范围。' },
    briefPath: { type: 'string', description: '实际审阅说明的项目相对路径，使用 UTF-8 文本。' },
    prototypePath: { type: 'string', description: '核心循环审阅必填，用户试玩的原型入口或候选文件相对路径。' },
  },
  required: ['kind', 'briefPath'],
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
    if (!isGameProject(work)) {
      if (kind === 'requirements' && prototypePath === undefined) {
        return { kind, label: '需求与验收范围', confirmText: '确认需求与验收范围' };
      }
      throw new WorkflowError('非游戏项目须按实际需求与验收范围送审');
    }
    if (kind === 'monetization' && prototypePath === undefined) {
      return { kind, label: '盈利模式方案', options: STAGE2_MONETIZATION_OPTIONS };
    }
    if (kind === 'core-loop' && typeof prototypePath === 'string' && prototypePath.trim()) {
      return { kind, label: '核心循环说明', confirmText: '确认核心循环', prototype: true };
    }
    throw new WorkflowError('核心循环审阅须提供原型路径，盈利模式审阅只接收方案说明');
  },
  /** 卡片展示实际说明，以及适用的单选选项或原型引用。 */
  present: ({ text, ref, variant, prototypeRef }) => ({
    reviewKind: variant.kind, reviewText: text, reviewRef: ref,
    ...(variant.options ? { options: variant.options } : {}),
    ...(prototypeRef ? { prototypeRef } : {}),
  }),
};

/** 注册阶段 2 展示、读取和用户提交工具。 */
export const stage2ReviewTools = projectReviewTools(config);

/** 通过共用审阅机制处理当前阶段 2 工具调用。 */
export function callStage2ReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}
