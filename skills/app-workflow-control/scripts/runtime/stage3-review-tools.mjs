import { gameArchitectureTemplate } from './game-project.mjs';
import { callProjectReviewTool, projectReviewTools } from './project-review-card.mjs';

/** 阶段 3 技术方案卡片的工具入口和资源地址。 */
export const SHOW_STAGE3_REVIEW = 'show_stage3_review';
export const STAGE3_REVIEW_UI = { resourceUri: 'ui://app-workshop/stage3-review.html' };

/** 审阅范围绑定走查后的实际方案和本栈当前的固定架构模板。 */
const config = {
  stage: 3,
  title: '阶段 3 技术方案审阅',
  description: '展示走查后的游戏技术方案及固定架构模板版本，等待用户确认或提交修改意见。',
  show: SHOW_STAGE3_REVIEW,
  read: 'read_stage3_review',
  submit: 'submit_stage3_review',
  ui: STAGE3_REVIEW_UI,
  fields: { architecturePath: { type: 'string', description: '实际技术方案的项目相对路径，使用 UTF-8 文本。' } },
  required: ['architecturePath'],
  fileField: 'architecturePath',
  refField: 'reviewRef',
  directory: 'stage3-reviews',
  tokenDirectory: 'stage3-review',
  tokenEnv: 'STAGE3_REVIEW_TOKENS_DIR',
  stageError: '当前工作项不处于游戏技术方案阶段',
  /** 从实际模板计算身份，卡片不能自行声明模板版本。 */
  variant(_args, { root, work }) {
    const { template, sha256 } = gameArchitectureTemplate(root, work.stack);
    return { kind: 'technical-plan', label: '游戏技术方案', confirmText: '确认技术方案',
      basis: { templateVersion: template.templateVersion, templateSha256: sha256, productStageSha256: work.gameStageRefs[2].sha256 } };
  },
  /** 显示技术方案原文和模板版本，供用户判断本次落地范围。 */
  present: ({ text, ref, variant }) => ({
    reviewKind: variant.kind, reviewText: text, reviewRef: ref,
    templateVersion: variant.basis.templateVersion, templateSha256: variant.basis.templateSha256,
  }),
};

/** 注册阶段 3 展示、只读查询及卡片提交工具。 */
export const stage3ReviewTools = projectReviewTools(config);

/** 用前两阶段共用的记录和版本机制处理阶段 3 审阅。 */
export function callStage3ReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}
