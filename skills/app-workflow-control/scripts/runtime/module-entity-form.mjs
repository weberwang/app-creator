import { formatEntityGrid } from './module-entity-review-grid.mjs';

/** 一项用户决定对应一次原生表单，避免由模型填写用户意见。 */
export const ACTION = Object.freeze({
  review: 'review', confirm: 'confirm', editEntity: 'edit_entity', addEntity: 'add_entity',
  editField: 'edit_field', deleteField: 'delete_field', addField: 'add_field',
});

/** 原生审阅表单的操作选项由用户从实体的当前快照中选择。 */
const REVIEW_OPERATIONS = new Map([
  ['新增属性', ACTION.addField],
  ['修改数据项', ACTION.editField],
  ['删除数据项', ACTION.deleteField],
  ['确认当前实体', ACTION.confirm],
]);
const NO_FIELD = '无需选择数据项';

/** 展示实际属性的固定网格，原生表单使用纯文本。 */
function entityText(entity) {
  const details = (entity.attributes ?? []).map(({ name, value }) => `${name}：${typeof value === 'string' ? value : JSON.stringify(value)}`);
  return [`实体：${entity.name}`, `说明：${entity.description}`, ...details, '', formatEntityGrid(entity)].join('\n');
}

/** 用可读字段名和稳定标识生成数据项选项，重名属性也能分别操作。 */
function fieldChoices(entity) {
  // 行号保证选项唯一，字段名和标识中包含括号时也不会拼出相同的键。
  return new Map(entity.fields.map(({ id, name }, index) => [`${index + 1}. ${name || id}（${id}）`, id]));
}

/** 同一张原生表单提供新增输入、数据项操作和本实体确认。 */
function entityReviewForm(entity) {
  const choices = fieldChoices(entity);
  const operations = [...REVIEW_OPERATIONS.keys()].filter((name) => choices.size
    || ![ACTION.editField, ACTION.deleteField].includes(REVIEW_OPERATIONS.get(name)));
  return {
    mode: 'form',
    message: `请选择操作。新增属性时填写说明；修改或删除时选择数据项。\n\n${entityText(entity)}`,
    requestedSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', title: '操作', enum: operations },
        ...(choices.size && { field: { type: 'string', title: '数据项', enum: [NO_FIELD, ...choices.keys()], default: NO_FIELD } }),
        description: { type: 'string', title: '新增或修改说明', description: '新增或修改属性时填写自然语言。' },
      },
      required: ['operation'],
    },
  };
}

/** 将菜单提交转成既有单项决定，操作目标来自真实表单答复。 */
function selectedReviewAction(args, response, entity) {
  const content = acceptedContent(response);
  if (!content) return null;
  const action = REVIEW_OPERATIONS.get(content.operation);
  if (!action) throw new Error('请选择有效的审阅操作');
  const fieldId = fieldChoices(entity).get(content.field);
  const usesField = [ACTION.editField, ACTION.deleteField].includes(action);
  if (usesField && !fieldId) throw new Error('请选择要操作的数据项');
  if (!usesField && fieldId) throw new Error('请选择「无需选择数据项」后提交');
  // 用户已经输入的说明不能因误选确认或删除而被悄悄丢弃。
  if ([ACTION.confirm, ACTION.deleteField].includes(action) && typeof content.description === 'string' && content.description.trim()) {
    throw new Error('请用新增或修改操作提交已填写的说明');
  }
  return {
    args: { ...args, action, ...(usesField && { fieldId }) },
    response: { action: response.action, content: { description: content.description, confirm: true } },
  };
}

/** 按操作生成简单原生表单，实际名称、类型和说明来自当前实体版本。 */
export function decisionForm(args, context) {
  const { entity, field } = context;
  if (args.action === ACTION.review) return entityReviewForm(entity);
  const descriptions = {
    [ACTION.confirm]: '请确认以下数据实体。',
    [ACTION.editEntity]: '请填写修改后的实体说明。',
    [ACTION.addEntity]: '请用自然语言说明要新增的数据实体。',
    [ACTION.editField]: `请修改属性「${field?.name ?? ''}」的说明。可以在说明中提出类型、名称或约束的调整。`,
    [ACTION.deleteField]: `请确认删除属性「${field?.name ?? ''}」。`,
    [ACTION.addField]: '请用自然语言说明要新增的属性。',
  };
  const confirmation = args.action === ACTION.confirm || args.action === ACTION.deleteField;
  const properties = confirmation
    ? { confirm: { type: 'boolean', title: '确认', description: '勾选后提交本次决定。', default: false } }
    : { description: {
      type: 'string', title: '说明', description: '使用自然语言填写。', minLength: 1,
      ...((args.action === ACTION.editEntity || args.action === ACTION.editField)
        && { default: args.action === ACTION.editEntity ? entity.description : field.meaning }),
    } };
  return {
    mode: 'form',
    message: `${descriptions[args.action]}${entity ? `\n\n${entityText(entity)}` : ''}`,
    requestedSchema: { type: 'object', properties, required: [confirmation ? 'confirm' : 'description'] },
  };
}

/** 只接受来自宿主的有效表单返回，取消和拒绝保持当前审阅状态。 */
export function acceptedContent(response) {
  if (!response || !['accept', 'decline', 'cancel'].includes(response.action)) throw new Error('用户表单响应无效');
  if (response.action !== 'accept') return null;
  const content = response.content;
  if (!content || typeof content !== 'object' || Array.isArray(content)) throw new Error('用户表单内容无效');
  return content;
}

/** 将真实表单响应转换为存储层接受的用户决定，拒绝无效或隐式确认。 */
function decisionInput(args, response, context) {
  const content = acceptedContent(response);
  if (!content) return null;
  const confirmation = args.action === ACTION.confirm || args.action === ACTION.deleteField;
  if (confirmation && content.confirm !== true) throw new Error('用户尚未勾选确认');
  if (!confirmation && (typeof content.description !== 'string' || !content.description.trim())) throw new Error('用户说明不能为空');
  if (args.action === ACTION.editEntity
    && content.description.replace(/\r\n?/g, '\n') === context.entity.description.replace(/\r\n?/g, '\n')) {
    throw new Error('实体说明尚未修改');
  }
  if (args.action === ACTION.addEntity) return { reviewVersion: args.reviewVersion, description: content.description };
  const base = { reviewVersion: args.reviewVersion, key: args.key };
  if (args.action === ACTION.confirm) return { ...base, description: context.entity.description };
  if (args.action === ACTION.editEntity) return { ...base, description: content.description };
  if (args.action === ACTION.editField) return { ...base, fieldChange: { action: 'edit', fieldId: args.fieldId, description: content.description } };
  if (args.action === ACTION.deleteField) return { ...base, fieldChange: { action: 'delete', fieldId: args.fieldId } };
  return { ...base, fieldChange: { action: 'add', description: content.description } };
}

/** 统一解读逐项菜单和单项表单，取消不生成决定。 */
export function entityFormInput(args, response, context) {
  const selected = args.action === ACTION.review ? selectedReviewAction(args, response, context.entity) : { args, response };
  return selected && decisionInput(selected.args, selected.response, context);
}
