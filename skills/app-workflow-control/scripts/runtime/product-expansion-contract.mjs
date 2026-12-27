import { readFileSync } from 'node:fs';
import loadDependency from '../../../app-skill-runtime/dependencies.cjs';
import { WorkflowError } from './io.mjs';

/** 文件按真实字节限流，创意数量与拓展层级不设配额。 */
export const expansionBytes = 16 * 1024 * 1024;
let schema;
let validator;
const rules = new Map();

/** 仅在实际读取创意稿时初始化校验器，避免增加其他工作流的启动成本。 */
export function checkContract(name, data) {
  let validate = rules.get(name);
  if (!validate) {
    schema ??= JSON.parse(readFileSync(new URL('../../schemas/product-expansion.schema.json', import.meta.url), 'utf8'));
    const rule = name === 'record' ? schema.$defs.record : schema.oneOf.find(row => row.properties.action.const === name);
    if (!rule) throw new WorkflowError('未知创意拓展操作');
    const Ajv = loadDependency('ajv/dist/2020.js');
    validator ??= new Ajv({ ownProperties: true, strictNumbers: true });
    validate = validator.compile({ $defs: schema.$defs, ...rule });
    rules.set(name, validate);
  }
  if (!validate(data)) {
    const { instancePath, params, keyword } = validate.errors[0];
    throw new WorkflowError('创意拓展 ' + name + instancePath + ' 格式有误（' + keyword + '）'
      + (params.additionalProperty ?? params.missingProperty ?? ''));
  }
}

/** 编号供技术方案和 V0 稳定引用，不依赖标题、分组顺序或列表位置。 */
export function designKey(value, name) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,79}$/u.test(value)) {
    throw new WorkflowError(name + ' 须为稳定编号，仅使用文字、数字、点、短横线和下划线');
  }
  return value;
}

/** 忽略排版差别，同义词和不同用途则由生成者根据项目语境判断。 */
export function titleKey(value) {
  const key = value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}\s]/gu, '');
  if (!key) throw new WorkflowError('创意和分组名称须有具体内容');
  return key;
}

/** 逐层剥离依赖。父子层次仅影响显示，不能隐式变成必需前置。 */
function checkLinks(ideas, hierarchy) {
  const incoming = new Map(ideas.map(idea => [idea.id, 0]));
  const outgoing = new Map();
  for (const idea of ideas) {
    const targets = hierarchy ? (idea.parentId ? [idea.parentId] : []) : idea.requires;
    for (const id of targets) {
      if (!incoming.has(id)) throw new WorkflowError(idea.title + (hierarchy ? ' 的上级不存在' : ' 的必要依赖不存在或仍被使用'));
      if (!outgoing.has(id)) outgoing.set(id, []);
      outgoing.get(id).push(idea.id);
    }
    incoming.set(idea.id, targets.length);
  }
  const ready = [...incoming.keys()].filter(id => !incoming.get(id));
  for (const id of ready) {
    for (const next of outgoing.get(id) ?? []) {
      incoming.set(next, incoming.get(next) - 1);
      if (!incoming.get(next)) ready.push(next);
    }
  }
  if (ready.length !== ideas.length) throw new WorkflowError(hierarchy ? '创意层级不能循环' : '必要依赖不能循环');
}

/** 请求只绑定当前稿内的一个有效目标，禁止用空白输入误触发自由发散。 */
export function checkRequest(record, request) {
  const { mode, text, targetId } = request;
  // 分组可省略文字让 AI 自由联想，提交了文字则必须有实际内容。
  if (text !== undefined && mode !== 'input' && mode !== 'group') throw new WorkflowError('此拓展方式不接受输入文字');
  if ((mode === 'input' || text !== undefined) && !text?.trim()) throw new WorkflowError('请填写非空白的想法');
  const targets = mode === 'group' ? record.groups : mode === 'idea' ? record.ideas : null;
  if (targets ? !targets.some(row => row.id === targetId) : targetId !== undefined) {
    throw new WorkflowError('请核对创意拓展的目标');
  }
}

/** 记录重新打开时复核完整性，草稿可暂存依赖冲突，确认时必须由用户解决。 */
export function checkRecord(record) {
  checkContract('record', record);
  const groupIds = new Set();
  const groupNames = new Set();
  for (const group of record.groups) {
    designKey(group.id, '分组编号');
    const name = titleKey(group.title);
    if (groupIds.has(group.id) || groupNames.has(name)) throw new WorkflowError('创意分组重复');
    groupIds.add(group.id);
    groupNames.add(name);
  }
  const byId = new Map(record.ideas.map(row => [row.id, row]));
  const titles = new Set();
  const removed = new Set(record.deleted.map(row => row.id));
  if (byId.size !== record.ideas.length) throw new WorkflowError('创意编号重复');
  for (const idea of record.ideas) {
    designKey(idea.id, '创意编号');
    const key = titleKey(idea.title);
    if (titles.has(key) || removed.has(idea.id)) throw new WorkflowError('创意名称重复或编号已经删除');
    titles.add(key);
    if (!groupIds.has(idea.groupId) || (idea.parentId && byId.get(idea.parentId)?.groupId !== idea.groupId)) {
      throw new WorkflowError('创意分组或同组上级不存在');
    }
    if (!idea.description.trim() || (idea.conflict !== undefined && !idea.conflict.trim())) {
      throw new WorkflowError('说明和冲突理由不能是空白');
    }
  }
  checkLinks(record.ideas, true);
  checkLinks(record.ideas, false);
  if (record.request) {
    if (record.decision) throw new WorkflowError('有待处理的拓展请求不能确认');
    checkRequest(record, record.request);
  }
}

/** 只有生效项进入正式范围，未勾选的父项不能随子项进入下游。 */
export function projectScope(record) {
  if (record.decision.action === 'skip') return { ideas: [] };
  const groups = new Map(record.groups.map(group => [group.id, group.title]));
  const byId = new Map(record.ideas.map(idea => [idea.id, idea]));
  const ideas = [];
  for (const idea of record.ideas) {
    if (!idea.selected) continue;
    if (idea.conflict) throw new WorkflowError(idea.title + ' 与原需求冲突，请取消选择或回到阶段 2 复核。' + idea.conflict);
    for (const id of idea.requires) {
      if (!byId.get(id).selected) throw new WorkflowError(idea.title + ' 需要 ' + byId.get(id).title + '，请手动加入前置或取消该创意');
    }
    const { id, title, description, groupId, parentId, requires } = idea;
    ideas.push({ id, title, description, groupTitle: groups.get(groupId), requires,
      ...(byId.get(parentId)?.selected && { parentId }) });
  }
  return { ideas };
}
