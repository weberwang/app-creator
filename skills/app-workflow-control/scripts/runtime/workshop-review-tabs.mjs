import { createHash, randomUUID } from 'node:crypto';
import { currentReviewDecisionSource } from './workshop-review-decision.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { assertV3BackgroundLayout } from './v3-review-model.mjs';
import { pruneWorkshopReviewTokens, readWorkshopReviewToken, readMemoryReviewToken } from './workshop-review-tokens.mjs';
import { readPendingStage3Review } from './stage3-review-tools.mjs';
import { approveEntityDeletionPlan, createEntityDeletionPlan, entityDeletionImpactInput } from './module-entity-deletion.mjs';

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const SCOPE = /^[a-f0-9]{64}$/;
const MAX_FEEDBACK = 4000;
const memoryTabBindings = new Map();
const SAVE_TAB = 'save_workshop_review_tab';
const TAB_OPERATIONS = ['edit', 'delete', 'add', 'clear'];

/** 技术方案先登记影响、再让用户逐项确认，与属性反馈共用草稿身份。 */
export const stage3DeletionTools = [
  { name: 'read_stage3_entity_deletions', title: '读取阶段 3 实体删除影响', description: '按原技术方案审阅令牌读取待分析的实体及已保存的影响方案。',
    annotations: { readOnlyHint: true }, inputSchema: { type: 'object', additionalProperties: false,
      required: ['token'], properties: { token: { type: 'string', pattern: TOKEN.source } } } },
  { name: 'prepare_stage3_entity_deletion', title: '登记阶段 3 实体删除影响', description: '登记受影响的功能、设计、验收和接手方式，等待用户在原技术方案卡确认。',
    inputSchema: { type: 'object', additionalProperties: false, required: ['token', 'id', 'impacts'],
      properties: { token: { type: 'string', pattern: TOKEN.source }, id: { type: 'string' }, ...entityDeletionImpactInput } } },
  { name: 'approve_stage3_entity_deletion', title: '确认阶段 3 实体删除影响', description: '只供卡片保存用户确认及主动取消的功能。',
    _meta: { ui: { visibility: ['app'] } }, inputSchema: { type: 'object', additionalProperties: false,
      required: ['token', 'id', 'planVersion', 'cancelImpactIds'], properties: { token: { type: 'string', pattern: TOKEN.source },
        id: { type: 'string' }, planVersion: { type: 'string' }, cancelImpactIds: { type: 'array', items: { type: 'string' } } } } },
];

/** 仅审阅视图能保存当前稿件的标签操作。 */
export const workshopReviewTabTools = [{
  name: SAVE_TAB,
  title: '保存当前审阅标签的操作',
  description: '逐项保存修改、删除、新增属性或撤销，整卡审阅由用户统一提交。',
  _meta: { ui: { visibility: ['app'] } },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['token', 'id', 'operation'],
    properties: {
      token: { type: 'string', pattern: TOKEN.source }, id: { type: 'string' },
      operation: { type: 'string', enum: TAB_OPERATIONS },
      description: { type: 'string' }, change: { type: 'object' },
    },
  },
}];

/** 审阅草稿保存在插件自己的目录，存储路径禁止通过符号链接改变。 */
function storageRoot({ create = true } = {}) {
  const path = process.env.WORKSHOP_REVIEW_TABS_DIR
    ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'review-tabs');
  if (!isAbsolute(path)) throw new WorkflowError('审阅标签目录须为绝对路径');
  const root = resolve(path);
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!existsSync(root)) return root;
  if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) throw new WorkflowError('审阅标签目录无效');
  return root;
}

/** 仅收集卡片实际可见的并列选项，保持布局树和时间序列的原有组织。 */
function visibleTabs(value) {
  /** 即使无需显示标签，单项和父级下的子项也可以独立编辑。 */
  const peers = (items, label, prefix = '') => (items || []).flatMap((row) => [
    { id: `${prefix}${row.id}`, label: row.feedbackLabel ?? row[label],
      ...(prefix === 'layout:' && row.role === 'background' && { role: row.role }) },
    ...globalFields(row.globalEntities), ...peers(row.children, 'title', prefix),
  ]);
  /** 保存实体与字段的从属关系，避免同一份反馈同时要求删除实体和修改其字段。 */
  const globalFields = (entities) => (entities || []).flatMap((entity) => [
    { id: entity.id, label: entity.title, fieldIds: (entity.children || []).map(({ id }) => id) },
    ...(entity.children || []).map((field) => ({ id: field.id, label: field.feedbackLabel ?? field.title, entityId: entity.id })),
    { id: `${entity.id}:add-field`, label: `${entity.title} / 属性`, entityId: entity.id, addOnly: true },
  ]);
  if (value.reviewKind === 'technical-plan') {
    /** 章节意见跟随实际页签，数据章节允许删除实体及分别审阅其字段。 */
    const sectionTabs = (items = [], visible = true, parentData = false) => items.flatMap((item) => {
      const childrenVisible = visible && Boolean(item.children?.some((child) => child.children?.length));
      const data = parentData || Boolean(item.globalEntities?.length);
      const containsData = item.children?.some((child) => child.globalEntities?.length);
      return [
        ...(visible && !data && !containsData ? [{ id: item.id, label: item.title, noteOnly: true }] : []),
        ...globalFields(item.globalEntities),
        ...sectionTabs(item.children, childrenVisible, data),
      ];
    });
    return [...globalFields(value.globalEntities), ...sectionTabs(value.items)];
  }
  if (value.kind === 'decomposition' && value.v3) return peers(value.v3.elements, 'title');
  if (value.v3) return [...peers(value.v3.nodes, 'title', 'layout:'),
    ...peers(value.v3.nodes, 'title', 'layout-note:'),
    ...peers(value.items, 'title', 'material:')];
  if (value.sketches) {
    const states = new Map();
    const variants = [];
    for (const sketch of value.sketches) {
      const state = sketch.state.trim();
      if (!states.has(state)) states.set(state, { id: sketch.id, label: state });
      // 同一状态可出现在不同草图，分段编码后让反馈只指向该稿的局部表现。
      for (const variant of sketch.variants ?? []) {
        variants.push({
          id: `sketch-variant:${encodeURIComponent(sketch.id)}:${encodeURIComponent(variant.stateId)}`,
          label: `${sketch.name || sketch.id} / ${variant.state}的差异表现`,
        });
      }
    }
    const labels = (value.sketchLabels ?? []).map(({ id, number, common, state, label }) => ({
      id, label: common ? `公共数字标签 ${number} / ${label}` : `${state} / 数字标签 ${number} / ${label}`,
    }));
    const tabs = [...peers([...states.values()], 'label'), ...peers(
      value.sketches.map((sketch) => ({ ...sketch, title: sketch.title || sketch.state })), 'title', 'sketch:',
    ), ...variants, ...labels];
    // 主状态直接使用草图标识，不能让自由填写的标识冒用系统生成的差异项。
    if (variants.length && new Set(tabs.map(({ id }) => id)).size !== tabs.length) {
      throw new WorkflowError('V2 草图标识与审阅项标识冲突，请调整草图标识');
    }
    return tabs;
  }
  if (value.reviewKind === 'global-style') {
    // 内置预设仅供选择，允许记录与实际风格绑定的 AI 配色候选意见。
    return peers((value.palettes || []).filter(({ id, styleId }) =>
      typeof id === 'string' && id.startsWith('ai-') && typeof styleId === 'string' && styleId), 'label', 'palette:');
  }
  if (value.presets || value.palettes) return [...peers(value.presets, 'label', 'style:'), ...peers(value.palettes, 'label', 'palette:')];
  // 盈利模式由工作流固定定义，只允许单选。方案正文中的章节仍能单独提交意见。
  const options = value.reviewKind === 'monetization' ? [] : peers(value.options, 'label');
  return [...options, ...peers(value.items, 'title'), ...globalFields(value.globalEntities)];
}

/** 令牌定位当前审阅，稿件指纹让重新打开同一版时仍可读到已保存操作。 */
export async function attachWorkshopReviewTabs(value, context) {
  const singleSketchState = value?.decision === 'NOT_REQUIRED' && Array.isArray(value.sketches);
  if ((!singleSketchState && value?.decision !== 'PENDING') || !TOKEN.test(value?.token ?? '')) return value;
  const tabs = visibleTabs(value);
  if (!tabs.length && !['global-style', 'technical-plan'].includes(value.reviewKind)) return value;
  // 资产卡的标签意见跟随本次对话，切换标签只须保留在当前卡片内存。
  if (value.kind === 'asset-review') return { ...value, tabReview: { token: value.token, edits: [], transient: true } };
  // 草图编号与历史入口均为展示信息，断线恢复时可能不携带，不能改变原稿绑定。
  const { token, sketchLabels, historyId, ...snapshot } = value;
  // 技术路线选择会实时更新预览，稳定的轮次已绑定所有源文件，切换方案不应重置同卡的章节或实体草稿。
  const identity = value.reviewKind === 'technical-plan' && value.technicalRoutes?.length
    ? { projectPath: value.projectPath, workItemPath: value.workItemPath, reviewVersion: value.reviewVersion,
      reviewRef: value.reviewRef, technicalRoutesRef: value.technicalRoutesRef, globalDataDraftRef: value.globalDataDraftRef }
    : snapshot;
  const scope = createHash('sha256').update(JSON.stringify([context, identity])).digest('hex');
  const root = storageRoot();
  const path = `bindings/${token}.json`;
  pruneWorkshopReviewTokens(root, path);
  const exists = existsSync(join(root, path));
  if (exists) {
    if (readWorkshopReviewToken(root, path, '审阅标签绑定').scope !== scope) throw new WorkflowError('审阅标签令牌已绑定另一版本');
  }
  const binding = { scope, tabs, ...(value.reviewKind === 'global-style' && { presetPolicy: 'stage4' }),
    ...(value.kind === 'decomposition' && { scopedV3Decomposition: true }),
    ...(value.reviewKind === 'technical-plan' && { scopedTechnicalPlan: true }) };
  if (!exists || binding.presetPolicy === 'stage4' || binding.scopedTechnicalPlan || binding.scopedV3Decomposition || sketchLabels) {
    await atomicWriteJson(root, path, binding);
  }
  return { ...value, tabReview: { token, edits: readEdits(root, scope, binding).edits } };
}

/** 恢复现有令牌的标签绑定与草稿，读取过程不创建文件。 */
export function existingWorkshopReviewTabs(token, memoryToken) {
  const root = storageRoot({ create: false });
  const path = `bindings/${token}.json`;
  if (!existsSync(join(root, path))) return null;
  const binding = readJson(root, path, '审阅标签绑定');
  if (!SCOPE.test(binding.scope)) throw new WorkflowError('审阅标签绑定无效');
  if (memoryToken) {
    for (const token of memoryTabBindings.keys()) if (!readMemoryReviewToken(token)) memoryTabBindings.delete(token);
    if (!readMemoryReviewToken(memoryToken)) throw new WorkflowError('审阅令牌已过期，请重新打开卡片');
    memoryTabBindings.set(memoryToken, binding);
  }
  return { token: memoryToken || token, edits: readEdits(root, binding.scope, binding).edits };
}

/** 总览重新签发的内存令牌沿用原稿的标签绑定与草稿锁。 */
function reviewTabBinding(root, token) {
  const memory = memoryTabBindings.get(token);
  if (memory && !readMemoryReviewToken(token)) {
    memoryTabBindings.delete(token);
    throw new WorkflowError('审阅令牌已过期，请重新打开卡片');
  }
  return memory ?? readWorkshopReviewToken(root, `bindings/${token}.json`, '审阅标签绑定');
}

/** 无草稿时保留空列表；已保存记录始终按稿件指纹读取。 */
function readEdits(root, scope, binding) {
  const path = `drafts/${scope}.json`;
  const stored = existsSync(join(root, path)) ? readJson(root, path, '审阅标签草稿') : { edits: [] };
  const content = { ...stored, edits: stored.edits ?? [] };
  // 技术方案按章节、实体和字段的展示顺序组织反馈。
  // 拆解卡只读取原图编号的草稿，已去掉的材料页签意见不参与提交。
  const scoped = binding?.presetPolicy === 'stage4' || binding?.scopedV3Decomposition;
  const allowed = scoped ? new Set(binding.tabs.map(({ id }) => id)) : null;
  if (binding?.scopedTechnicalPlan) return { path, ...content, edits: orderedTechnicalEdits(binding.tabs, content.edits) };
  return { path, ...content, edits: allowed ? content.edits.filter(({ id }) => allowed.has(id)) : content.edits };
}

/** 只收集当前稿件中允许的操作，顺序与方案页签和字段顺序一致。 */
function orderedTechnicalEdits(tabs, edits) {
  const saved = new Map(edits.map((item) => [item.id, item]));
  return tabs.flatMap(({ id, noteOnly, fieldIds, addOnly }) => {
    if (addOnly) return edits.filter((item) => item.operation === 'add' && item.targetId === id);
    const edit = saved.get(id);
    if (edit?.operation === 'edit' && !fieldIds) return [edit];
    if (edit?.operation === 'delete' && !noteOnly) return [edit];
    return [];
  });
}

/** 旧标签绑定未记录审阅类型，通过原审阅令牌重新读取方案，禁止旧卡继续编辑预设。 */
function stage4Binding(token, binding) {
  if (binding.presetPolicy === 'stage4') return binding;
  // 旧阶段 4 绑定同时记录画法和配色，其他卡不读取阶段 4 的令牌目录。
  if (!Array.isArray(binding.tabs) || !binding.tabs.some(({ id }) => id.startsWith('style:'))
    || !binding.tabs.some(({ id }) => id.startsWith('palette:'))) return binding;
  const defaults = join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills');
  for (const [name, variable] of [
    ['stage4-style-review', 'STAGE4_STYLE_REVIEW_TOKENS_DIR'],
    ['stage4-app-style-review', 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR'],
  ]) {
    const directory = process.env[variable] ?? join(defaults, name);
    if (!isAbsolute(directory)) continue;
    const root = process.env[variable] === undefined ? homedir() : dirname(resolve(directory));
    const tokenPath = repoPath(root, relative(root, join(directory, `${token}.json`)).replaceAll('\\', '/'), '审阅令牌');
    if (!existsSync(tokenPath.absolute)) continue;
    const stage = readWorkshopReviewToken(root, tokenPath.relative, '阶段 4 审阅令牌');
    const proposal = readJson(stage.root, stage.proposalPath, '阶段 4 风格方案');
    const generated = new Set((proposal.generatedPalettes || [])
      .filter(({ id, styleId }) => typeof id === 'string' && id.startsWith('ai-') && typeof styleId === 'string' && styleId)
      .map(({ id }) => `palette:${id}`));
    return { ...binding, tabs: binding.tabs.filter(({ id }) => generated.has(id)), presetPolicy: 'stage4' };
  }
  return binding;
}

/** 结构化拆解编辑仍由 V2 合同终审，本工具仅约束草稿的标签和长度。 */
function savedEntry(args, tab) {
  const { id, operation, change } = args;
  const description = args.description?.trim();
  if (operation === 'edit' && !description) throw new WorkflowError('请填写标签修改说明');
  if (operation === 'add' && !description) throw new WorkflowError('请填写新增属性说明');
  if (operation === 'add' && change !== undefined) throw new WorkflowError('新增属性只接受说明');
  if (description?.length > MAX_FEEDBACK) throw new WorkflowError('标签修改说明超过 4000 字');
  const layoutChange = change?.action === 'layout' && operation === 'edit' && id === `layout:${change.id}`;
  if (change !== undefined && (typeof change !== 'object' || change === null || Array.isArray(change)
    || (!layoutChange && (change.id !== id || change.action !== operation)) || JSON.stringify(change).length > MAX_FEEDBACK)) {
    throw new WorkflowError('结构化修改与当前标签不匹配');
  }
  // 保存前拦截拉伸草稿，避免重开时恢复到无法通过终审的背景布局。
  if (tab.role === 'background' && change) assertV3BackgroundLayout(change);
  return { id, label: tab.label || id, operation, ...(description && { description }), ...(change && { change }) };
}

/** 旧版卡片可能只登记了属性行，从原稿重建标签并保留原草稿范围。 */
export function recoverStage3EntityTabs(token, binding, id) {
  if (!binding.tabs.some((tab) => tab.id.startsWith('global-field:'))) return binding;
  const snapshot = readPendingStage3Review(token);
  if (!snapshot) return binding;
  const tabs = visibleTabs(snapshot);
  if (id && !tabs.some((tab) => tab.id === id && (tab.fieldIds || tab.addOnly))) return binding;
  return { ...binding, tabs, scopedTechnicalPlan: true };
}

/** 保存单一标签时在同一稿件下加锁，避免覆盖其他标签已经保存的操作。 */
export async function saveWorkshopReviewTab(args, signal) {
  if (!TOKEN.test(args.token ?? '')) throw new WorkflowError('审阅标签令牌无效');
  if (!TAB_OPERATIONS.includes(args.operation)
    || (args.description !== undefined && typeof args.description !== 'string')) {
    throw new WorkflowError('审阅标签操作无效');
  }
  const root = storageRoot();
  const bindingPath = `bindings/${args.token}.json`;
  const { scope } = reviewTabBinding(root, args.token);
  if (!SCOPE.test(scope)) throw new WorkflowError('当前审阅不包含该标签');
  return withWorkLock(root, `tabs-${scope}`, async () => {
    signal?.throwIfAborted();
    // 标签登记与草稿使用同一把锁，避免另一张卡按旧标签写回并丢掉新请求。
    let binding = stage4Binding(args.token, reviewTabBinding(root, args.token));
    if (binding.scope !== scope) throw new WorkflowError('审阅标签已更新，请重新打开卡片');
    const missingEntityTab = ['delete', 'add'].includes(args.operation) && args.id.startsWith('global-entity:')
      && !binding.tabs.some(({ id }) => id === args.id);
    if (missingEntityTab) {
      const recovered = recoverStage3EntityTabs(args.token, binding, args.id);
      if (recovered !== binding) {
        await atomicWriteJson(root, bindingPath, recovered);
        binding = recovered;
      }
    }
    const { path, edits, submitted } = readEdits(root, scope, binding);
    if (submitted) throw new WorkflowError('这轮审阅已经提交，请打开当前版本');
    if (binding.scopedTechnicalPlan && isTechnicalEntityDeletion({ id: args.id, operation: args.operation })
      && edits.some((edit) => edit.id === args.id && edit.operation === 'delete')) return { token: args.token, edits };
    const addition = args.operation === 'clear' ? edits.find(({ id, operation }) => id === args.id && operation === 'add') : undefined;
    const tab = binding.tabs.find(({ id }) => id === (addition?.targetId ?? args.id));
    if (!tab || (tab.addOnly && args.operation !== 'add' && !addition) || (!tab.addOnly && args.operation === 'add')) {
      throw new WorkflowError('当前审阅不包含该标签操作');
    }
    if (tab.noteOnly && args.operation === 'delete') throw new WorkflowError('方案章节只支持填写修改说明');
    if (tab.fieldIds && args.operation === 'edit') throw new WorkflowError('实体只支持删除或撤销');
    let next = edits.filter(({ id }) => id !== args.id);
    if (args.operation !== 'clear') {
      // 在草稿锁内复核父子请求，防止两张卡片同时提交互相冲突的操作。
      if (tab.fieldIds && edits.some(({ id, targetId }) => tab.fieldIds.includes(id) || targetId === `${tab.id}:add-field`)) {
        throw new WorkflowError('请先撤销该实体已保存的属性操作');
      }
      if (tab.entityId && edits.some(({ id, operation }) => id === tab.entityId && operation === 'delete')) {
        throw new WorkflowError('请先撤销该实体的删除操作');
      }
      const entry = savedEntry(args, tab);
      // 已保存的同一操作保留原排序，避免无实际变化时改写草稿。
      if (!tab.addOnly && isDeepStrictEqual(edits.find(({ id }) => id === args.id), entry)) return { token: args.token, edits };
      if (tab.addOnly) {
        if (edits.some(({ targetId, description }) => targetId === tab.id && description === entry.description)) {
          throw new WorkflowError('相同的新增属性请求正在处理');
        }
        next.push({ ...entry, id: `${tab.id}:${randomUUID()}`, targetId: tab.id });
      } else next.push(entry);
    }
    if (binding.scopedTechnicalPlan) next = orderedTechnicalEdits(binding.tabs, next);
    // 最终反馈仍走已有审阅工具的长度合同，保存时给出即时错误。
    if (next.filter(needsRework).map(formatWorkshopTabFeedback).join('\n').length > MAX_FEEDBACK) {
      throw new WorkflowError('待提交的标签操作合计超过 4000 字');
    }
    // 重复操作不覆盖草稿，既减少写入也保持其他卡片可观察的文件版本。
    if (isDeepStrictEqual(next, edits)) return { token: args.token, edits };
    if (next.length) await atomicWriteJson(root, path, { edits: next });
    else await rm(repoPath(root, path, '空审阅草稿').absolute, { force: true });
    return { token: args.token, edits: next };
  });
}

/** 全局实体删除使用独立确认，字段删除仍作为普通技术方案修改。 */
function isTechnicalEntityDeletion({ id, operation }) {
  return operation === 'delete' && id.startsWith('global-entity:');
}

/** 绑定原技术方案令牌及未提交草稿，在同一锁内读取、准备或确认删除影响。 */
export async function callStage3DeletionTool(name, args, signal) {
  const { token, id } = args;
  if (!TOKEN.test(token ?? '')) throw new WorkflowError('审阅标签令牌无效');
  const root = storageRoot({ create: false });
  const bindingPath = `bindings/${token}.json`;
  const { scope } = readWorkshopReviewToken(root, bindingPath, '审阅标签绑定');
  if (!SCOPE.test(scope)) throw new WorkflowError('审阅标签绑定无效');
  return withWorkLock(root, `tabs-${scope}`, async () => {
    signal?.throwIfAborted();
    const binding = readWorkshopReviewToken(root, bindingPath, '审阅标签绑定');
    const snapshot = binding.scope === scope && binding.scopedTechnicalPlan && readPendingStage3Review(token);
    if (!snapshot) throw new WorkflowError('当前令牌不是有效的阶段 3 技术方案审阅');
    const { path, edits, submitted } = readEdits(root, scope, binding);
    if (submitted) throw new WorkflowError('这轮审阅已经提交，请打开当前版本');
    if (name === 'read_stage3_entity_deletions') return { token, edits, projectPath: snapshot.projectPath,
      reviewRef: snapshot.reviewRef, globalDataDraftRef: snapshot.globalDataDraftRef };
    const edit = edits.find((entry) => entry.id === id && isTechnicalEntityDeletion(entry));
    if (!edit) throw new WorkflowError('请先在技术方案卡申请删除对应实体');
    const draft = snapshot.globalDataDraftRef;
    const bytes = readFileSync(repoPath(snapshot.projectPath, draft.path, '全局数据草案').absolute);
    if (createHash('sha256').update(bytes).digest('hex') !== draft.sha256) throw new WorkflowError('全局数据草案已变化');
    // 沿用技术方案打开时的 UTF-8 解码，支持带 BOM 的清单。
    const session = { planSha256: scope, plan: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
    if (name === 'prepare_stage3_entity_deletion') {
      if (edit.deletionPlan?.approval) throw new WorkflowError('已确认的影响计划须撤销删除请求后重开');
      const entityId = decodeURIComponent(id.slice('global-entity:'.length));
      edit.deletionPlan = createEntityDeletionPlan(session, { key: `record:${entityId}` }, args);
    } else approveEntityDeletionPlan(session, edit, args, `codex-panel:${randomUUID()}`);
    await atomicWriteJson(root, path, { edits });
    return { token, edits };
  });
}

/** 终审与单项保存共用稿件锁，防止另一张卡片的新意见被旧视图漏掉。 */
export async function withWorkshopTabSubmission(args, operation, { technicalPlan = false } = {}) {
  if (!TOKEN.test(args.token ?? '') || !['APPROVED', 'REJECTED'].includes(args.decision)) return operation();
  // 总览重开的卡片以进程内草稿直接提交，避免创建临时绑定文件。
  if (readMemoryReviewToken(args.token) && !memoryTabBindings.has(args.token)) return operation();
  const root = storageRoot({ create: false });
  const bindingPath = `bindings/${args.token}.json`;
  const claimedDeletions = technicalPlan ? [...(args.feedback?.matchAll(/删除「[^\n]*?」\[(global-entity:[^\]\n]+)\]/gu) ?? [])]
    .map((match) => match[1]) : [];
  if (!memoryTabBindings.has(args.token) && !existsSync(join(root, bindingPath))) {
    if (claimedDeletions.length) throw new WorkflowError('请先在实体卡确认删除影响和接手方案');
    return operation();
  }
  const { scope } = reviewTabBinding(root, args.token);
  if (!SCOPE.test(scope)) throw new WorkflowError('审阅标签绑定无效');
  return withWorkLock(root, `tabs-${scope}`, async () => {
    const binding = stage4Binding(args.token, reviewTabBinding(root, args.token));
    if (binding.scope !== scope) throw new WorkflowError('审阅标签已更新，请重新打开卡片');
    const { path, edits, submitted } = readEdits(root, scope, binding);
    // 整卡决定已经持久化时，原处理器负责幂等回读，不再重复保存反馈及删除影响。
    if (submitted) return operation();
    const deletionEdits = technicalPlan && binding.scopedTechnicalPlan ? edits.filter(isTechnicalEntityDeletion) : [];
    if (claimedDeletions.some((id) => !deletionEdits.some((edit) => edit.id === id))
      || deletionEdits.some(({ deletionPlan }) => !deletionPlan?.approval || deletionPlan.planSha256 !== scope)) {
      throw new WorkflowError('请先在实体卡确认删除影响和接手方案');
    }
    const deletionPlans = deletionEdits.map(({ id, label, deletionPlan }) => ({ id, label, ...deletionPlan }));
    if (binding.presetPolicy === 'stage4' && args.decision === 'REJECTED') {
      const allowed = new Set(binding.tabs.map(({ id }) => id));
      const requests = args.feedback?.matchAll(/(?:删除|修改)「[^\n]*?」\[((?:style|palette):[^\]\n]+)\]/g) ?? [];
      for (const request of requests) {
        if (!allowed.has(request[1])) throw new WorkflowError('内置预设不支持编辑或删除');
      }
    }
    const feedback = edits.filter(needsRework);
    // 等待聊天表单时，另一张卡可能已保存逐项修改。即便意见文字相同也不能代交其结构化操作。
    if (feedback.length && currentReviewDecisionSource() === 'chat') {
      throw new WorkflowError('原卡已有逐项修改，请返回卡片核对并统一提交', 'REVIEW_EDITING');
    }
    // 文字方案的修改说明可随整卡直接提交，已保存的逐项操作仍须完整包含。
    if (feedback.length && (args.decision === 'APPROVED' || feedback.some((edit) =>
      !args.feedback?.includes(formatWorkshopTabFeedback(edit))
      || (edit.change && !args.changes?.some((change) => isDeepStrictEqual(change, edit.change)))))) {
      throw new WorkflowError('当前稿件的已保存标签意见已更新，请重新打开审阅卡片后统一提交');
    }
    const result = await operation(deletionPlans);
    // 只转发文字的返修尚需宿主回执，发送失败时保留用户明确保存的草稿。
    if (!result?.isError && !result?.feedbackOnly && !result?.structuredContent?.feedbackOnly) {
      await atomicWriteJson(root, path, { submitted: true });
    }
    return result;
  });
}

/** 整卡提交只检查实际返工意见，旧稿件的逐项浏览决定不会阻断提交。 */
function needsRework(edit) {
  return ['edit', 'delete', 'add'].includes(edit.operation);
}

/** 反馈同时注明稳定标识和用户看到的标题，便于回写准确对象。 */
function formatWorkshopTabFeedback(edit) {
  const action = { edit: '修改', delete: '删除', add: '新增' }[edit.operation];
  return `${action}「${edit.label}」[${edit.id}]${edit.description ? `：${edit.description}` : ''}`;
}
