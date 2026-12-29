import { platformReleaseContext, readAppWorkshop } from './app-workshop-state.mjs';
import {
  downloadPlatformMaterials, readPlatformReleaseRequest, recordPlatformReleaseAction, requestPlatformReleaseAction, savePlatformRelease,
} from './platform-release-state.mjs';

/** 平台草稿、用户发起的请求和实际产物回填使用同一项目及平台身份。 */
const scope = {
  projectPath: { type: 'string', description: '当前项目的本地绝对根目录。' },
  workItemPath: { type: 'string', description: '阶段 8 卡片返回的项目内工作项路径。' },
  platformId: { type: 'string' },
};
const mode = { type: 'string', enum: ['debug', 'release'] };
const requestId = { type: 'string', pattern: '^[a-f0-9-]{36}$' };
/** 回填使用实际填写值和可上传文件，物料 ZIP 由控制器统一生成。 */
const materials = {
  type: 'object', additionalProperties: false, properties: {
    fields: { type: 'array', maxItems: 40, items: { type: 'object', additionalProperties: false, required: ['id', 'value'],
      properties: { id: { type: 'string' }, value: { type: 'string', maxLength: 4000 } } } },
    uploads: { type: 'array', maxItems: 32, items: { type: 'object', additionalProperties: false, required: ['id', 'paths'],
      properties: { id: { type: 'string' }, paths: { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 4096 } } } } },
    missing: { type: 'array', maxItems: 50, items: { type: 'object', additionalProperties: false, required: ['label', 'reason'],
      properties: { label: { type: 'string', minLength: 1, maxLength: 100 }, reason: { type: 'string', minLength: 1, maxLength: 400 } } } },
  },
};

/** 构造阶段 8 工具合同，签名密码不出现在工具参数中。 */
function tool(name, title, description, fields, required, options = {}) {
  return { name, title, description, inputSchema: { type: 'object', additionalProperties: false,
    properties: { ...scope, ...fields }, required: ['projectPath', 'platformId', ...required] }, ...options };
}

/** 只有阶段卡可以发起执行请求，聊天负责读取请求、按平台执行并记录实际结果。 */
export const platformReleaseTools = [
  tool('save_platform_release', '回填平台发布要素', '保存材料、SDK 或构建字段。微信运营方案用 wechat-operations、plan 和含 genre、selected 的 JSON 字符串，wechat-evidence 按能力 ID 提交本地核对报告路径。密码字段只接受本机环境变量名。',
    { revision: { type: 'integer' }, section: { type: 'string', enum: ['material', 'sdk', 'field', 'wechat-operations', 'wechat-evidence'] },
      itemId: { type: 'string' }, value: { type: 'string' }, enabled: { type: 'boolean' }, mode, selectedMode: mode },
    ['revision', 'section', 'itemId']),
  tool('request_platform_release_action', '请求执行平台准备或导出', '由平台标签页发起生成图片、替换启动页、检查 SDK、一键执行清理或压缩、打包物料或导出构建候选。',
    { revision: { type: 'integer' }, action: { type: 'string', enum: ['generate-icon', 'generate-startup', 'generate-image', 'check-sdk', 'run-packaging', 'export', 'export-materials', 'check-app-store-preflight'] },
      packagingTasks: { type: 'array', minItems: 1, maxItems: 2, uniqueItems: true,
        items: { type: 'string', enum: ['cleanup', 'compression'] }, description: '仅 run-packaging 提交卡片显示的缺项，清理在前。' },
      itemId: { type: 'string' }, mode, selectedMode: mode },
    ['revision', 'action'], { _meta: { ui: { visibility: ['app'] } } }),
  tool('read_platform_release_request', '读取阶段 8 请求', '读取已登记的阶段 8 用户操作和相应平台材料、SDK、构建字段。秘密字段仅给出本机环境变量名。',
    { requestId }, ['requestId'], { annotations: { readOnlyHint: true } }),
  tool('record_platform_release_action', '回填阶段 8 实际产物或检查', '回填实际本地路径、检查证据或渠道物料。导出物料请提交 materials 字段，工具会返回 ZIP。',
    { requestId, status: { type: 'string', enum: ['completed', 'failed'] }, path: { type: 'string' },
      evidencePath: { type: 'string', description: '打包前任务在 JSON 中逐项记录成功次数及结果，部分失败时仅写成功项。正式签名上传包的 SDK 检查和导出均需提供 sdkPrivacy。Unity、Cocos 的启动图替换和正式导出需提供 engineSplash。格式见 platform-release-review.md。' }, detail: { type: 'string' }, materials,
      sdks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'enabled', 'evidencePath'],
        properties: { id: { type: 'string' }, enabled: { type: 'boolean' }, evidencePath: { type: 'string' } } } } },
    ['requestId', 'status']),
  tool('read_platform_materials_archive', '下载平台物料 ZIP', '按已完成的物料请求读取 ZIP 数据，较大的 ZIP 通过本地路径交付。',
    { requestId }, ['requestId'], { annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } } }),
];

/** 工坊编辑器与聊天回填共用作用域解析和项目边界。 */
export function callPlatformReleaseTool(repo, name, args, signal) {
  const context = platformReleaseContext(readAppWorkshop(repo, { workItemPath: args.workItemPath }));
  if (name === 'save_platform_release') return savePlatformRelease(repo, context, args, signal);
  if (name === 'request_platform_release_action') return requestPlatformReleaseAction(repo, context, args, signal);
  if (name === 'read_platform_release_request') return readPlatformReleaseRequest(repo, context, args);
  if (name === 'read_platform_materials_archive') return downloadPlatformMaterials(repo, context, args);
  return recordPlatformReleaseAction(repo, context, args, signal);
}
