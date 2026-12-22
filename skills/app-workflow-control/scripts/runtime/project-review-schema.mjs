import { choiceAnswersSchema } from './project-review-choices.mjs';

/** 工具声明与提交校验使用同一令牌格式，避免初始化声明时依赖工作流执行入口。 */
export const TOKEN = /^[A-Za-z0-9_-]{32}$/;
/** 卡片可持久化的用户决定。 */
export const DECISIONS = ['APPROVED', 'REJECTED'];
/** 只有带版本绑定的阶段 3 路线选择能处于待同步状态，浏览器不能直接提交这一状态。 */
export function isProjectDecision(record) {
  return DECISIONS.includes(record.decision) || (record.stage === 3 && record.kind === 'technical-plan'
    && record.decision === 'ROUTES_SELECTED' && Boolean(record.basis?.technicalRoutesRef)
    && Array.isArray(record.routeSyncRequired) && record.routeSyncRequired.length > 0);
}
/** 反馈文本的提交长度上限。 */
export const MAX_FEEDBACK_LENGTH = 4000;

/** 展示和读取由模型触发，决定只能由卡片以对应令牌提交。 */
export function projectReviewTools({ show, read, submit, ui, title, description, fields, required, options, selectionDetails, beforeProposal }) {
  const targetSchema = {
    type: 'object',
    required: ['workItemPath', ...required],
    additionalProperties: false,
    properties: {
      projectPath: { type: 'string', description: '项目绝对路径，缺省使用当前工作目录。' },
      workItemPath: { type: 'string', description: '当前阶段工作项的项目相对路径。' },
      ...fields,
    },
  };
  return [
    { name: show, title: `展示${title}`, description: description + ' 正文有多个备选项时，用“### 单选：问题”或“### 多选：问题”接逐行短横线列表。推荐项末尾写“（推荐）”。已有专用选择控件时使用原控件。',
      inputSchema: beforeProposal ? { ...targetSchema, required: ['workItemPath'] } : targetSchema, _meta: { ui } },
    { name: read, title: `读取${title}结果`, description: '读取当前卡片的用户决定，确认时返回可用于 game-stage 的 approval。',
      inputSchema: targetSchema, annotations: { readOnlyHint: true } },
    { name: submit, title: `提交${title}决定`, description: '记录用户在卡片中提交的确认或修改意见。',
      inputSchema: {
        type: 'object', required: ['token', 'decision'], additionalProperties: false,
        properties: {
          token: { type: 'string', pattern: TOKEN.source },
          decision: { type: 'string', enum: DECISIONS },
          feedback: { type: 'string', maxLength: MAX_FEEDBACK_LENGTH },
          choiceAnswers: choiceAnswersSchema,
          ...(options ? { selectedId: { type: 'string',
            ...(Array.isArray(options) ? { enum: options.map(({ id }) => id) } : {}) } } : {}),
          ...(selectionDetails ? { selectionDetails: selectionDetails.schema, ...selectionDetails.submitFields } : {}),
        },
      }, _meta: { ui: { visibility: ['app'] } } },
  ];
}
