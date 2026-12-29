import { workshopReviewPresentation } from './workshop-review-presentation.mjs';
import { historyTool, readWorkshopHistory } from './workshop-history.mjs';
import { trackingTools, callTrackingTool } from './workshop-tracking.mjs';
import { designTools, callDesignTool } from './workshop-design-tools.mjs';
import { expansionTools, callExpansionTool } from './product-expansion.mjs';
import { workshopResourceUri, ENTITY_FILE_URI, ENTITY_FILE_EXTENSION } from './workshop-ui.mjs';
import { readFile } from 'node:fs/promises';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAppWorkshop, readWorkshopReviewTarget } from './app-workshop-state.mjs';
import { localPendingReview } from './workshop-entry.mjs';
import { SHOW_V0_REVIEW, V0_REVIEW_UI, v0ReviewSnapshot } from './v0-review.mjs';
export { watchWorkshopStages } from './workshop-file-events.mjs';
export { readWorkshopStageStamp } from './app-workshop-state.mjs';
import { readAppWorkshopStage } from './app-workshop-stage-output.mjs';
import { prepareWorkshopRepair } from './workshop-continuation.mjs';
import { readJson, withInspectionPaths, WorkflowError } from './io.mjs';
import { STAGE1_CONCEPT_REVIEW_UI } from './stage1-concept-review-tools.mjs';
import { STAGE2_REVIEW_UI } from './stage2-review-tools.mjs';
import { STAGE3_REVIEW_UI } from './stage3-review-tools.mjs';
import { readStage4StyleReviewView, STAGE4_APP_STYLE_REVIEW_UI, STAGE4_STYLE_REVIEW_UI } from './stage4-style-review-tools.mjs';
import { V2_SKETCH_REVIEW_UI } from './v2-sketch-review-tools.mjs';
import { STAGE5_REVIEW_UI, V3_REVIEW_UI, V4_ASSET_UI, V4_ANIMATION_UI } from './stage5-review-tools.mjs';
import { applyWorkshopReset, previewWorkshopReset } from './workshop-reset.mjs';
import { callWorkshopDeletion, workshopDeletionTools } from './workshop-item-deletion.mjs';
import { STAGES, VISUAL_STAGES } from './constants.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from './workshop-review-results.mjs';
import { callPlatformReleaseTool, platformReleaseTools } from './platform-release-tools.mjs';
import { callWorkshopImageTool, workshopImageTools } from './workshop-image-tools.mjs';
import { callGameBalanceEdit, gameBalanceTools, GAME_BALANCE_UI, OPEN_GAME_BALANCE, openGameBalance } from './game-balance-tools.mjs';

/** 工坊在项目聊天中打开，实体也可以从原生文件进入。 */
export const SHOW_APP_WORKSHOP = 'show_app_workshop';
export const PROJECT_WORKSHOP_UI = { resourceUri: workshopResourceUri('project-workshop.html') };
export { ENTITY_FILE_URI, ENTITY_FILE_EXTENSION };
export const ENTITY_FILE_TOOL = 'open_v1_entity_file';
const READ_WORKSHOP = 'read_app_workshop';
export const READ_WORKSHOP_STAGE = 'read_app_workshop_stage';
const PREVIEW_RESET = 'preview_app_workshop_reset';
const APPLY_RESET = 'apply_app_workshop_reset';
const PREVIEW_REVIEW_RESET = 'preview_app_workshop_review_reset';
const APPLY_REVIEW_RESET = 'apply_app_workshop_review_reset';
const PREPARE_DRAFT_RESET = 'prepare_workshop_draft_reset';
const PREPARE_REPAIR = 'prepare_workshop_repair';
// 项目卡可携带送审入口、项目审阅槽或模块审阅槽，均由服务端按真实审阅轮次生成。
const DRAFT_REVIEW_ID = /^(?:round:|project:)?[A-Za-z0-9_-]+$/;
const DRAFT_OPERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DRAFT_ACTIONS = ['reset', 'discard'];
const MIME_TYPE = 'text/html;profile=mcp-app';
const projectPathInput = { type: 'string', description: '当前 Codex 项目的本地绝对目录。' };
const workItemPathInput = { type: 'string', description: '需要展示的项目内工作项相对路径。' };

/** 项目工坊的首次打开、刷新和预览都接收明确的项目目录。 */
export const appWorkshopTools = [
  {
    name: SHOW_V0_REVIEW, title: '审阅 V0 需求与盈利建议',
    description: '从阶段 5 正式模块的两级需求拓展记录打开待确认建议，不使用 V1 清单。',
    inputSchema: { type: 'object', required: ['projectPath', 'workItemPath'], additionalProperties: false,
      properties: { projectPath: projectPathInput, workItemPath: workItemPathInput } },
    annotations: { readOnlyHint: true }, _meta: { ui: V0_REVIEW_UI },
  },
  ...workshopDeletionTools,
  ...trackingTools, ...designTools, ...expansionTools, historyTool,
  {
    name: SHOW_APP_WORKSHOP,
    title: '打开当前项目的工作流',
    description: '打开当前项目的工坊，按实际送审状态定位审阅、查看历史或操作平台。',
    inputSchema: {
      type: 'object', required: ['projectPath'],
      properties: { projectPath: projectPathInput, workItemPath: workItemPathInput }, additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: PROJECT_WORKSHOP_UI },
  },
  {
    name: ENTITY_FILE_TOOL,
    title: '数据实体审阅',
    description: '在当前 Codex 标签页中查看并审阅 V1 数据实体。',
    inputSchema: {
      type: 'object', required: ['file'],
      properties: {
        file: {
          type: 'object', required: ['name', 'resourceUri'],
          properties: { name: { type: 'string' }, resourceUri: { type: 'string' } },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: ENTITY_FILE_URI, visibility: ['app'] },
      'openai/ui': { entrypoints: [{ type: 'file', extensions: [ENTITY_FILE_EXTENSION] }] },
    },
  },
  {
    name: READ_WORKSHOP,
    title: '读取 App 研发流程',
    description: '读取项目实际工作项及八个阶段的状态。',
    inputSchema: {
      type: 'object', required: ['projectPath'],
      properties: { projectPath: projectPathInput, workItemPath: workItemPathInput },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: READ_WORKSHOP_STAGE,
    title: '读取阶段输出',
    description: '只读查看指定阶段的审阅结果和登记产物。第 5 阶段按模块和指定的 V 进度读取。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'stageId'], additionalProperties: false,
      properties: {
        stageId: { type: 'string', enum: STAGES },
        visualStage: { type: 'string', enum: ['V0', ...VISUAL_STAGES], description: '第 5 阶段模块进度，按同级标签读取 V0–V4。V0 包含需求、盈利建议与生产分析。须与模块 workItemPath 一起提供。' },
        moduleOverview: { type: 'boolean', description: '按页读取阶段 5 的工作项进度。' },
        view: { type: 'string', enum: ['summary', 'detail', 'attachment', 'deletion'] },
        offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 30 },
        focusPath: workItemPathInput, ownerPath: workItemPathInput,
        platformId: { type: 'string', minLength: 1, maxLength: 100 }, selectedMode: { type: 'string', enum: ['debug', 'release'] },
        attachmentId: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' },
        designHistoryPage: { type: 'integer', minimum: 1, description: '仅阶段 4 使用，按页读取一张已确认的历史设计稿。' },
        projectPath: projectPathInput, workItemPath: workItemPathInput,
      },
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: PREVIEW_REVIEW_RESET,
    title: '核对审阅重置范围',
    description: '用户确认后按真实依赖核对审阅和工作项，签发本次重置凭据。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'workItemPath', 'reviewId', 'reason'], additionalProperties: false,
      properties: {
        projectPath: projectPathInput, workItemPath: workItemPathInput,
        reviewId: { type: 'string' }, reason: { type: 'string', maxLength: 1000 },
      },
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: APPLY_REVIEW_RESET,
    title: '确认重置指定审阅',
    description: '只提交本次凭据绑定的一张审阅卡，原记录作为历史保留。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'token'], additionalProperties: false,
      properties: { projectPath: projectPathInput, token: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
        reopenOnly: { type: 'boolean', description: '回退到上一步审阅并重开原卡供用户修改，仍通知 Codex，等待用户提交，不自动返工。' } },
    },
    annotations: { destructiveHint: true, idempotentHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: PREPARE_REPAIR,
    title: '登记返修指令',
    description: '仅由项目工坊在用户点击发送时核对当前返修范围，为本轮工作项和批次登记一次续作。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'workItemPath', 'repairKey'], additionalProperties: false,
      properties: { projectPath: projectPathInput, workItemPath: workItemPathInput,
        repairKey: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' }, batchId: { type: 'string', minLength: 1 } },
    },
    annotations: { destructiveHint: false, idempotentHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: PREPARE_DRAFT_RESET,
    title: '登记审阅草稿操作',
    description: '仅由项目卡在用户重置或放弃本地草稿后调用，通知 Codex，保留审阅决定和工程文件。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'workItemPath', 'reviewId', 'action', 'operationId'], additionalProperties: false,
      properties: {
        projectPath: projectPathInput, workItemPath: workItemPathInput,
        reviewId: { type: 'string', pattern: DRAFT_REVIEW_ID.source }, action: { type: 'string', enum: DRAFT_ACTIONS },
        operationId: { type: 'string', pattern: DRAFT_OPERATION_ID.source },
      },
    },
    annotations: { destructiveHint: false, idempotentHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: PREVIEW_RESET,
    title: '核对阶段重置范围',
    description: '用户确认后只读核对目标阶段、失效范围和清理清单，签发本次重置凭据。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'workItemPath', 'targetStage', 'reason'], additionalProperties: false,
      properties: {
        projectPath: projectPathInput, workItemPath: workItemPathInput,
        targetStage: { type: 'string' }, reason: { type: 'string', maxLength: 1000 },
        deleteWorkflowFiles: { type: 'boolean', default: false }, deleteEngineeringFiles: { type: 'boolean', default: false },
      },
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: APPLY_RESET,
    title: '确认任务阶段重置',
    description: '由工坊卡片提交明确确认。只执行本次凭据绑定的阶段和精确文件清单。',
    inputSchema: {
      type: 'object', required: ['projectPath', 'token'], additionalProperties: false,
      properties: { projectPath: projectPathInput, token: { type: 'string', pattern: '^[0-9a-f-]{36}$' } },
    },
    annotations: { destructiveHint: true, idempotentHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  ...platformReleaseTools,
  ...workshopImageTools,
  ...gameBalanceTools,
];

/** 工坊提供立项构想、实体、草图及模块审阅资源，供 Codex 挂载工具结果。 */
export const appWorkshopResources = [
  { uri: V0_REVIEW_UI.resourceUri, name: 'V0 需求与盈利建议审阅', mimeType: MIME_TYPE },
  { uri: PROJECT_WORKSHOP_UI.resourceUri, name: '当前项目的工作流', mimeType: MIME_TYPE },
  { uri: ENTITY_FILE_URI, name: '数据实体审阅', mimeType: MIME_TYPE },
  { uri: STAGE1_CONCEPT_REVIEW_UI.resourceUri, name: '阶段 1 立项构想审阅', mimeType: MIME_TYPE },
  { uri: STAGE2_REVIEW_UI.resourceUri, name: '阶段 2 产品定义审阅', mimeType: MIME_TYPE },
  { uri: STAGE3_REVIEW_UI.resourceUri, name: '阶段 3 技术方案审阅', mimeType: MIME_TYPE },
  { uri: STAGE4_STYLE_REVIEW_UI.resourceUri, name: '阶段 4 全局视觉风格审阅', mimeType: MIME_TYPE },
  { uri: STAGE4_APP_STYLE_REVIEW_UI.resourceUri, name: '阶段 4 非游戏 App 风格审阅', mimeType: MIME_TYPE },
  { uri: V2_SKETCH_REVIEW_UI.resourceUri, name: 'V2 草图审阅', mimeType: MIME_TYPE },
  { uri: STAGE5_REVIEW_UI.resourceUri, name: '阶段 5 审阅', mimeType: MIME_TYPE },
  { uri: V3_REVIEW_UI.resourceUri, name: 'V2 拆解与布局审阅', mimeType: MIME_TYPE },
  { uri: V4_ASSET_UI.resourceUri, name: 'V2 正式资产审阅', mimeType: MIME_TYPE },
  { uri: V4_ANIMATION_UI.resourceUri, name: 'V2 帧动画审阅', mimeType: MIME_TYPE },
  { uri: GAME_BALANCE_UI.resourceUri, name: '游戏数值工作台', mimeType: MIME_TYPE },
];

/** 在连接正常时生成本机终端命令。路径只取自当前进程和插件包，绝不使用项目或审阅输入。 */
function restartCommandHtml() {
  const script = fileURLToPath(new URL('../../../../restart-workshop.mjs', import.meta.url));
  const windows = process.platform === 'win32';
  const paths = [process.execPath, script];
  // PowerShell 也把弯引号当作定界符。拒绝有歧义的路径，避免复制出额外指令。
  if (!statSync(script, { throwIfNoEntry: false })?.isFile()
    || paths.some(path => /[\u0000-\u001f\u007f\u2028\u2029]/u.test(path) || (windows && /[‘’‚‛]/u.test(path)))) return '';
  /** 单引号屏蔽变量和命令替换，路径本身的单引号按目标终端规则转义。 */
  const quote = path => "'" + path.replaceAll("'", windows ? "''" : "'\\''") + "'";
  const command = (windows ? '& ' : '') + paths.map(quote).join(' ');
  return command.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** 资源地址指定项目或审阅视图，文件标签和项目工具使用各自的宿主通知。 */
export async function readAppWorkshopResource(uri, { codexPreview = false, sharedCardClient = codexPreview } = {}) {
  const result = await readWorkshopView(uri);
  const [content] = result.contents;
  // 两种卡片加载同一套离线编辑器；其他阶段不传输处理图像的脚本和样式。
  if ([STAGE5_REVIEW_UI.resourceUri, V4_ASSET_UI.resourceUri].includes(uri)) {
    const [css, ...scripts] = await Promise.all(['visual-tuner.css', 'visual-tuner-core.js', 'visual-tuner.js', 'visual-finish.js']
      .map(file => readFile(new URL('../../assets/' + file, import.meta.url), 'utf8')));
    content.text = content.text.replace('</head>', () => '<style>' + css + '</style><script>'
      + scripts.join('\n').replace(/<\/script/gi, '<\\/script') + '</script></head>');
  }
  // 图解和版式属于所有审阅视图，独立打开与 Codex 卡内打开均不依赖聊天续作能力。
  const { style, script } = workshopReviewPresentation({ dashboard: uri === PROJECT_WORKSHOP_UI.resourceUri });
  content.text = content.text.replace('</head>', () => `<style>${style}</style><script>${script}</script></head>`);
  if (sharedCardClient) {
    const cardClient = await readFile(new URL('../../assets/workshop-card-client.js', import.meta.url), 'utf8');
    content.text = content.text.replace('</head>', () => `<script>${cardClient}</script></head>`);
  }
  const markdownMarker = '<!-- WORKSHOP_REVIEW_MARKDOWN -->';
  if (content.text.includes(markdownMarker)) {
    const markup = await readFile(new URL('../../assets/workshop-review-markdown.html', import.meta.url), 'utf8');
    content.text = content.text.replace(markdownMarker, () => markup);
  }
  const choicesMarker = '<!-- PROJECT_REVIEW_CHOICES -->';
  if (content.text.includes(choicesMarker)) {
    const [style, script] = await Promise.all([
      readFile(new URL('../../assets/project-review-choices.css', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/project-review-choices.js', import.meta.url), 'utf8'),
    ]);
    content.text = content.text.replace(choicesMarker, () => `<style>${style}</style><script>${script}</script>`);
  }
  const toastMarker = '<!-- STAGE4_TOAST -->';
  if (content.text.includes(toastMarker)) {
    const toast = await readFile(new URL('../../assets/stage4-toast.html', import.meta.url), 'utf8');
    content.text = content.text.replace(toastMarker, () => toast);
  }
  const artProgressMarker = '<!-- STAGE4_ART_PROGRESS -->';
  if (content.text.includes(artProgressMarker)) {
    const progress = await readFile(new URL('../../assets/stage4-art-progress.html', import.meta.url), 'utf8');
    content.text = content.text.replace(artProgressMarker, () => progress);
  }
  const artReviewMarker = '<!-- STAGE4_ART_REVIEW -->';
  if (content.text.includes(artReviewMarker)) {
    const review = await readFile(new URL('../../assets/stage4-art-review.html', import.meta.url), 'utf8');
    content.text = content.text.replace(artReviewMarker, () => review);
  }
  const marker = '<!-- WORKSHOP_REVIEW_TABS -->';
  if (content.text.includes(marker)) {
    const [style, script] = await Promise.all([
      readFile(new URL('../../assets/workshop-review-tabs.css', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/workshop-review-tabs.js', import.meta.url), 'utf8'),
    ]);
    content.text = content.text.replace(marker, () => `<style>${style}</style><script>${script}</script>`);
  }
  const fieldsMarker = '<!-- WORKSHOP_ENTITY_FIELDS -->';
  if (content.text.includes(fieldsMarker)) {
    const [style, script] = await Promise.all([
      readFile(new URL('../../assets/workshop-entity-fields.css', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/workshop-entity-fields.js', import.meta.url), 'utf8'),
    ]);
    content.text = content.text.replace(fieldsMarker, () => `<style>${style}</style><script>${script}</script>`);
  }
  const entityMarker = '<!-- WORKSHOP_ENTITY_REVIEW -->';
  if (content.text.includes(entityMarker)) {
    const entityReview = await readFile(new URL('../../assets/workshop-entity-review.html', import.meta.url), 'utf8');
    content.text = content.text.replace(entityMarker, () => entityReview);
  }
  if (codexPreview && uri === PROJECT_WORKSHOP_UI.resourceUri) {
    const navigation = await readFile(new URL('../../assets/workshop-inline-review.js', import.meta.url), 'utf8');
    content.text = content.text.replace('<!-- WORKSHOP_RESTART_COMMAND -->', restartCommandHtml);
    content.text = content.text.replace('</head>', () => `<script>${navigation}</script></head>`);
  }
  return result;
}

/** 读取卡片自身资源，通用标签仅按卡片中的显式注入点加载。 */
async function readWorkshopView(uri) {
  if (uri === V0_REVIEW_UI.resourceUri) {
    const [shell, overview, exploration] = await Promise.all(['v0-review', 'workshop-stage-overview', 'workshop-requirement-exploration']
      .map(name => readFile(new URL('../../assets/' + name + '.html', import.meta.url), 'utf8')));
    // 子卡只复用总览的样式和建议表单，不能装入父卡的导航、重置或审批逻辑。
    const text = shell.replace('<!-- V0_STYLES -->', () => overview.match(/<style>[\s\S]*?<\/style>/u)[0])
      .replace('<!-- V0_EXPLORATION -->', () => exploration);
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === GAME_BALANCE_UI.resourceUri) {
    const [shell, script, editor] = await Promise.all([
      readFile(new URL('../../assets/game-balance.html', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/game-balance.js', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/game-balance-model-editor.js', import.meta.url), 'utf8'),
    ]);
    /** 内联卡片组成部分，防止脚本文字提前关闭宿主脚本元素。 */
    const inline = (source) => `<script>${source.replace(/<\/script/gi, '<\\/script')}</script>`;
    const text = shell.replace('<!-- GAME_BALANCE_MODEL_EDITOR -->', () => inline(editor))
      .replace('<!-- GAME_BALANCE_SCRIPT -->', () => inline(script));
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  const styleView = readStage4StyleReviewView(uri);
  if (styleView) {
    const [shell, sourceChoice] = await Promise.all([
      readFile(new URL('../../assets/stage4-style-review.html', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/stage4-style-source.html', import.meta.url), 'utf8'),
    ]);
    // 图集随卡片资源传输一次，所有预设共享本地图像字节。
    const text = shell.replace('<!-- STAGE4_STYLE_SOURCE -->', () => sourceChoice)
      .replace('/* STAGE4_STYLE_VIEW */ null', () => JSON.stringify(styleView));
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if ([STAGE1_CONCEPT_REVIEW_UI.resourceUri, STAGE2_REVIEW_UI.resourceUri, STAGE3_REVIEW_UI.resourceUri].includes(uri)) {
    const shell = await readFile(new URL('../../assets/stage1-concept-review.html', import.meta.url), 'utf8');
    // 只有技术方案卡需要路线控件，前两阶段复用正文与提交机制，不携带路线脚本。
    const routes = uri === STAGE3_REVIEW_UI.resourceUri
      ? await readFile(new URL('../../assets/stage3-technical-routes.html', import.meta.url), 'utf8') : '';
    // 游戏视角属于阶段 2，其他阶段共用页面但不加载图片与相机参数控件。
    const camera = uri === STAGE2_REVIEW_UI.resourceUri ? await Promise.all([
      readFile(new URL('../../assets/game-camera-review.css', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/game-camera-review.js', import.meta.url), 'utf8'),
    ]) : undefined;
    const text = shell.replace('<!-- STAGE3_TECHNICAL_ROUTES -->', () => routes)
      .replace('<!-- GAME_CAMERA_REVIEW -->', () => camera
        ? '<style>' + camera[0] + '</style><script>' + camera[1].replace(/<\/script/gi, '<\\/script') + '</script>' : '');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === STAGE5_REVIEW_UI.resourceUri) {
    // 独立卡与工坊内嵌卡共用自包含页面，避免在宿主内联网请求本地脚本及工程图片。
    const [card, styles, comparison, delivery, grayboxStyle, graybox] = await Promise.all([
      readFile(new URL('../../assets/stage5-review.html', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/stage5-comparison.css', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/stage5-comparison.js', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/stage5-delivery.js', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/stage5-graybox.css', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/stage5-graybox.js', import.meta.url), 'utf8'),
    ]);
    const text = card.replace('<!-- WORKSHOP_STAGE5_COMPARISON -->', () =>
      '<style>' + styles + '\n' + grayboxStyle + '</style><script>'
      + [comparison, delivery, graybox].join('\n').replace(/<\/script/gi, '<\\/script') + '</script>');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V4_ASSET_UI.resourceUri) {
    const [card, viewer] = await Promise.all([
      readFile(new URL('../../assets/stage5-review.html', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/v4-model-viewer.bundle.js', import.meta.url), 'utf8'),
    ]);
    // 独立窗口需要离线查看器。工坊总览已装载同一份库，挂载时按标记跳过重复执行。
    const text = card.replace('</head>', () => '<script data-workshop-model-viewer>'
      + viewer.replace(/<\/script/gi, '<\\/script') + '</script></head>');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V4_ANIMATION_UI.resourceUri) {
    const text = await readFile(new URL('../../assets/v4-frame-animation.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V3_REVIEW_UI.resourceUri) {
    const [shell, overlay, rectTransform] = await Promise.all([
      readFile(new URL('../../assets/v3-review.html', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/v3-decomposition-overlay.js', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/v3-rect-transform.js', import.meta.url), 'utf8'),
    ]);
    const text = shell.replace('<!-- WORKSHOP_V3_HELPERS -->', () =>
      '<script>' + overlay + '\n' + rectTransform + '</script>');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V2_SKETCH_REVIEW_UI.resourceUri) {
    const text = await readFile(new URL('../../assets/v2-sketch-review.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  const projectView = uri === PROJECT_WORKSHOP_UI.resourceUri;
  if (!projectView && uri !== ENTITY_FILE_URI) throw new Error('未知的 App 制作工坊资源');
  const [shell, dashboard, releaseStyle, releaseScript, imageScript, cardActions, deletion, stageOverview, exploration, progressActions] = await Promise.all([
    readFile(new URL('../../assets/entity-review-panel.html', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/app-workshop.html', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-platform-release.css', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-platform-release.js', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-image-generation.js', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-card-actions.js', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-item-deletion.html', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-stage-overview.html', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-requirement-exploration.html', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/workshop-progress-actions.js', import.meta.url), 'utf8'),
  ]);
  const [trackingStyle, trackingScript] = await Promise.all(['css', 'js'].map((extension) =>
    readFile(new URL('../../assets/workshop-tracking.' + extension, import.meta.url), 'utf8')));
  const [designStyle, designScript] = await Promise.all(['css', 'js'].map(extension =>
    readFile(new URL('../../assets/workshop-designs.' + extension, import.meta.url), 'utf8')));
  const [expansionStyle, expansionScript] = await Promise.all(['css', 'js'].map(extension =>
    readFile(new URL('../../assets/workshop-expansion.' + extension, import.meta.url), 'utf8')));
  const [historyStyle, historyScript] = await Promise.all(['css', 'js'].map((extension) =>
    readFile(new URL('../../assets/workshop-history.' + extension, import.meta.url), 'utf8')));
  // 构建产物内复用 V2 离线查看器，历史模型无需重新签发审阅令牌。
  const bundle = new URL('../../assets/v4-model-viewer.bundle.js', import.meta.url);
  const viewer = projectView && existsSync(bundle) ? (await readFile(bundle, 'utf8')).replace(/<\/script/gi, '<\\/script') : '';
  const overview = dashboard.replace('<!-- WORKSHOP_PLATFORM_RELEASE -->', () => `<style>${releaseStyle}\n${trackingStyle}\n${historyStyle}</style><script>${viewer}\n${historyScript}\n${trackingScript}\n${cardActions}\n${releaseScript}</script>`)
    .replace('<!-- WORKSHOP_IMAGE_GENERATION -->', () => `<style>${designStyle}\n${expansionStyle}</style><script>${designScript}</script><script>${expansionScript}</script><script>${imageScript}</script>`)
    .replace('<!-- WORKSHOP_STAGE_OVERVIEW -->', () => deletion + stageOverview + exploration + '<script>' + progressActions + '</script>');
  const text = shell.replace('<!-- APP_WORKSHOP_VIEW -->', () => overview)
    .replace('/* ENTITY_FILE_VIEW */ false', String(uri === ENTITY_FILE_URI))
    .replace('/* PROJECT_WORKSHOP_VIEW */ false', String(projectView));
  return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
}

/** 聊天入口要求明确目录，避免误读插件进程启动时所在的其他项目。 */
function workshopProject(projectPath) {
  if (typeof projectPath !== 'string' || !isAbsolute(projectPath) || projectPath.includes('\0')) {
    throw new WorkflowError('请提供当前项目的绝对目录');
  }
  if (!statSync(projectPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new WorkflowError('项目目录不存在或不是目录');
  }
  return realpathSync(projectPath);
}

/** 供服务端送审和开卡核对归属，不将不含全局版本的局部结果作为工坊总览返回。 */
export function readWorkshopReviewOwner({ projectPath, workItemPath }) {
  return readWorkshopReviewTarget(workshopProject(projectPath), { workItemPath });
}

/** 只核对草稿身份，禁止从浏览器携带标题、填写内容或附件进入通知。 */
function prepareDraftReset(root, { workItemPath, reviewId, action, operationId, ...extra }) {
  if (Object.keys(extra).length || typeof workItemPath !== 'string'
    || typeof reviewId !== 'string' || !DRAFT_REVIEW_ID.test(reviewId) || !DRAFT_ACTIONS.includes(action)
    || typeof operationId !== 'string' || !DRAFT_OPERATION_ID.test(operationId)) {
    throw new WorkflowError('草稿操作必须提供工作项、审阅标识、操作类型和 UUIDv4 操作编号');
  }
  // 独立数值工作台可在尚无工作项时打开。仅接受项目级轮次，消息不使用客户端传来的标题。
  if (workItemPath === '@project') {
    if (!reviewId.startsWith('round:') || readAppWorkshop(root).current) throw new WorkflowError('草稿操作超出当前项目范围');
    return { workItemPath, reviewId, action, title: '项目审阅卡' };
  }
  const { current } = readAppWorkshop(root, { workItemPath });
  if (current?.path !== workItemPath) throw new WorkflowError('草稿工作项不属于当前项目');
  // 复用开卡时的代次核验。已换稿和无持久审阅槽的专项卡仍可放弃本地草稿。
  const work = readJson(root, workItemPath, '工作项');
  const row = localPendingReview(root, current, work, reviewId);
  const label = typeof row?.title === 'string' ? row.title.trim() : '';
  const title = label && label !== reviewId ? label : '审阅卡';
  return { workItemPath, reviewId, action, title };
}

/** 项目工具统一校验显式传入的目录，避免读取服务进程所在的其他项目。 */
export function callAppWorkshopTool(name, { projectPath, ...args } = {}, signal, options) {
  if (name === ENTITY_FILE_TOOL) return {};
  if (name !== OPEN_GAME_BALANCE && gameBalanceTools.some((tool) => tool.name === name)) {
    return callGameBalanceEdit(name, args, signal);
  }
  const root = workshopProject(projectPath);
  if (name === SHOW_V0_REVIEW) return withInspectionPaths(() => v0ReviewSnapshot(readWorkshopReviewTarget(root, args)));
  if (workshopDeletionTools.some(tool => tool.name === name)) return callWorkshopDeletion(root, name, args, signal, options);
  if (name === historyTool.name) return readWorkshopHistory({ ...args, projectPath: root });
  if (designTools.some(tool => tool.name === name)) return callDesignTool(root, name, args);
  if (expansionTools.some(tool => tool.name === name)) return callExpansionTool(root, name, args);
  if (trackingTools.some((tool) => tool.name === name)) return callTrackingTool(name, { ...args, projectPath: root });
  if (name === OPEN_GAME_BALANCE) return openGameBalance(root, args);
  if (name === READ_WORKSHOP_STAGE) return withInspectionPaths(() => readAppWorkshopStage(root, args));
  if (platformReleaseTools.some((tool) => tool.name === name)) return callPlatformReleaseTool(root, name, args, signal);
  if (workshopImageTools.some((tool) => tool.name === name)) return callWorkshopImageTool(root, name, args, signal);
  if (name === PREVIEW_RESET) return previewWorkshopReset(root, args);
  if (name === APPLY_RESET) return applyWorkshopReset(root, args.token, signal);
  if (name === PREVIEW_REVIEW_RESET) return previewWorkshopReviewReset(root, args);
  if (name === APPLY_REVIEW_RESET) return applyWorkshopReviewReset(root, args.token, signal, args.reopenOnly === true);
  if (name === PREPARE_DRAFT_RESET) return prepareDraftReset(root, args);
  if (name === PREPARE_REPAIR) return prepareWorkshopRepair(root, args, signal);
  return readAppWorkshop(root, args, options?.preferredWorkItemPath);
}
