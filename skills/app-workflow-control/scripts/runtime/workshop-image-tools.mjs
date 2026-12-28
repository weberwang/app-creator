import { readWorkshopImageRequest, readWorkshopImages, recordWorkshopImage, requestWorkshopImage } from './workshop-image-generation.mjs';
import { generationReceipt } from './generation-receipts.mjs';

/** 图片请求共用与阶段预览一致的项目、工作项和视觉版本身份。 */
const scope = {
  projectPath: { type: 'string' },
  workItemPath: { type: 'string' },
  stageId: { type: 'string', enum: ['foundation-engineering', 'scene-production'] },
  visualStage: { type: 'string', enum: ['V2'] },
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
  tool('record_workshop_image', '回填生成的图片候选', '回填本次请求的实际图片路径，或登记可重试的失败原因。V2.1 新稿正式交稿后须整批人工确认，确认后自主生产，V4 集中验收。其他阶段沿用原审阅安排。',
    { requestId, status: { type: 'string', enum: ['completed', 'failed'] }, path: { type: 'string' },
      generationTaskPath: { type: 'string', description: '阶段 4 公共 UI 规范及合成须提供 global-ui-standards.md 规定的实际生成记录。主稿控件或专项参考、逐件生图成功回填时，提供已登记 imageRef 和实际 prompt 的任务 JSON 项目相对路径。逐件生图还须提供有序 referenceRefs，界面稿附原图文字读数。' },
      detail: { type: 'string', maxLength: 1000 } },
    ['requestId', 'status']),
  {
    name: 'generation_receipt', title: '记录或恢复供应商生成任务',
    description: '为 V2 付费生成登记意图、任务、结果及产物，返回允许的下一步。供应商请求由调用者执行。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      projectPath: { type: 'string' }, workItemPath: { type: 'string' },
      action: { type: 'string', enum: ['inspect', 'start', 'task', 'result', 'artifact'] },
      assetId: { type: 'string' }, candidateId: { type: 'string' }, provider: { type: 'string' },
      configVersion: { type: 'string' }, inputPath: { type: 'string' },
      inputKind: { type: 'string', enum: ['cg-shot-list'], description: 'CG 镜头单使用此类型，首次提交前核对镜头与实际参考素材。' },
      inputSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      taskId: { type: 'string' }, resultId: { type: 'string' },
      artifactPath: { type: 'string' }, artifactSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    }, required: ['projectPath', 'workItemPath', 'action', 'assetId', 'candidateId', 'provider',
      'configVersion', 'inputPath', 'inputSha256'] },
  },
];

/** 统一由工坊入口固定实际项目目录后分派。 */
export function callWorkshopImageTool(repo, name, args, signal) {
  if (name === 'generation_receipt') return generationReceipt(repo, args, signal);
  if (name === 'read_workshop_images') return { imageGeneration: readWorkshopImages(repo, args) };
  if (name === 'request_workshop_image') return requestWorkshopImage(repo, args, signal);
  if (name === 'read_workshop_image_request') return readWorkshopImageRequest(repo, args);
  return recordWorkshopImage(repo, args, signal);
}
