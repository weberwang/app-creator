import { readWorkshopImageRequest, readWorkshopImages, recordWorkshopImage, requestWorkshopImage } from './workshop-image-generation.mjs';

/** 图片请求共用与阶段预览一致的项目、工作项和视觉版本身份。 */
const scope = {
  projectPath: { type: 'string' },
  workItemPath: { type: 'string' },
  stageId: { type: 'string', enum: ['foundation-engineering', 'scene-production'] },
  visualStage: { type: 'string', enum: ['V2', 'V4'] },
};
const requestId = { type: 'string', pattern: '^[a-f0-9-]{36}$' };

/** 限定界面和执行会话各自使用的输入，不允许提交任意生成上下文。 */
function tool(name, title, description, fields, required, options) {
  return { name, title, description, inputSchema: { type: 'object', additionalProperties: false,
    properties: { ...scope, ...fields }, required: ['projectPath', 'workItemPath', 'stageId', ...required] }, ...options };
}

/** 卡片只能读取和发起，实际生成会话回填可解码的图像或失败原因。 */
export const workshopImageTools = [
  tool('read_workshop_images', '读取审阅卡生图状态', '刷新当前阶段和工作项的图片候选及待办状态。', {}, [],
    { annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } } }),
  tool('request_workshop_image', '从审阅卡生成图片', '按已有出稿门禁登记一个图片目标的生成或重新生成。',
    { targetId: { type: 'string' }, revision: { type: 'integer', minimum: 0 } }, ['targetId', 'revision'],
    { _meta: { ui: { visibility: ['app'] } } }),
  tool('read_workshop_image_request', '读取已登记的生图请求', '读取当前图片目标、冻结的制作依据、图片路线和上一版路径。',
    { requestId }, ['requestId'], { annotations: { readOnlyHint: true } }),
  tool('record_workshop_image', '回填生成的图片候选', '回填本次请求的实际图片路径，或登记可重试的失败原因。回填后等待人工审阅。',
    { requestId, status: { type: 'string', enum: ['completed', 'failed'] }, path: { type: 'string' }, detail: { type: 'string', maxLength: 1000 } },
    ['requestId', 'status']),
];

/** 统一由工坊入口固定实际项目目录后分派。 */
export function callWorkshopImageTool(repo, name, args, signal) {
  if (name === 'read_workshop_images') return { imageGeneration: readWorkshopImages(repo, args) };
  if (name === 'request_workshop_image') return requestWorkshopImage(repo, args, signal);
  if (name === 'read_workshop_image_request') return readWorkshopImageRequest(repo, args);
  return recordWorkshopImage(repo, args, signal);
}
