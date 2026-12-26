import { projectDesigns } from './project-designs.mjs';
import { WorkflowError } from './io.mjs';

/** 界面仅能保存创意、选择和排期。影响分析及制作交接由控制器处理。 */
const identity = { projectPath: { type: 'string' }, projectId: { type: 'string', minLength: 1 }, workItemPath: { type: 'string' } };
const choices = { type: 'array', maxItems: 20, items: { type: 'object', additionalProperties: false,
  required: ['id', 'decision'], properties: { id: { type: 'string' }, decision: { type: 'string', enum: ['accepted', 'deferred'] },
    adjustment: { type: 'string', maxLength: 2000 } } } };
const actions = ['create', 'decide', 'resume', 'reopen'];
export const designTools = [{
  name: 'read_workshop_designs', title: '读取项目设计清单', description: '按需读取本项目的新增设计、影响和排期，不预加载其他阶段。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: Object.keys(identity), properties: identity },
}, {
  name: 'save_workshop_design', title: '保存新增设计或选择', description: '仅登记设计与用户选择，不创建生产模块或更改批准决定。',
  _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: [...Object.keys(identity), 'action', 'version'],
    properties: { ...identity, action: { type: 'string', enum: actions }, version: { type: 'string' }, id: { type: 'string' },
      title: { type: 'string', maxLength: 80 }, description: { type: 'string', maxLength: 2000 }, choices,
      destination: { type: 'string', enum: ['now', 'after', 'next', 'design', 'backlog', 'discarded'] }, afterModuleId: { type: 'string' } } },
}];

/** 目录已由工坊入口校验；仍需限制写入动作，不能让页面伪造评估或领取未确认范围。 */
export function callDesignTool(repo, name, { workItemPath, projectId, ...input }) {
  if (!projectId || typeof projectId !== 'string') throw new WorkflowError('缺少设计所属项目');
  const params = { repo, workItem: workItemPath, projectId };
  if (name === 'read_workshop_designs' && !Object.keys(input).length) return projectDesigns(params);
  if (name !== 'save_workshop_design' || !actions.includes(input.action)) throw new WorkflowError('不支持的设计操作');
  return projectDesigns({ ...params, input });
}
