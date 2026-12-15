import { WorkflowError } from './io.mjs';

// 生产模式描述内容怎样装配。编辑工具只决定由什么创建这些内容，两者不能互相替代。
const modes = new Map([
  ['configured', '配置驱动'], ['generated', '程序生成'], ['bespoke', '独立场景'], ['mixed', '混合装配'],
]);
// 工坊仅展示可读名称，工具入口及理由保留在冻结范围内。
const editors = new Map([
  ['none', '直接编辑数据'], ['engine', '引擎编辑器'], ['existing', '现有制关工具'],
  ['extension', '扩展现有工具'], ['custom', '专用关卡编辑器'],
]);

/** 只有实际决定自建或扩展工具时才要求交付可运行的工程入口。 */
function needsEditorDelivery(editor) {
  return editor.kind === 'extension' || editor.kind === 'custom';
}

/** 配置和生成先用数据，空间摆放先用项目已有编辑能力。选型在建立制作能力时说明。 */
function resolveEditor(content, label) {
  const editor = content.editor;
  if (editor === undefined) {
    return ['configured', 'generated'].includes(content.mode)
      ? { kind: 'none', reason: '先用数据、校验和正式入口预览，不额外开发图形编辑器。' }
      : { kind: 'engine', reason: '复用引擎的摆放、碰撞与镜头编辑能力。' };
  }
  if (!editor || typeof editor !== 'object' || Array.isArray(editor) || !editors.has(editor.kind)
    || typeof editor.reason !== 'string' || !editor.reason.trim()
    || Object.keys(editor).some(key => !['kind', 'reason', 'entryPath'].includes(key))) {
    throw new WorkflowError(label + ' 的 editor 须提供有效选型及依据 reason');
  }
  if (needsEditorDelivery(editor)) {
    const path = editor.entryPath;
    if (typeof path !== 'string' || !path.trim() || /[\\:\0]/.test(path)
      || path.split('/').some(part => !part || part === '.' || part === '..')
      || /^(?:\.workflow-control|\.agents|\.git|evidence|output\/(?:intermediate|candidates))(?:\/|$)/i.test(path)) {
      throw new WorkflowError(label + ' 自研或扩展编辑工具须登记项目内正式入口 editor.entryPath');
    }
  } else if (editor.entryPath !== undefined) throw new WorkflowError(label + ' 仅自研或扩展编辑工具登记 entryPath');
  return editor;
}

/** 后续独立制作与数据扩关共用首关验收条件，非关卡模块继续沿用原有依赖。 */
export function followsFirstLevel(batch) {
  return ['scene', 'content'].includes(batch?.levelContent?.kind);
}

/** 同一关卡的场景必须有连接各宿主的行为，不用同名编号代替真实路线。 */
function assertConnected(sceneIds, routes, label) {
  const edges = new Map(sceneIds.map(id => [id, new Set()]));
  // 此处只核对覆盖的连通性。方向、回环和重试次数由实际转移与有序路径逐项验证。
  for (const ids of routes) {
    for (const id of ids.slice(1)) {
      edges.get(ids[0]).add(id);
      edges.get(id).add(ids[0]);
    }
  }
  const visited = new Set([sceneIds[0]]);
  for (const sceneId of visited) for (const next of edges.get(sceneId)) visited.add(next);
  if (visited.size !== sceneIds.length) throw new WorkflowError(label + ' 须覆盖跨场景衔接');
}

/** 仅使用首关实际到达的状态和步骤判断连通性，后续关卡的专属路径不能补齐首关。 */
export function assertFirstLevelPath({ steps, states, transitions, paths }, firstByScene) {
  if (firstByScene.size < 2) return;
  const reached = new Set();
  const visitedSteps = new Set();
  const cases = new Set();
  const routes = [];
  for (const batch of firstByScene.values()) {
    cases.add(batch.levelContent.caseId);
    for (const id of batch.stepIds) {
      visitedSteps.add(id);
      for (const state of steps.get(id).stateIds) reached.add(state);
    }
    for (const id of batch.transitionIds) {
      const transition = transitions.get(id);
      reached.add(transition.fromStateId);
      reached.add(transition.toStateId);
    }
  }
  for (const { caseId, fromStateId, toStateId } of transitions.values()) {
    if (cases.has(caseId) && reached.has(fromStateId) && reached.has(toStateId)) {
      routes.push([states.get(fromStateId).objectId, states.get(toStateId).objectId]);
    }
  }
  for (const { caseId, stepIds } of paths.values()) {
    if (cases.has(caseId) && stepIds.every(id => visitedSteps.has(id))) {
      routes.push(stepIds.flatMap(id => steps.get(id).stateIds.map(state => states.get(state).objectId)));
    }
  }
  assertConnected([...firstByScene.keys()], routes, '首关的多个关卡场景');
}

/** 多宿主纯数据扩关须由本批所选用例连接全部场景。 */
function assertScenePath({ steps, states, transitions, paths }, batch) {
  if (batch.objectIds.length < 2) return;
  const caseId = batch.levelContent.caseId;
  const routes = [];
  for (const id of batch.stepIds) {
    const step = steps.get(id);
    if (step.caseId === caseId) routes.push(step.stateIds.map(state => states.get(state).objectId));
  }
  for (const id of batch.transitionIds) {
    const transition = transitions.get(id);
    if (transition.caseId === caseId) routes.push([transition.fromStateId, transition.toStateId].map(state => states.get(state).objectId));
  }
  for (const id of batch.pathIds ?? []) {
    const path = paths.get(id);
    if (path.caseId === caseId) routes.push(path.stepIds.flatMap(step => steps.get(step).stateIds.map(state => states.get(state).objectId)));
  }
  assertConnected(batch.objectIds, routes, '多场景关卡批次 ' + batch.batchId + ' 的 caseId');
}

/** 每个宿主只选取直接依赖中已交付同种生产能力的正式来源，避免把新生成器当成普通数据。 */
function sceneSource(definition, batch, sceneId) {
  if (batch.levelContent.kind !== 'content') return batch;
  const sources = (batch.dependsOn ?? []).map(id => definition.batches.get(id)).filter(source =>
    ['first', 'scene'].includes(source.levelContent?.kind) && source.objectIds[0] === sceneId
    && source.levelContent.mode === batch.levelContent.mode);
  if (sources.length !== 1) throw new WorkflowError('关卡内容批次 ' + batch.batchId + ' 须直接依赖同一场景的正式制作批次，匹配唯一生产模式来源：' + sceneId);
  return sources[0];
}

/** 同一宿主继续制作时沿用已有工具。多条来源选型冲突，才要求在新场景批次声明实际选择。 */
function authoringTool(definition, source, sceneId) {
  const content = source.levelContent;
  const label = '关卡批次 ' + source.batchId;
  if (content.kind === 'scene' && content.editor === undefined) {
    const previous = new Map();
    const pending = new Set(source.dependsOn);
    for (const id of pending) {
      const parent = definition.batches.get(id);
      const earlier = parent.levelContent;
      // 每条路径遇到明确选型或首关即止，跨宿主的来源不能决定本场景的编辑器。
      if (earlier && parent.objectIds.includes(sceneId) && earlier.kind !== 'content') {
        if (earlier.mode !== content.mode) continue;
        if (earlier.editor !== undefined || earlier.kind === 'first') {
          const editor = resolveEditor(earlier, '关卡批次 ' + id);
          previous.set(JSON.stringify([editor.kind, editor.entryPath]), editor);
          continue;
        }
      }
      for (const dependency of parent.dependsOn ?? []) pending.add(dependency);
    }
    if (previous.size > 1) throw new WorkflowError(label + ' 的前置关卡编辑方式不同，须说明本批选型');
    if (previous.size) return { editor: previous.values().next().value, inherited: true };
  }
  return { editor: resolveEditor(content, label), inherited: false };
}

/** 工坊摘要仅显示短标识。正式绑定仍使用原值，长编号和路径不挤占批次说明。 */
function overviewId(value) {
  if (/[\\/\r\n]/.test(value)) return '已登记';
  const characters = Array.from(value);
  return characters.length > 19 ? characters.slice(0, 18).join('') + '…' : value;
}

/** 将当前批次转为工坊与控制器共用的场景清单。关卡编号留在生产总范围，不为每关复制计划。 */
export function describeLevelBatch(definition, batch, firstSceneCount, dependencies) {
  const { kind, mode, caseId, levelIds, editor } = batch.levelContent;
  if (kind === 'content' && editor !== undefined) throw new WorkflowError('纯关卡内容批次沿用已完成场景的编辑工具，不能另行选型');
  assertScenePath(definition, batch);
  const scenes = batch.objectIds.map(sceneId => {
    const source = sceneSource(definition, batch, sceneId);
    const { editor, inherited } = authoringTool(definition, source, sceneId);
    const deliverTool = kind !== 'content' && !inherited && needsEditorDelivery(editor);
    return { sceneId, sourceBatchId: source.batchId, editor, deliverTool };
  });
  const names = scenes.map(scene => overviewId(scene.sceneId) + '（' + editors.get(scene.editor.kind)
    + (kind === 'content' ? '，复用 ' + overviewId(scene.sourceBatchId) : '') + '）');
  const suffix = scenes.length > 3 ? ' 等 ' + scenes.length + ' 个场景' : '';
  // 新独立场景即使不再是全版首关，也必须制作自己的正式装配入口。
  const requiresAssembly = kind === 'first' || mode === 'bespoke' || (kind === 'scene' && ![...dependencies].some(id => {
    const prior = definition.batches.get(id);
    return ['first', 'scene'].includes(prior.levelContent?.kind) && prior.levelContent.mode === mode
      && prior.objectIds[0] === batch.objectIds[0];
  }));
  const total = levelIds.length + (mode === 'generated' && kind !== 'first' ? ' 个生成规则组' : ' 个关卡');
  const gate = firstSceneCount > 1 ? '首关共 ' + firstSceneCount + ' 个场景，全部完成 V4 人工验收后才可扩关'
    : '首关完成 V4 人工验收后才可扩关';
  const summary = '批次 ' + overviewId(batch.batchId) + ' · ' + modes.get(mode) + ' · ' + total
    + (kind === 'content' ? ' · 仅扩充数据，无需重做场景' : '') + ' · ' + gate
    + ' · ' + names.slice(0, 3).join('、') + suffix;
  return { batchId: batch.batchId, kind, mode, caseId, levelCount: levelIds.length, firstSceneCount, requiresAssembly, scenes, summary };
}
