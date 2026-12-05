import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const SCOPE = /^[a-f0-9]{64}$/;
const MAX_FEEDBACK = 4000;
const SAVE_TAB = 'save_workshop_review_tab';
const TAB_OPERATIONS = ['edit', 'delete', 'clear'];

/** 仅审阅视图能保存当前稿件的标签操作。 */
export const workshopReviewTabTools = [{
  name: SAVE_TAB,
  title: '保存当前审阅标签的操作',
  description: '逐项保存修改、删除或撤销，整卡审阅由用户统一提交。',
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
    { id: `${prefix}${row.id}`, label: row[label] }, ...peers(row.children, 'title', prefix),
  ]);
  if (value.v3) return [...peers(value.v3.elements, 'title'), ...peers(value.v3.nodes, 'title', 'layout:'),
    ...peers(value.v3.nodes, 'title', 'layout-note:'),
    ...peers(value.items, 'title', 'material:')];
  if (value.sketches) {
    const states = new Map();
    for (const sketch of value.sketches) {
      const state = sketch.state.trim();
      if (!states.has(state)) states.set(state, { id: sketch.id, label: state });
    }
    return [...peers([...states.values()], 'label'), ...peers(
      value.sketches.map((sketch) => ({ ...sketch, title: sketch.title || sketch.state })), 'title', 'sketch:',
    )];
  }
  if (value.reviewKind === 'global-style') {
    // 内置预设仅供选择，允许记录与实际风格绑定的 AI 配色候选意见。
    return peers((value.palettes || []).filter(({ id, styleId }) =>
      typeof id === 'string' && id.startsWith('ai-') && typeof styleId === 'string' && styleId), 'label', 'palette:');
  }
  if (value.presets || value.palettes) return [...peers(value.presets, 'label', 'style:'), ...peers(value.palettes, 'label', 'palette:')];
  return peers(value.options, 'label').concat(peers(value.items, 'title'));
}

/** 令牌定位当前审阅，稿件指纹让重新打开同一版时仍可读到已保存操作。 */
export async function attachWorkshopReviewTabs(value, context) {
  if (value?.decision !== 'PENDING' || !TOKEN.test(value.token ?? '')) return value;
  const tabs = visibleTabs(value);
  if (!tabs.length && value.reviewKind !== 'global-style') return value;
  const { token, ...snapshot } = value;
  const scope = createHash('sha256').update(JSON.stringify([context, snapshot])).digest('hex');
  const root = storageRoot();
  const path = `bindings/${token}.json`;
  const exists = existsSync(join(root, path));
  if (exists) {
    if (readJson(root, path, '审阅标签绑定').scope !== scope) throw new WorkflowError('审阅标签令牌已绑定另一版本');
  }
  const binding = { scope, tabs, ...(value.reviewKind === 'global-style' && { presetPolicy: 'stage4' }) };
  if (!exists || binding.presetPolicy === 'stage4') await atomicWriteJson(root, path, binding);
  return { ...value, tabReview: { token, edits: readEdits(root, scope, binding).edits } };
}

/** 无草稿时保留空列表；已保存记录始终按稿件指纹读取。 */
function readEdits(root, scope, binding) {
  const path = `drafts/${scope}.json`;
  const content = existsSync(join(root, path)) ? readJson(root, path, '审阅标签草稿') : { edits: [] };
  const allowed = binding?.presetPolicy === 'stage4' ? new Set(binding.tabs.map(({ id }) => id)) : null;
  return { path, ...content, edits: allowed ? content.edits.filter(({ id }) => allowed.has(id)) : content.edits };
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
    const stage = readJson(root, tokenPath.relative, '阶段 4 审阅令牌');
    const proposal = readJson(stage.root, stage.proposalPath, '阶段 4 风格方案');
    const generated = new Set((proposal.generatedPalettes || [])
      .filter(({ id, styleId }) => typeof id === 'string' && id.startsWith('ai-') && typeof styleId === 'string' && styleId)
      .map(({ id }) => `palette:${id}`));
    return { ...binding, tabs: binding.tabs.filter(({ id }) => generated.has(id)), presetPolicy: 'stage4' };
  }
  return binding;
}

/** 结构化拆解编辑仍由 V3 合同终审，本工具仅约束草稿的标签和长度。 */
function savedEntry(args, tab) {
  const { id, operation, change } = args;
  const description = args.description?.trim();
  if (operation === 'edit' && !description) throw new WorkflowError('请填写标签修改说明');
  if (description?.length > MAX_FEEDBACK) throw new WorkflowError('标签修改说明超过 4000 字');
  const layoutChange = change?.action === 'layout' && operation === 'edit' && id === `layout:${change.id}`;
  if (change !== undefined && (typeof change !== 'object' || change === null || Array.isArray(change)
    || (!layoutChange && (change.id !== id || change.action !== operation)) || JSON.stringify(change).length > MAX_FEEDBACK)) {
    throw new WorkflowError('结构化修改与当前标签不匹配');
  }
  return { id, label: tab.label || id, operation, ...(description && { description }), ...(change && { change }) };
}

/** 保存单一标签时在同一稿件下加锁，避免覆盖其他标签已经保存的操作。 */
export async function saveWorkshopReviewTab(args, signal) {
  if (!TOKEN.test(args.token ?? '')) throw new WorkflowError('审阅标签令牌无效');
  if (!TAB_OPERATIONS.includes(args.operation)
    || (args.description !== undefined && typeof args.description !== 'string')) {
    throw new WorkflowError('审阅标签操作无效');
  }
  const root = storageRoot();
  const binding = stage4Binding(args.token, readJson(root, `bindings/${args.token}.json`, '审阅标签绑定'));
  const { scope, tabs } = binding;
  const tab = tabs.find(({ id }) => id === args.id);
  if (!tab || !SCOPE.test(scope)) throw new WorkflowError('当前审阅不包含该标签');
  return withWorkLock(root, `tabs-${scope}`, async () => {
    signal?.throwIfAborted();
    const { path, edits, submitted } = readEdits(root, scope, binding);
    if (submitted) throw new WorkflowError('这轮审阅已经提交，请打开当前版本');
    const next = edits.filter(({ id }) => id !== args.id);
    if (args.operation !== 'clear') next.push(savedEntry(args, tab));
    // 最终反馈仍走已有审阅工具的长度合同，保存时给出即时错误。
    if (next.filter(needsRework).map(formatWorkshopTabFeedback).join('\n').length > MAX_FEEDBACK) {
      throw new WorkflowError('待提交的标签操作合计超过 4000 字');
    }
    await atomicWriteJson(root, path, { edits: next });
    return { token: args.token, edits: next };
  });
}

/** 终审与单项保存共用稿件锁，防止另一张卡片的新意见被旧视图漏掉。 */
export async function withWorkshopTabSubmission(args, operation) {
  if (!TOKEN.test(args.token ?? '') || !['APPROVED', 'REJECTED'].includes(args.decision)) return operation();
  const root = storageRoot({ create: false });
  const bindingPath = `bindings/${args.token}.json`;
  if (!existsSync(join(root, bindingPath))) return operation();
  const binding = stage4Binding(args.token, readJson(root, bindingPath, '审阅标签绑定'));
  const { scope } = binding;
  if (!SCOPE.test(scope)) throw new WorkflowError('审阅标签绑定无效');
  return withWorkLock(root, `tabs-${scope}`, async () => {
    const { path, edits, submitted } = readEdits(root, scope, binding);
    if (submitted) return operation();
    if (binding.presetPolicy === 'stage4' && args.decision === 'REJECTED') {
      const allowed = new Set(binding.tabs.map(({ id }) => id));
      const requests = args.feedback?.matchAll(/(?:删除|修改)「[^\n]*?」\[((?:style|palette):[^\]\n]+)\]/g) ?? [];
      for (const request of requests) {
        if (!allowed.has(request[1])) throw new WorkflowError('内置预设不支持编辑或删除');
      }
    }
    const feedback = edits.filter(needsRework);
    if (feedback.length && (args.decision === 'APPROVED' || feedback.some((edit) =>
      !args.feedback?.includes(formatWorkshopTabFeedback(edit))
      || (edit.change && !args.changes?.some((change) => isDeepStrictEqual(change, edit.change)))))) {
      throw new WorkflowError('当前稿件的已保存标签意见已更新，请重新打开审阅卡片后统一提交');
    }
    const result = await operation();
    await atomicWriteJson(root, path, { edits, submitted: true });
    return result;
  });
}

/** 整卡提交只检查实际返工意见，旧稿件的逐项浏览决定不会阻断提交。 */
function needsRework(edit) {
  return edit.operation === 'edit' || edit.operation === 'delete';
}

/** 反馈同时注明稳定标识和用户看到的标题，便于回写准确对象。 */
function formatWorkshopTabFeedback(edit) {
  return `${edit.operation === 'delete' ? '删除' : '修改'}「${edit.label}」[${edit.id}]${edit.description ? `：${edit.description}` : ''}`;
}
