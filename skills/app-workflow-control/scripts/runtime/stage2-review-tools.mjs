import { workshopResourceUri } from './workshop-ui.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { assertIdeaSelection } from './product-expansion-record.mjs';
import { acceptsProjectReview, callProjectReviewTool, currentGddDecisionRef, listProjectWorkshopReviewResults,
  productSectionDecisionRefs, projectReviewTools, readProjectReviewSubmission } from './project-review-card.mjs';
import { isGameProject } from './game-project.mjs';
import { languageSchema, languageSelection, scopeReviewTitle } from './stage2-languages.mjs';
import { cameraSelection, readGameCamera } from './game-camera.mjs';
import { wechatReviewBasis } from './wechat-operations-review.mjs';
import { gameCameraExemption, PRD_FINAL_REVIEW, PRODUCT_REVIEW_TITLES, monetizationDesignInstruction,
  productFinalSections, productMonetizationScope } from './product-spec-review.mjs';

/** 阶段 2 工具入口及卡片资源。 */
export const SHOW_STAGE2_REVIEW = 'show_stage2_review';
export const STAGE2_REVIEW_UI = { resourceUri: workshopResourceUri('stage2-review.html') };

/** 沿用阶段卡片提交真实决定，按分组审阅文档并由末组冻结定稿。 */
const config = {
  stage: 2,
  title: '阶段 2 产品定义审阅',
  description: '先确认盈利和界面语言、产品定位。游戏定位卡须含「### 单选：核心玩法」及 2～3 个候选，仅一项以（推荐）结尾。确认或跳过创意拓展后，游戏先选视角（固定平面豁免除外），再审流程、范围和原型。',
  show: SHOW_STAGE2_REVIEW,
  read: 'read_stage2_review',
  submit: 'submit_stage2_review',
  ui: STAGE2_REVIEW_UI,
  fields: {
    languageDefaults: { ...languageSchema, description: '仅客户端 monetization 卡可带入项目语言和手动切换选项。新项目默认英语 en，手动切换默认关闭。游戏仅在用户已明确方向时预填 orientation，首次不预选。' },
    briefText: { type: 'string', description: '盈利或试玩说明优先直接传 Markdown 正文，与 briefPath 二选一。GDD／PRD 必须使用实际文档路径。' },
    kind: { type: 'string', enum: ['monetization', 'game-camera', 'core-loop', ...Object.keys(PRODUCT_REVIEW_TITLES)], description: '盈利模式、游戏视角、核心循环试玩或 GDD／PRD 分组。' },
    briefPath: { type: 'string', description: 'game-camera 提供 references/game-camera.md 规定的 JSON 清单相对路径，含 2 至 4 个带图候选和至少两个 recommendedIds，供用户多选并指定主视角。其余为说明或同一份 UTF-8 Markdown 产品文档。' },
    prototypePath: { type: 'string', description: '游戏核心循环试玩必填，非游戏 prd-release-scope 可选。传入可操作的单文件 HTML 原型的项目相对路径。' },
  },
  required: ['kind'],
  textField: 'briefText',
  // 相机选项按清单动态生成，具体 ID 在提交和回读时按本轮候选核验。
  options: true,
  selectionDetails: {
    schema: { oneOf: [languageSchema, cameraSelection.schema] },
    /** 只允许当前卡片对应的设置，不能跨卡回填。 */
    normalize(value, context) {
      return (context.variant.camera ? cameraSelection : languageSelection).normalize(value, context);
    },
    /** 用户确认文本由规范化后的实际选择生成。 */
    describe(details, camera) {
      return camera ? cameraSelection.describe(details, camera) : languageSelection.describe(details);
    },
  },
  fileField: 'briefPath',
  refField: 'reviewRef',
  directory: 'stage2-reviews',
  tokenDirectory: 'stage2-review',
  tokenEnv: 'STAGE2_REVIEW_TOKENS_DIR',
  acceptsWork: acceptsProjectReview,
  stageError: '当前工作项不处于产品定义阶段',
  /** 防止盈利选项和原型证据混到同一份确认记录。 */
  variant({ kind, prototypePath, languageDefaults, briefPath }, { work }) {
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
    if (kind === 'game-camera') {
      if (prototypePath !== undefined || !briefPath) throw new WorkflowError('游戏视角须用 briefPath 提供候选 JSON 清单');
      return { kind, label: '游戏视角', optionLabel: '游戏视角', client: true, staleScope: '视角方案、对比图或产品定位' };
    }
    if (kind === 'core-loop' && typeof prototypePath === 'string' && prototypePath.trim()) {
      return { kind, label: '完整游戏循环试玩', confirmText: '确认完整游戏循环试玩', prototype: true, staleScope: '原型或轮次' };
    }
    throw new WorkflowError('核心循环审阅须提供原型路径，盈利模式和 GDD 章节审阅只接收实际文档');
  },
  /** 末组冻结同一份文档中仍有效的前置分组决定。 */
  prepare({ root, workItemPath, work, kind, ref, text, approved }) {
    // 同一份末组材料的盈利方案与前置决定共用本次读取，下一次请求重新核对。
    if (kind === 'monetization') return;
    const results = listProjectWorkshopReviewResults(root, workItemPath, work);
    const choice = results.find((row) => row.kind === 'monetization' && row.monetizationCurrent);
    const monetizationRef = choice?.reviewRef;
    if (kind === 'gdd-positioning') gameCameraExemption(text);
    if (kind === 'prd-user-journey' && monetizationRef) assertIdeaSelection(root, work, results, ref.path, text);
    if (kind === 'game-camera' || kind === 'gdd-game-loop') {
      const position = results.find(row => row.kind === 'gdd-positioning' && row.productCurrent && row.decision === 'APPROVED');
      if (!position || (kind === 'gdd-game-loop' && position.productPath !== ref.path)) {
        throw new WorkflowError('请先确认同一份 GDD 的产品方案和体验表达');
      }
      assertIdeaSelection(root, work, results, position.productPath, kind === 'gdd-game-loop' ? text : undefined);
      if (kind === 'game-camera') {
        if (position.cameraExemption) throw new WorkflowError('定位已确认固定平面豁免，如需选择游戏视角请先修订体验表达');
        const { cameraRefs, ...panel } = readGameCamera(root, text, approved ? { preview: false, approvedRefs: approved.basis?.cameraRefs } : undefined);
        return { ...panel, basis: { positioningRef: position.reviewRef, cameraRefs } };
      }
      // 固定平面不经过视角卡，流程也要直接绑定本轮用户选择的玩法。
      const basis = { monetizationRef, positioningRef: position.reviewRef };
      if (!position.cameraExemption) {
        const camera = results.find(row => row.kind === 'game-camera' && row.currentDecision && row.decision === 'APPROVED');
        if (!camera) throw new WorkflowError('请先在阶段 2 → 游戏视角（game-camera）确认当前视角，再审阅核心玩法与流程');
        basis.cameraDecisionRef = camera.reviewRef;
      }
      return { basis };
    }
    if (Object.hasOwn(PRODUCT_REVIEW_TITLES, kind)) {
      // 每一章绑定实际选择，盈利方案改变后旧章节无法拼装成新定稿。
      if (!monetizationRef) throw new WorkflowError(`请先确认当前盈利模式，再审阅 ${kind.startsWith('gdd-') ? 'GDD' : 'PRD'}`);
    }
    if (kind === 'core-loop') {
      const gddDecisionRef = currentGddDecisionRef(results);
      if (!gddDecisionRef) throw new WorkflowError('请先确认 GDD 三组方案，再进行最后的完整循环试玩');
      assertIdeaSelection(root, work, results);
      return { basis: { gddDecisionRef } };
    }
    if (!productFinalSections(kind)) return monetizationRef ? { basis: { monetizationRef } } : undefined;
    const sectionDecisions = productSectionDecisionRefs(results, kind, ref.path);
    if (!sectionDecisions) throw new WorkflowError('请先完成同一份产品文档的前置分组确认');
    assertIdeaSelection(root, work, results, ref.path);
    // 依据已签署的模式检查实际末组，不把推荐稿或早期分组的占位内容当成已定方案。
    const channels = productMonetizationScope(kind, text, choice.selectedId);
    const wechatOperations = kind === 'gdd-release-scope' && wechatReviewBasis(channels, text, work.stack);
    // 文件引用仍冻结全文，单独签署卡片所展示的末组章节，供其他分组换稿后逐项复核。
    return { basis: { sectionDecisions, monetizationRef, ...(wechatOperations && { wechatOperations }) } };
  },
  /** 按卡片类别展示本轮候选及其参数、语言选项或原型。 */
  present: ({ text, ref, variant, prototypeRef, prototypeHtml }) => ({
    reviewKind: variant.kind, reviewText: text, reviewRef: ref,
    ...(Object.hasOwn(PRODUCT_REVIEW_TITLES, variant.kind) ? { reviewLabel: variant.label } : {}),
    ...(variant.options ? { options: variant.options } : {}),
    ...(variant.camera && { camera: variant.camera }),
    ...(variant.client && { reviewLabel: variant.label, languageOptions: variant.languageOptions, languageDefaults: variant.languageDefaults }),
    ...(variant.displayOptions && { displayOptions: variant.displayOptions }),
    ...(prototypeRef ? { prototypeRef, prototypeHtml } : {}),
  }),
};

/** 注册阶段 2 展示、读取和用户提交工具。 */
export const stage2ReviewTools = projectReviewTools(config);
export { config as stage2ReviewConfig };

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
