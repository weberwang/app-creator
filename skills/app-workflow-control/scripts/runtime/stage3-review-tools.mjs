import { workshopResourceUri } from './workshop-ui.mjs';
import { gameArchitectureTemplate, isGameProject, reviewGameContentPlan } from './game-project.mjs';
import { acceptsProjectReview, callProjectReviewTool, frozenPrdDecision, projectReviewTools, readProjectReviewSubmission } from './project-review-card.mjs';
import { posix } from 'node:path';
import { WorkflowError } from './io.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { withWorkshopTabSubmission } from './workshop-review-tabs.mjs';
import { readTechnicalRoutes } from './stage3-technical-routes.mjs';
import { routeDraftTool, routeSelectionDetails } from './stage3-route-review.mjs';
import { boundExpansion, requireExpansion } from './product-expansion-record.mjs';
import { assignIdeaModules, ideaReviewText } from './idea-modules.mjs';

/** 阶段 3 技术方案卡片的工具入口和资源地址。 */
export const SHOW_STAGE3_REVIEW = 'show_stage3_review';
// 独立的资源地址使 Codex 为新卡片载入渲染器，避免复用旧版纯文本界面。
export const STAGE3_REVIEW_VIEW = 'stage3-review-entities.html';
export const STAGE3_REVIEW_UI = { resourceUri: workshopResourceUri(STAGE3_REVIEW_VIEW) };

/** 审阅范围绑定走查后的实际方案和本栈当前的固定架构模板。 */
const config = {
  stage: 3,
  title: '阶段 3 技术方案审阅',
  description: '按推荐实现编写技术方案，有未决路线时在正文单独一行引用 [技术路线](./technical-routes.json) 并直接送审。用户在同卡选择和确认。游戏附固定架构模板版本，非游戏附本栈的实际架构与公共契约。',
  show: SHOW_STAGE3_REVIEW,
  read: 'read_stage3_review',
  submit: 'submit_stage3_review',
  ui: STAGE3_REVIEW_UI,
  fields: { architecturePath: { type: 'string', description: 'UTF-8 技术方案的项目相对路径。每条已确认创意单独一行标注分工，如 <!-- idea:history modules:orders,result -->。有待选目标时正文引用 [技术路线](./technical-routes.json)，由原卡读取 technicalRoutes。' } },
  required: ['architecturePath'],
  fileField: 'architecturePath',
  refField: 'reviewRef',
  directory: 'stage3-reviews',
  tokenDirectory: 'stage3-review',
  tokenEnv: 'STAGE3_REVIEW_TOKENS_DIR',
  acceptsWork: acceptsProjectReview,
  stageError: '当前工作项不处于技术方案阶段',
  /** 从实际模板计算身份，卡片不能自行声明模板版本。 */
  variant(_args, { root, work }) {
    if (!isGameProject(work)) {
      return { kind: 'technical-plan', label: '技术方案', confirmText: '确认技术方案',
        basis: { technologyStack: work.stack, prdDecisionRef: frozenPrdDecision(root, work),
          productExpansionHash: requireExpansion(root, work).scopeHash } };
    }
    const { template, sha256 } = gameArchitectureTemplate(root, work.stack);
    return { kind: 'technical-plan', label: '游戏技术方案', confirmText: '确认技术方案',
      basis: { templateVersion: template.templateVersion, templateSha256: sha256, productStageSha256: work.gameStageRefs[2].sha256,
        productExpansionHash: requireExpansion(root, work).scopeHash } };
  },
  selectionDetails: routeSelectionDetails,
  draftTool: routeDraftTool.name,
  displayText: ideaReviewText,
  /** 正文、候选材料、图件和实体均进入原卡的轮次绑定。 */
  prepare(context) {
    const { root, work, ref, text, basis } = context;
    const routePlan = readTechnicalRoutes(root, ref, text);
    // 与本次 variant 共用已确认创意，仅接受技术路线决定区之前、最终会随方案保留的正文。
    assignIdeaModules(boundExpansion(work), routePlan?.body ?? text);
    if (isGameProject(work)) reviewGameContentPlan(root, work, text);
    const global = prepareGlobalFields(context);
    return routePlan ? { ...global, routePlan, basis: { ...(global?.basis ?? basis), technicalRoutesRef: routePlan.ref } } : global;
  },
  /** 显示技术方案原文和模板版本，供用户判断本次落地范围。 */
  present: ({ root, text, ref, variant }) => ({
    reviewKind: variant.kind, reviewText: text, reviewRef: ref,
    ...(variant.basis.templateVersion && { templateVersion: variant.basis.templateVersion, templateSha256: variant.basis.templateSha256 }),
    ...(variant.basis.globalDataDraftRef && { projectPath: root, globalDataDraftRef: variant.basis.globalDataDraftRef }),
  }),
};

/** 使用技术方案中登记的清单生成实体标签和属性表，反馈 ID 对应实际实体与字段。 */
function prepareGlobalFields({ root, work, ref, text, basis, readText }) {
  const match = /\[全局数据实体草案\]\(([^)\r\n]+)\)/u.exec(text);
  if (!match) return undefined;
  const [linkText, link] = match;
  if (posix.isAbsolute(link) || /^[A-Za-z][\w+.-]*:/u.test(link) || link.includes('\\')) {
    throw new WorkflowError('全局数据实体草案须使用项目内相对路径');
  }
  const draftPath = posix.join(posix.dirname(ref.path), link);
  const draft = readText(draftPath, '全局数据实体草案');
  let plan;
  try { plan = JSON.parse(draft.text); }
  catch { throw new WorkflowError('全局数据实体草案必须为有效 JSON'); }
  const records = plan?.dataLayer?.records;
  if (plan?.schemaVersion !== '1.0' || plan.scope !== 'global' || plan.projectId !== work.projectId
    || plan.stack !== work.stack || !Array.isArray(records)) {
    throw new WorkflowError('全局数据实体草案必须与当前项目及技术栈对应');
  }
  const ids = new Set();
  const entities = records.map((record) => {
    const entity = globalReviewId(record, ids);
    const title = record.name || record.id;
    if (!Array.isArray(record.fields) || !record.fields.length) throw new WorkflowError(`实体 ${title} 缺少字段`);
    const fieldIds = new Set();
    return { id: `global-entity:${entity}`, title, description: record.meaning,
      ...(typeof record.meaning === 'string' && { descriptionHtml: renderWorkshopMarkdown(record.meaning) }),
      children: record.fields.map((field) => ({
        id: `global-field:${entity}:${globalReviewId(field, fieldIds)}`,
        title: field.name || field.id,
        feedbackLabel: `${title} / ${field.name || field.id}`,
        fieldType: field.type,
        description: field.meaning,
        ...(typeof field.meaning === 'string' && { descriptionHtml: renderWorkshopMarkdown(field.meaning) }),
      })) };
  });
  return { basis: { ...basis, globalDataDraftRef: draft.ref }, globalFields: { linkText, entities } };
}

/** 校验同级 ID 唯一，避免编辑和删除意见绑定到同名字段。 */
function globalReviewId(item, ids) {
  if (typeof item?.id !== 'string' || !item.id.trim() || item.id !== item.id.trim() || ids.has(item.id)) {
    throw new WorkflowError('全局实体或字段 ID 缺失或重复');
  }
  ids.add(item.id);
  return encodeURIComponent(item.id);
}

/** 注册阶段 3 展示、只读查询及卡片提交工具。 */
export const stage3ReviewTools = [...projectReviewTools(config), routeDraftTool];
export { config as stage3ReviewConfig };

/** 通过技术方案卡原有令牌读取可操作的实体，并复核方案与草案版本。 */
export function readPendingStage3Review(token) {
  return readProjectReviewSubmission(config, token, { pendingOnly: true });
}

/** 读取已生效的预览和路线决定，不再保存一次草稿。 */
export function readStage3Submission(token) {
  return readProjectReviewSubmission(config, token);
}

/** 用前两阶段共用的记录和版本机制处理阶段 3 审阅。 */
export async function callStage3ReviewTool(repo, name, args, signal) {
  if (name === config.submit) {
    // 同时保护内部调用入口；浏览器不得提交候选、方案路径、删除计划或自报的最终状态。
    const fields = stage3ReviewTools.find((tool) => tool.name === name).inputSchema.properties;
    if (Object.keys(args).some((key) => !Object.hasOwn(fields, key))) {
      throw new WorkflowError('技术方案审阅包含非法提交字段');
    }
    if (args.feedback !== undefined && typeof args.feedback !== 'string') throw new WorkflowError('修改意见必须为文本');
    return withWorkshopTabSubmission(args, (deletionPlans) =>
      callProjectReviewTool(config, repo, name, { ...args, deletionPlans }, signal), { technicalPlan: true });
  }
  return callProjectReviewTool(config, repo, name, args, signal);
}
