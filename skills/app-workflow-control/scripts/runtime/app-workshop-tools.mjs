import { readFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { readAppWorkshop } from './app-workshop-state.mjs';
import { readAppWorkshopStage } from './app-workshop-stage-output.mjs';
import { WorkflowError } from './io.mjs';
import { STAGE1_CONCEPT_REVIEW_UI } from './stage1-concept-review-tools.mjs';
import { STAGE2_REVIEW_UI } from './stage2-review-tools.mjs';
import { STAGE3_REVIEW_UI } from './stage3-review-tools.mjs';
import { readStage4StyleReviewView, STAGE4_APP_STYLE_REVIEW_UI, STAGE4_STYLE_REVIEW_UI } from './stage4-style-review-tools.mjs';
import { V2_SKETCH_REVIEW_UI } from './v2-sketch-review-tools.mjs';
import { STAGE5_REVIEW_UI, V3_REVIEW_UI, V4_ASSET_UI, V4_ANIMATION_UI } from './stage5-review-tools.mjs';

/** 工坊菜单和原生文件查看器各自拥有独立的 Codex 入口。 */
export const APP_WORKSHOP_TOOL = 'open_app_workshop';
export const APP_WORKSHOP_URI = 'ui://app-workshop/workshop.html';
export const SHOW_APP_WORKSHOP = 'show_app_workshop';
export const PROJECT_WORKSHOP_UI = { resourceUri: 'ui://app-workshop/project-workshop.html' };
export const ENTITY_FILE_URI = 'ui://app-workshop/entity-file.html';
export const ENTITY_FILE_TOOL = 'open_v1_entity_file';
export const ENTITY_FILE_EXTENSION = '.appentity';
const READ_WORKSHOP = 'read_app_workshop';
export const READ_WORKSHOP_STAGE = 'read_app_workshop_stage';
const MIME_TYPE = 'text/html;profile=mcp-app';
const projectPathInput = { type: 'string', description: '当前 Codex 项目的本地绝对目录。' };
const workItemPathInput = { type: 'string', description: '需要展示的项目内工作项相对路径。' };

/** Codex 的侧栏会将工具图标转为主题色，单色蒙版完整保留流程图形的透明轮廓。 */
const sidebarIcon = await readFile(new URL('../../assets/workshop-sidebar-mask.png', import.meta.url));

/** 聊天中打开项目工坊，全局入口和面板的后续查询沿用原有工具。 */
export const appWorkshopTools = [
  {
    name: APP_WORKSHOP_TOOL,
    title: 'App 制作工坊',
    description: '打开 App 制作工坊，查看七个研发阶段、当前工作项及实际状态。',
    icons: [{ src: `data:image/png;base64,${sidebarIcon.toString('base64')}`, mimeType: 'image/png', sizes: ['128x128'] }],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: APP_WORKSHOP_URI, visibility: ['app'] },
      'openai/ui': { entrypoints: [{ type: 'global' }] },
    },
  },
  {
    name: SHOW_APP_WORKSHOP,
    title: '打开当前项目的工作流',
    description: '在项目聊天中展示 App 制作工坊。使用当前聊天的项目根目录读取 .workflow-control/ 工作项、七个阶段和已登记输出。',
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
    description: '在当前 Codex 标签页中查看和修改 V1 数据实体。',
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
    description: '读取项目实际工作项及七个研发阶段的状态。',
    inputSchema: {
      type: 'object',
      properties: { projectPath: projectPathInput, workItemPath: workItemPathInput },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: READ_WORKSHOP_STAGE,
    title: '读取阶段输出',
    description: '只读预览工坊当前项目中指定阶段已登记的输出。',
    inputSchema: {
      type: 'object', required: ['stageId'], additionalProperties: false,
      properties: {
        stageId: { type: 'string', enum: ['commercial-initiation', 'requirements-scope', 'global-baseline', 'foundation-engineering', 'scene-production', 'cross-module-integration', 'global-integration-validation'] },
        projectPath: projectPathInput, workItemPath: workItemPathInput,
      },
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
];

/** 工坊提供立项构想、实体、草图及模块审阅资源，供 Codex 挂载工具结果。 */
export const appWorkshopResources = [
  { uri: APP_WORKSHOP_URI, name: 'App 制作工坊', mimeType: MIME_TYPE },
  { uri: PROJECT_WORKSHOP_UI.resourceUri, name: '当前项目的工作流', mimeType: MIME_TYPE },
  { uri: ENTITY_FILE_URI, name: '数据实体审阅', mimeType: MIME_TYPE },
  { uri: STAGE1_CONCEPT_REVIEW_UI.resourceUri, name: '阶段 1 立项构想审阅', mimeType: MIME_TYPE },
  { uri: STAGE2_REVIEW_UI.resourceUri, name: '阶段 2 产品定义审阅', mimeType: MIME_TYPE },
  { uri: STAGE3_REVIEW_UI.resourceUri, name: '阶段 3 技术方案审阅', mimeType: MIME_TYPE },
  { uri: STAGE4_STYLE_REVIEW_UI.resourceUri, name: '阶段 4 全局视觉风格审阅', mimeType: MIME_TYPE },
  { uri: STAGE4_APP_STYLE_REVIEW_UI.resourceUri, name: '阶段 4 非游戏 App 风格审阅', mimeType: MIME_TYPE },
  { uri: V2_SKETCH_REVIEW_UI.resourceUri, name: 'V2 草图审阅', mimeType: MIME_TYPE },
  { uri: STAGE5_REVIEW_UI.resourceUri, name: '阶段 5 审阅', mimeType: MIME_TYPE },
  { uri: V3_REVIEW_UI.resourceUri, name: 'V3 拆解与布局审阅', mimeType: MIME_TYPE },
  { uri: V4_ASSET_UI.resourceUri, name: 'V4 正式资产审阅', mimeType: MIME_TYPE },
  { uri: V4_ANIMATION_UI.resourceUri, name: 'V4 帧动画审阅', mimeType: MIME_TYPE },
];

/** 资源地址决定启动模式，避免文件标签短暂请求或显示工坊首页。 */
export async function readAppWorkshopResource(uri) {
  const styleView = readStage4StyleReviewView(uri);
  if (styleView) {
    const shell = await readFile(new URL('../../assets/stage4-style-review.html', import.meta.url), 'utf8');
    // 图集随卡片资源传输一次，所有预设共享本地图像字节。
    const text = shell.replace('/* STAGE4_STYLE_VIEW */ null', () => JSON.stringify(styleView));
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if ([STAGE1_CONCEPT_REVIEW_UI.resourceUri, STAGE2_REVIEW_UI.resourceUri, STAGE3_REVIEW_UI.resourceUri].includes(uri)) {
    const text = await readFile(new URL('../../assets/stage1-concept-review.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === STAGE5_REVIEW_UI.resourceUri) {
    const text = await readFile(new URL('../../assets/stage5-review.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V4_ASSET_UI.resourceUri) {
    const [card, viewer] = await Promise.all([
      readFile(new URL('../../assets/stage5-review.html', import.meta.url), 'utf8'),
      readFile(new URL('../../assets/v4-model-viewer.bundle.js', import.meta.url), 'utf8'),
    ]);
    // 内嵌浏览器构建产物时避免字符串内容提前关闭宿主脚本元素。
    const text = card.replace('/* V4_MODEL_VIEWER */', () => viewer.replace(/<\/script/gi, '<\\/script'));
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V4_ANIMATION_UI.resourceUri) {
    const text = await readFile(new URL('../../assets/v4-frame-animation.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V3_REVIEW_UI.resourceUri) {
    const text = await readFile(new URL('../../assets/v3-review.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  if (uri === V2_SKETCH_REVIEW_UI.resourceUri) {
    const text = await readFile(new URL('../../assets/v2-sketch-review.html', import.meta.url), 'utf8');
    return { contents: [{ uri, mimeType: MIME_TYPE, text, _meta: { ui: { prefersBorder: true } } }] };
  }
  const projectView = uri === PROJECT_WORKSHOP_UI.resourceUri;
  if (!projectView && uri !== APP_WORKSHOP_URI && uri !== ENTITY_FILE_URI) throw new Error('未知的 App 制作工坊资源');
  const [shell, dashboard] = await Promise.all([
    readFile(new URL('../../assets/entity-review-panel.html', import.meta.url), 'utf8'),
    readFile(new URL('../../assets/app-workshop.html', import.meta.url), 'utf8'),
  ]);
  const text = shell.replace('<!-- APP_WORKSHOP_VIEW -->', () => dashboard)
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
  return projectPath;
}

/** 各入口复用同一读取逻辑，工作项和阶段引用仍由控制器限制在项目内。 */
export function callAppWorkshopTool(repo, name, { projectPath, ...args } = {}) {
  if (name === APP_WORKSHOP_TOOL || name === ENTITY_FILE_TOOL) return {};
  const root = name === SHOW_APP_WORKSHOP || projectPath !== undefined ? workshopProject(projectPath) : repo;
  if (name === READ_WORKSHOP_STAGE) return readAppWorkshopStage(root, args);
  return readAppWorkshop(root, args);
}
