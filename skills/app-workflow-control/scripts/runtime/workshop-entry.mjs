import { createHash } from 'node:crypto';
import { listWorkshopReviewResults } from './workshop-review-results.mjs';
import { readJson } from './io.mjs';
import { STAGES } from './constants.mjs';

const SHOW = 'show_app_workshop';

/** 工程副本可能沿用相同的审阅代次，入口还须绑定原始项目目录和工作项。 */
export function projectRoundId(project, workItemPath, generation) {
  return 'round:' + createHash('sha256').update(JSON.stringify([project, workItemPath, generation])).digest('hex');
}

/** 对外仅发布一个入口。选定用途后仍按该用途的完整原始模式校验，避免参数跨阶段混用。 */
export function workshopCatalog(tools) {
  const routes = tools.filter(({ name }) => name.startsWith('show_') && name !== SHOW);
  const main = tools.find(({ name }) => name === SHOW);
  const properties = Object.assign({}, ...routes.map((tool) => tool.inputSchema.properties), main.inputSchema.properties);
  for (const key of Object.keys(properties)) {
    const choices = routes.map((tool) => tool.inputSchema.properties[key]).filter(Boolean);
    if (choices.some((item) => item.enum)) {
      properties[key] = choices.every((item) => item.enum)
        ? { type: 'string', enum: [...new Set(choices.flatMap((item) => item.enum))] } : { type: 'string' };
    }
  }
  properties.review = { type: 'string', enum: routes.map(({ name }) => name.slice(5)),
    description: '省略时查看总览。送审时选择用途，并在同一层填写对应材料。' };
  const description = routes.map(({ name, inputSchema }) =>
    name.slice(5) + '（' + (inputSchema.required || []).filter((key) => key !== 'orcaSessionId').join('、') + '）').join('，');
  // 刷新工具不绑定 UI 资源，避免宿主仅凭工具声明再挂载一个空工坊。
  const refresh = { name: 'refresh_app_workshop', title: '刷新原工坊',
    description: '已有工坊时，审阅改稿或下一节点准备好后主动调用一次，带 review 和最新材料刷新原卡并送审。参数同 show_app_workshop，不接受 reopen，不打开新卡。',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties,
      required: properties.orcaSessionId ? ['orcaSessionId'] : [] } };
  const entry = { ...main, title: '应用创作工坊', annotations: { readOnlyHint: false, destructiveHint: false },
    description: '每轮只开一次，后续用 refresh_app_workshop。查看总览请传 projectPath。送审选择 review，参数按用途独立校验。' + description
      + '。v1_entity 传 planPath 和 reviewPath 或单独传 linkToken。' + (properties.orcaSessionId?.description ?? ''),
    inputSchema: { ...refresh.inputSchema, properties: { ...properties,
      reopen: { type: 'boolean', description: '仅当用户明确要求再次打开时传 true。' } } } };
  return [refresh, ...tools.filter((tool) => !routes.includes(tool)).map((tool) => tool === main ? entry : tool)];
}

/** 只保存当前连接内的子会话引用，禁止在项目快照中泄露材料、令牌或其他项目路径。 */
export function createReviewIndex() {
  const rows = new Map();
  /** 从原审阅身份推导阶段，禁止使用浏览器传入的阶段改绑。 */
  function register(name, args, session, dashboard) {
    const value = session.snapshot;
    const stage = Number(name.match(/^show_stage([1-5])/)?.[1] || (name === 'show_art_review' ? 4
      : name === 'show_workflow_evidence_review' ? value.stage : name === 'show_game_balance' ? 2 : 5));
    const workItemPath = value.workItemPath || args.workItemPath || '@project';
    const kind = value.styleSourceChoice ? 'style-source' : value.kind || value.reviewKind || args.kind || ({
      show_stage1_concept_review: 'concept', show_stage4_global_entities: 'foundation-data', show_v1_entity: 'entity-review',
      show_v2_sketch_review: 'display-plan' })[name] || name.slice(5);
    const visualStage = value.stage?.toString().match(/^V[1-5]$/)?.[0] || name.match(/^show_(v[1-5])/)?.[1].toUpperCase();
    const project = dashboard.project.path;
    const owner = dashboard.workItems.find((row) => row.path === workItemPath);
    const projectId = owner?.projectId ?? dashboard.current?.projectId;
    const key = JSON.stringify([project, projectId, workItemPath, value.styleSourceChoice ? 'global-style' : kind, value.reviewId ?? args.manifestPath, args.key, args.modelPath]);
    for (const [id, item] of rows) if (item.key === key) rows.delete(id);
    // 项目和模块都使用可从本地记录重新计算的入口。数值模型没有工作项，随卡保留相对路径。
    const balance = name === 'show_game_balance' ? { modelPath: value.sourceLabel, gddPath: value.gdd?.path } : undefined;
    const id = projectRoundId(project, workItemPath, balance ?? reviewLocation(kind, value.reviewVersion, owner));
    rows.set(id, { key, project, projectId, session, entry: { id, stageId: STAGES[stage - 1], workItemPath, reviewRound: owner?.reviewRound,
      batchId: value.reviewId, title: value.reviewLabel || value.title || value.scopeName || '数据实体', kind, visualStage,
      ...(balance && { balanceSource: balance }) } });
    return id;
  }
  /** 仅展示当前项目最近送审的版本，决定状态随卡内提交更新。 */
  function decorate(dashboard, focusReviewId) {
    const reviewEntries = [];
    const warnings = [...dashboard.warnings];
    for (const { project, projectId, entry, session } of rows.values()) {
      if (project !== dashboard.project.path || projectId !== dashboard.current?.projectId) continue;
      const item = dashboard.workItems.find((row) => row.path === entry.workItemPath);
      // 同阶段重置后，旧连接仍持有子卡快照；导航和打开操作必须同时排除该轮入口。
      if (entry.workItemPath !== '@project' && (!item || item.reviewRound !== entry.reviewRound)) continue;
      if (item && (item.projectId !== projectId || item.stageId !== entry.stageId
        || (entry.visualStage && item.visualStage && entry.visualStage !== item.visualStage))) continue;
      if (item?.state === 'COMPLETE') continue;
      const value = session.snapshot;
      // 单状态草图无需签署确认，但仍需打开参考选择器，保留原始快照的免审状态。
      const chooseReference = value.decision === 'NOT_REQUIRED' && Array.isArray(value.sketches);
      const decision = value.finalizedAt ? 'APPROVED' : chooseReference ? 'PENDING' : value.decision || 'PENDING';
      reviewEntries.push({ ...entry, decision, ...(value.historyId && { historyId: value.historyId }), ...(chooseReference && { kind: 'local-reference' }), openable: decision === 'PENDING' && Boolean(session.scope.token) });
    }
    // 断线重连后，从活动工作项的决定槽恢复入口。模块的图像和模型仍由模块概览按需核验。
    for (const item of dashboard.workItems) {
      if (item.projectId !== dashboard.current?.projectId || item.stageId === 'scene-production'
        || ['COMPLETE', 'PASSED'].includes(item.state)) continue;
      try {
        const work = readJson(dashboard.project.path, item.path, '工作项');
        const records = listWorkshopReviewResults(dashboard.project.path, item.path, work, item.stageId, undefined, item.staleStageIds);
        for (const record of records) {
          if (record.decision === 'NOT_REQUIRED') continue;
          const index = reviewEntries.findIndex((entry) => entry.workItemPath === item.path && entry.kind === record.kind
            && (!record.batchId || entry.batchId === record.batchId));
          if (index !== -1) {
            const local = reviewEntries[index];
            const current = rows.get(local.id)?.session.snapshot;
            if (record.sourceChanged) local.sourceChanged = true;
            if (local.decision === record.decision && record.openable !== false
              && (!record.reviewVersion || record.reviewVersion === current?.reviewVersion)) continue;
            // 另一连接已重置、退回或替换了材料，必须重新读取已绑定的新轮次。
            reviewEntries.splice(index, 1);
          }
          if (record.decision === 'APPROVED') continue;
          const { id, title, kind, decision, openable } = record;
          reviewEntries.push({ id, historyId: record.historyId, ...(record.sourceChanged && { sourceChanged: true }), stageId: item.stageId, workItemPath: item.path, title, kind, decision, openable });
        }
      } catch (error) {
        warnings.push('无法恢复「' + item.title + '」的审阅入口：' + error.message);
      }
    }
    return { ...dashboard, warnings, reviewEntries, ...(focusReviewId && { focusReviewId }) };
  }
  /** 已替换的入口及跨项目访问一律拒绝，旧的模块记录由原有重开逻辑核对。 */
  function lookup(owner, dashboard, workItemPath, reviewId) {
    const row = rows.get(reviewId);
    if (!row) return;
    if (owner.scope.view !== 'project-workshop.html' || owner.scope.projectPath !== row.project
      || owner.snapshot.current?.projectId !== row.projectId || row.entry.workItemPath !== workItemPath
      || !decorate(dashboard).reviewEntries.some((entry) => entry.id === reviewId && entry.openable)) {
      throw new Error('当前审阅已变化，请刷新工坊');
    }
    return row.session;
  }
  return { register, decorate, lookup };
}

/** 专项卡没有统一代次，使用工作项轮次和类型定位，实际稿件仍由各自的读取器核对。 */
function reviewLocation(kind, version, item) {
  return ['display-plan', 'entity-review', 'foundation-data'].includes(kind) || version == null
    ? [kind, item?.reviewRound] : version;
}

/** 断线后从当前工作项重新找到可操作入口，无需在项目外存储子卡快照。 */
export function localReviewId(project, item, work, reviewId) {
  if (!reviewId.startsWith('round:')) return reviewId;
  const records = listWorkshopReviewResults(project, item.path, work, item.stageId, item.visualStage, item.staleStageIds);
  return records.find((row) => row.decision === 'PENDING' && row.openable !== false && !row.sourceChanged
    && projectRoundId(project, item.path, reviewLocation(row.kind, row.reviewVersion, item)) === reviewId)?.id;
}
