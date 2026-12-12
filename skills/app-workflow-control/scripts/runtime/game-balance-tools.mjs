import { workshopResourceUri } from './workshop-ui.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { evaluateBalance } from '../../../app-game-balance/scripts/balance-model.mjs';
import { inferNaturalBalance } from '../../../app-game-balance/scripts/balance-natural-authoring.mjs';
import { atomicWriteJson, fileIdentityKey, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';

/** 卡片资源及仅由持有本卡凭据的界面发起的操作。 */
export const GAME_BALANCE_UI = { resourceUri: workshopResourceUri('game-balance.html') };
export const OPEN_GAME_BALANCE = 'show_game_balance';
export const PREVIEW_GAME_BALANCE = 'preview_game_balance';
export const EXPORT_GAME_BALANCE = 'export_game_balance';
export const SAVE_GAME_BALANCE_MODEL = 'save_game_balance_model';
export const SUGGEST_GAME_BALANCE_MODEL = 'suggest_game_balance_model';
const TITLE = '游戏数值工作台';
const KIND = 'game-balance-candidate';
const FORMAT_VERSION = 2;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_DESCRIPTION_LENGTH = 8000;
const SESSION_TTL = 8 * 60 * 60 * 1000;
const SESSION_LIMIT = 64;
const sessions = new Map();
const editInputs = { token: { type: 'string', pattern: '^[a-f0-9]{48}$' }, model: { type: 'object' } };
const revisionInput = { type: 'string', pattern: '^(missing|[a-f0-9]{64})$' };

/** 工作台以项目模型开卡，预览和导出只能使用开卡发放的凭据。 */
export const gameBalanceTools = [
  {
    name: OPEN_GAME_BALANCE, title: TITLE,
    description: '打开项目数值模型，或指定 GDD 和新模型路径后在卡片中选章节、配置模型并预览。',
    inputSchema: { type: 'object', required: ['projectPath', 'modelPath'], additionalProperties: false,
      properties: { projectPath: { type: 'string', description: '当前项目绝对目录。' },
        modelPath: { type: 'string', description: '项目内的数值制作源 JSON 相对路径。' },
        gddPath: { type: 'string', description: '创建模型时提供的 GDD Markdown 项目相对路径。' } } },
    annotations: { readOnlyHint: true },
    _meta: { ui: GAME_BALANCE_UI },
  },
  {
    name: PREVIEW_GAME_BALANCE, title: '预览数值候选',
    description: '重算数值草稿和项目配置中的玩家情景。',
    inputSchema: { type: 'object', required: Object.keys(editInputs), additionalProperties: false,
      properties: { ...editInputs, includeBaseline: { type: 'boolean' } } },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: EXPORT_GAME_BALANCE, title: '导出数值候选',
    description: '将当前草稿与复算结果原子写入此卡片绑定的候选文件。',
    inputSchema: { type: 'object', required: [...Object.keys(editInputs), 'exportRevision'], additionalProperties: false,
      properties: { ...editInputs, exportRevision: revisionInput } },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: SAVE_GAME_BALANCE_MODEL, title: '保存数值模型',
    description: '校验并保存当前卡片的项目数值制作源。',
    inputSchema: { type: 'object', required: [...Object.keys(editInputs), 'modelRevision'], additionalProperties: false,
      properties: { ...editInputs, modelRevision: revisionInput } },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: SUGGEST_GAME_BALANCE_MODEL, title: '推断数值字段和曲线',
    description: '从绑定的 GDD 章节和自然语言描述生成独立的数值模型草稿。',
    inputSchema: { type: 'object', required: ['token', 'section'], additionalProperties: false,
      properties: { token: editInputs.token, section: { type: 'string' },
        description: { type: 'string', maxLength: MAX_DESCRIPTION_LENGTH }, model: { type: 'object' } } },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
];

/** 读取有界的项目普通文件，缺失候选是正常状态。 */
function readBalanceBytes(root, path, optional = false) {
  const { absolute } = repoPath(root, path, '数值工作台文件路径');
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat && optional) return null;
  if (!stat?.isFile() || stat.size > MAX_FILE_BYTES) throw new WorkflowError(`无法读取数值工作台文件：${path}`);
  const bytes = readFileSync(absolute);
  if (bytes.length > MAX_FILE_BYTES) throw new WorkflowError(`数值工作台文件过大：${path}`);
  return bytes;
}

/** 制作源和候选内容的修订以实际文件字节为准。 */
function readBalanceFile(root, path, { optional = false } = {}) {
  const bytes = readBalanceBytes(root, path, optional);
  if (!bytes) return { revision: 'missing' };
  try {
    return { revision: createHash('sha256').update(bytes).digest('hex'), value: JSON.parse(bytes.toString('utf8')) };
  } catch {
    throw new WorkflowError(`数值文件不是有效 JSON：${path}`);
  }
}

/** 列出可绑定的唯一章节，保留原文供模型编辑器安全显示。 */
function readGddCatalog(root, path) {
  const text = readBalanceBytes(root, path).toString('utf8').replace(/^\uFEFF/u, '');
  const headings = workshopMarkdownHeadingRanges(text);
  const lines = text.split(/\r?\n/u);
  const counts = new Map();
  headings.forEach(({ title }) => counts.set(title, (counts.get(title) ?? 0) + 1));
  const nextTopLevel = [];
  let topLevelStart = lines.length;
  for (let index = headings.length - 1; index >= 0; index--) {
    nextTopLevel[index] = topLevelStart;
    if (headings[index].tag === 'h1') topLevelStart = headings[index].start;
  }
  const catalog = new Map();
  for (let index = 0; index < headings.length; index++) {
    const { title: section, start, end, tag } = headings[index];
    if (counts.get(section) !== 1 || !section || section.length > 240) continue;
    const limit = tag === 'h2' ? headings[index + 1]?.start ?? lines.length : nextTopLevel[index];
    if (!lines.slice(end, limit).join('\n').trim()) continue;
    const content = lines.slice(start, limit).join('\n').trimEnd();
    const sha256 = createHash('sha256').update(content).digest('hex');
    catalog.set(section, { basis: { path, section, sha256 }, tag, content,
      text: content.length > 4000 ? `${content.slice(0, 4000)}\n…` : content });
  }
  return catalog;
}

/** 设计文档路径相对于制作源，可以引用项目内其他目录。 */
function resolveGddPath(root, modelPath, path) {
  if (typeof path !== 'string' || !/\.md$/iu.test(path) || /^(?:\/|[a-z]:)|[\\\u0000-\u001f]/iu.test(path)) {
    throw new WorkflowError('请提供项目内的 GDD Markdown 相对路径');
  }
  return repoPath(root, posix.join(posix.dirname(modelPath), path), 'GDD 路径').relative;
}

/** 卡片只能从打开时绑定的 GDD 文档中选取有效章节。 */
function draftGdd(session, model) {
  const path = resolveGddPath(session.root, session.modelPath, model?.gdd?.path);
  if (fileIdentityKey(session.root, path) !== fileIdentityKey(session.root, session.gddPath)) {
    throw new WorkflowError('编辑范围限于本卡片绑定的 GDD 文档');
  }
  const entry = session.catalog.get(model?.gdd?.section);
  if (!entry) throw new WorkflowError(`GDD 须包含唯一且有正文的一级或二级标题「${model?.gdd?.section ?? ''}」`);
  return entry.basis;
}

/** 找到草稿与已保存制作源可直接对齐的结构。 */
function modelStructure(model) {
  const { parameters, metrics, authoring, ...structure } = model;
  const definitions = metrics.map((metric) => {
    if (!metric.strategy) return metric;
    const { overrides, ...strategy } = metric.strategy;
    return { ...metric, strategy };
  });
  return { ...structure, parameters: Object.keys(parameters).sort(), metrics: definitions };
}

/** 结构改变时采用新结构的无覆盖曲线，保证同坐标、同指标和同情景可以对比。 */
function comparison(session, model, candidate) {
  if (session.savedBaseline && isDeepStrictEqual(modelStructure(model), session.structure)) {
    return { baseline: session.savedBaseline, baselineMode: 'saved' };
  }
  const reference = structuredClone(model);
  let hasOverride = false;
  for (const metric of reference.metrics) {
    if (metric.strategy?.overrides) {
      delete metric.strategy.overrides;
      hasOverride = true;
    }
  }
  try {
    return { baseline: hasOverride ? evaluateBalance(reference) : candidate, baselineMode: 'structure' };
  } catch {
    // 某些合法候选依靠覆盖满足约束，此时参考只能使用已经校验的候选。
    return { baseline: candidate, baselineMode: 'candidate' };
  }
}

/** 固定目标路径仅允许覆盖由同一制作源生成的候选。 */
function readCandidate(session) {
  const { root, modelPath, exportPath } = session;
  const file = readBalanceFile(root, exportPath, { optional: true });
  if (file.revision === 'missing') return file;
  const { value } = file;
  if (value?.kind !== KIND || value.version !== FORMAT_VERSION
    || fileIdentityKey(root, value.source?.path) !== fileIdentityKey(root, modelPath)) {
    throw new WorkflowError(`候选路径已有其他文件：${exportPath}`);
  }
  return file;
}

/** 保存会话前回收过期令牌，使卡片凭据及对应模型不在进程内无限增长。 */
function trackSession(session) {
  const now = Date.now();
  for (const [token, previous] of sessions) {
    if (previous.expiresAt <= now) sessions.delete(token);
  }
  if (sessions.size >= SESSION_LIMIT) sessions.delete(sessions.keys().next().value);
  const token = randomBytes(24).toString('hex');
  sessions.set(token, { ...session, expiresAt: now + SESSION_TTL });
  return token;
}

/** 依据绑定的 GDD、当前模型和自然语言生成独立草稿。 */
function suggestModel(modelPath, catalog, section, { description = '', model } = {}) {
  const entry = catalog.get(section);
  if (!entry) throw new WorkflowError('请选择当前卡片中有正文的 GDD 章节');
  const path = posix.relative(posix.dirname(modelPath), entry.basis.path);
  return { ...inferNaturalBalance({ path, section, text: entry.content, description, model }), gdd: entry.basis };
}

/** 打开实际制作源，或在指定 GDD 上准备首次保存前的独立草稿。 */
export function openGameBalance(root, { modelPath, gddPath }) {
  modelPath = repoPath(root, modelPath, '制作源路径').relative;
  if (!/\.json$/iu.test(modelPath) || /\.candidate\.game\.json$/iu.test(modelPath)) {
    throw new WorkflowError('请选择制作源 JSON，候选导出不能用作制作源');
  }
  const source = readBalanceFile(root, modelPath, { optional: Boolean(gddPath) });
  const isNew = source.revision === 'missing';
  const requestedGdd = gddPath && resolveGddPath(root, 'model.json', gddPath);
  const openedGddPath = isNew ? requestedGdd : resolveGddPath(root, modelPath, source.value?.gdd?.path);
  if (requestedGdd && fileIdentityKey(root, requestedGdd) !== fileIdentityKey(root, openedGddPath)) {
    throw new WorkflowError('该制作源已绑定其他 GDD 文档，请打开已有模型');
  }
  const catalog = readGddCatalog(root, openedGddPath);
  if (!catalog.size) throw new WorkflowError('GDD 须包含唯一且有正文的一级或二级标题');
  const gddOptions = [...catalog.values()].map(({ basis: { path, section }, text }) => ({ path, section, text }));
  const firstSection = [...catalog.values()].find(({ tag }) => tag === 'h2')?.basis.section ?? gddOptions[0].section;
  const suggested = isNew ? suggestModel(modelPath, catalog, firstSection) : null;
  const initial = suggested?.model ?? source.value;
  const initialResult = evaluateBalance(initial);
  const exportPath = modelPath.replace(/\.json$/iu, '.candidate.game.json');
  const session = { root, modelPath, exportPath, gddPath: openedGddPath, catalog, sourceRevision: source.revision,
    structure: modelStructure(initial), savedBaseline: isNew ? null : initialResult };
  session.sourceGdd = draftGdd(session, initial);
  const saved = readCandidate(session);
  const exportedGdd = saved.value?.source.modelGdd ?? saved.value?.source.gdd;
  const savedFromCurrentSource = saved.value?.source.sha256 === source.revision
    && isDeepStrictEqual(saved.value.source.gdd, session.sourceGdd)
    && isDeepStrictEqual(exportedGdd, catalog.get(exportedGdd?.section)?.basis);
  const model = savedFromCurrentSource ? saved.value.model : initial;
  const candidate = savedFromCurrentSource ? evaluateBalance(model) : initialResult;
  const gdd = draftGdd(session, model);
  if (savedFromCurrentSource && (!isDeepStrictEqual(saved.value.config, candidate.config)
    || !isDeepStrictEqual(exportedGdd, gdd))) {
    throw new WorkflowError(`候选配置与记录的数值模型不一致：${exportPath}`);
  }
  return { title: TITLE, sourceLabel: modelPath, gdd, gddOptions, token: trackSession(session),
    model, modelRevision: source.revision, inferredDefaults: suggested?.defaults ?? [],
    ...comparison(session, model, candidate),
    candidate, exportPath, exportRevision: saved.revision,
    staleExport: Boolean(saved.value && !savedFromCurrentSource) };
}

/** 源文件、原 GDD 章节和草稿选择的章节均须仍对应开卡时的版本。 */
function assertUnchangedSource(session, gdd) {
  const { root, modelPath, sourceRevision, sourceGdd, gddPath } = session;
  if (readBalanceFile(root, modelPath, { optional: true }).revision !== sourceRevision) {
    throw new WorkflowError('制作源已修改，请重新打开卡片');
  }
  const current = readGddCatalog(root, gddPath);
  const outdated = [sourceGdd, gdd].some((basis) => !isDeepStrictEqual(current.get(basis.section)?.basis, basis));
  if (outdated) throw new WorkflowError('关联的 GDD 章节已修改，请重新打开卡片');
}

/** 控制文件大小，确保写入的制作源和候选都能被工作台重新读取。 */
function assertWritableSize(value, label) {
  if (Buffer.byteLength(JSON.stringify(value, null, 2)) + 1 > MAX_FILE_BYTES) {
    throw new WorkflowError(`${label}超过工作台大小限制`);
  }
}

/** 保存数值制作源与导出游戏候选使用同一把项目文件锁。 */
export async function callGameBalanceEdit(name, { token, model, exportRevision, modelRevision, includeBaseline, section, description }, signal) {
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(token);
    throw new WorkflowError('工作台会话已结束，请重新打开卡片');
  }
  signal?.throwIfAborted();
  if (name === SUGGEST_GAME_BALANCE_MODEL) {
    if (description !== undefined && (typeof description !== 'string'
      || description.length > MAX_DESCRIPTION_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(description))) {
      throw new WorkflowError('请输入不超过 8000 字的数值描述');
    }
    if (model !== undefined) {
      if (draftGdd(session, model).section !== section) throw new WorkflowError('草稿与所选 GDD 章节不一致');
      evaluateBalance(model);
    }
    const suggestion = suggestModel(session.modelPath, session.catalog, section, { description, model });
    evaluateBalance(suggestion.model);
    return suggestion;
  }
  const gdd = draftGdd(session, model);
  if (name === PREVIEW_GAME_BALANCE) {
    const candidate = evaluateBalance(model);
    return { candidate, ...(includeBaseline === true && { ...comparison(session, model, candidate), gdd }) };
  }
  const { root, modelPath, exportPath } = session;
  if (name === SAVE_GAME_BALANCE_MODEL) return withWorkLock(root, modelPath, async () => {
    if (session.sourceRevision !== modelRevision) {
      throw new WorkflowError('制作源已修改，请重新打开卡片');
    }
    assertUnchangedSource(session, gdd);
    const candidate = evaluateBalance(model);
    const previousExport = readCandidate(session);
    assertWritableSize(model, '制作源文件');
    signal?.throwIfAborted();
    await atomicWriteJson(root, modelPath, model);
    session.sourceRevision = readBalanceFile(root, modelPath).revision;
    session.sourceGdd = gdd;
    session.structure = modelStructure(model);
    session.savedBaseline = candidate;
    return { modelRevision: session.sourceRevision, baseline: candidate, candidate, gdd, baselineMode: 'saved',
      exportRevision: previousExport.revision, staleExport: Boolean(previousExport.value
        && (previousExport.value.source.sha256 !== session.sourceRevision
          || !isDeepStrictEqual(previousExport.value.source.gdd, gdd))) };
  });
  if (name !== EXPORT_GAME_BALANCE) throw new WorkflowError('未知的数值编辑操作');
  return withWorkLock(root, modelPath, async () => {
    if (session.sourceRevision === 'missing') throw new WorkflowError('请先保存制作源，再导出游戏候选');
    assertUnchangedSource(session, gdd);
    if (readCandidate(session).revision !== exportRevision) {
      throw new WorkflowError('候选文件已修改，请重新打开卡片');
    }
    const candidate = evaluateBalance(model);
    const artifact = { kind: KIND, version: FORMAT_VERSION, source: { path: modelPath, sha256: session.sourceRevision,
      gdd: session.sourceGdd, modelGdd: gdd },
      model, config: candidate.config };
    assertWritableSize(artifact, '候选文件');
    const baseline = comparison(session, model, candidate);
    signal?.throwIfAborted();
    await atomicWriteJson(root, exportPath, artifact);
    return { candidate, ...baseline, gdd, exportPath, exportRevision: readCandidate(session).revision };
  });
}
