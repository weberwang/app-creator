import { projectRoundId } from './workshop-ui.mjs';
import { v0ReviewRecord } from './v0-review.mjs';
import { currentFoundation, workshopDirectorySource } from './app-workshop-state.mjs';
import { listWorkshopCardReviews } from './workshop-review-results.mjs';
import { reviewNodes } from './workshop-review-dependencies.mjs';
import { readJson, withInspectionPaths } from './io.mjs';
import { STAGES, VERSION_REVIEW } from './constants.mjs';
import { qualitySchema } from './workshop-scoring.mjs';
import { qualitySummary, summarizeReviewQuality } from './workshop-quality-overview.mjs';

const SHOW = 'show_app_workshop';

export { projectRoundId };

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
  properties.quality = qualitySchema;
  properties.qualitySources = { type: 'array', items: { type: 'string', maxLength: 1024 }, minItems: 1, maxItems: 64,
    description: '仅无 review 的产出评分使用。传 workItemPath 和本轮产出文件的项目相对路径。' };
  properties.review = { type: 'string', enum: routes.map(({ name }) => name.slice(5)),
    description: '省略时查看总览。V0 有待决建议用 v0_review，传 projectPath 和正式模块 workItemPath，无需 manifestPath。阶段 1–3 普通正文和 V1 方案的条目说明有多个备选项时，写“### 单选：问题”或“### 多选：问题”，下接逐行短横线列表。专用选稿使用原选择控件。' };
  const description = routes.map(({ name, inputSchema }) =>
    name.slice(5) + '（' + (inputSchema.required || []).join('、') + '）').join('，');
  // 刷新工具不绑定 UI 资源，避免宿主仅凭工具声明再挂载一个空工坊。
  const refresh = { name: 'refresh_app_workshop', title: '刷新原工坊',
    description: '已有工坊时，审阅改稿或下一节点准备好后调用一次，带 review 和最新材料登记送审。收到 chatNotice 时在聊天中提示用户切回工坊或点击刷新。参数同 show_app_workshop，不接受 reopen，不打开新卡。',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties, required: [] } };
  const entry = { ...main, title: '应用创作工坊', annotations: { readOnlyHint: false, destructiveHint: false },
    description: '每轮只开一次，后续用 refresh_app_workshop。查看总览请传 projectPath。阶段 5 有待选建议先用 v0_review，V1、V2.1 新设计稿整批确认和 V4 用 stage5_review，V2.1 使用 master 返回的 reviewManifestRef.path 作为 manifestPath，production_ 系列仅在用户要求时编辑生产材料。送审选择 review，参数按用途独立校验。' + description
      + '。v1_entity 传 planPath 和 reviewPath 或单独传 linkToken。',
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
      show_production_sketch_review: 'display-plan' })[name] || name.slice(5);
    const visualStage = value.stage?.toString().match(/^V[0-4]$/)?.[0] || (name.startsWith('show_production_') ? 'V2' : name.match(/^show_(v[1-4])/)?.[1].toUpperCase());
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
  /** 本地会话只提供打开凭据。材料或轮次失效后，不能用缓存快照补回已消失的审阅。 */
  function decorate(dashboard, focusReviewId) {
    return withInspectionPaths(() => collectEntries(dashboard, focusReviewId));
  }
  /** 同一次同步核验可共享祖先目录的真实路径，跨次开卡必须重新读取当前槽和材料。 */
  function collectEntries(dashboard, focusReviewId) {
    const reviewEntries = [];
    const graded = new Map();
    const warnings = [...dashboard.warnings];
    const sessions = new Map();
    for (const { project, projectId, entry, session } of rows.values()) {
      if (project !== dashboard.project.path || projectId !== dashboard.current?.projectId) continue;
      const item = dashboard.workItems.find((row) => row.path === entry.workItemPath);
      // 同阶段重置后，旧连接仍持有子卡快照；导航和打开操作必须同时排除该轮入口。
      if (entry.workItemPath !== '@project' && (!item || item.reviewRound !== entry.reviewRound)) continue;
      if (item && (item.projectId !== projectId || item.stageId !== entry.stageId
        || (entry.visualStage && item.visualStage && entry.visualStage !== item.visualStage))) continue;
      if (item && (['PASSED', 'COMPLETE'].includes(item.state) || item.staleStageIds?.length)) continue;
      const value = session.snapshot;
      // 单状态草图无需签署确认，但仍需打开参考选择器，保留原始快照的免审状态。
      const chooseReference = value.decision === 'NOT_REQUIRED' && Array.isArray(value.sketches);
      const decision = value.finalizedAt ? 'APPROVED' : chooseReference ? 'PENDING' : value.decision || 'PENDING';
      const local = { ...entry, decision, ...(value.historyId && { historyId: value.historyId }),
        ...(chooseReference && { kind: 'local-reference' }), openable: decision === 'PENDING' && Boolean(session.scope.token) };
      if (!item) reviewEntries.push({ ...local, ...(value.quality && { quality: qualitySummary(value.quality) }) });
      else {
        if (!sessions.has(item.path)) sessions.set(item.path, []);
        sessions.get(item.path).push(local);
      }
    }
    // 工坊重启后仍恢复 V0 建议和 V2.1 交稿，其余审阅槽仅在打开具体模块时扫描。
    const foundation = currentFoundation(dashboard.workItems, dashboard.current);
    for (const item of dashboard.workItems) {
      if (item.stageId === 'foundation-engineering' && item !== foundation) continue;
      const local = sessions.get(item.path) ?? [];
      const module = item.stageId === 'scene-production';
      if (item.projectId !== dashboard.current?.projectId
        || item.staleStageIds?.length || ['COMPLETE', 'PASSED'].includes(item.state)) continue;
      try {
        const work = workshopDirectorySource(item) ?? readJson(dashboard.project.path, item.path, '工作项');
        // V0 由真实讨论记录恢复，不依赖窗口中的子会话，也不占用模块当前阶段的审阅槽。
        if (module) {
          const review = v0ReviewRecord(dashboard.project.path, item, work);
          if (review) reviewEntries.push(review);
          if (!local.length && !item.pendingDesignReview) continue;
        }
        // 附件可独立于工作项换稿。恢复可操作入口时必须核验对应批次，避免重连后显示旧稿。
        const records = listWorkshopCardReviews(dashboard.project.path, item.path, work, item.stageId, item.visualStage, item.staleStageIds);
        if (!graded.has(item.stageId)) graded.set(item.stageId, []);
        graded.get(item.stageId).push(...records);
        // 参考来源选择没有决定槽，正式画法或新草图出现后不再沿用旧选择器。
        for (const entry of local) {
          const snapshot = rows.get(entry.id).session.snapshot;
          if (entry.kind === 'style-source' && !records.some((row) => row.kind === 'global-style')) reviewEntries.push(entry);
          if (entry.kind === 'local-reference' && snapshot.reviewVersion === work.visual?.displayPlanDraftRevision
            && snapshot.researchContext?.planRef?.sha256 === work.visual?.displayPlanDraftRef?.sha256) reviewEntries.push(entry);
        }
        for (const record of records) {
          if (record.recheck || record.decision === 'NOT_REQUIRED' || record.openable === false) continue;
          const entry = local.find((candidate) => {
            if (candidate.kind !== record.kind || candidate.batchId !== record.batchId || candidate.decision !== record.decision) return false;
            const value = rows.get(candidate.id).session.snapshot;
            if (candidate.kind === 'display-plan') return value.reviewVersion === work.visual?.displayPlanDraftRevision;
            return record.reviewVersion == null || record.reviewVersion === value.reviewVersion;
          });
          if (entry) reviewEntries.push({ ...entry, ...(record.quality && { quality: record.quality }),
            ...(record.reviewVersion && { reviewVersion: record.reviewVersion }) });
          else if (item.pendingDesignReview && record.kind === 'formal-design' && record.batchId === 'visual-target'
              && record.decision === 'PENDING' && record.reviewVersion) {
            // 入口绑定当前代次，换稿后旧总览不能打开同一槽里的新版。
            reviewEntries.push({ ...record, id: projectRoundId(dashboard.project.path, item.path, record.reviewVersion),
              stageId: item.stageId, workItemPath: item.path, openable: true });
          } else if (!module && record.decision !== 'APPROVED') {
            const { id, title, kind, decision, openable, historyId, batchId, reviewVersion } = record;
            reviewEntries.push({ id, historyId, stageId: item.stageId, workItemPath: item.path, title, kind, decision, openable,
              ...(record.quality && { quality: record.quality }), ...(batchId && { batchId }), ...(reviewVersion && { reviewVersion }) });
          }
        }
      } catch (error) {
        warnings.push('无法恢复「' + item.title + '」的审阅入口：' + error.message);
      }
    }
    // 总览沿用已经核验的审阅，不为计算分数额外扫描未打开的模块。
    const stages = dashboard.stages.map((stage) => {
      const quality = summarizeReviewQuality(graded.get(stage.id) ?? []);
      return quality ? { ...stage, quality } : stage;
    });
    return { ...dashboard, stages, warnings, reviewEntries, ...(reviewEntries.some((row) => row.id === focusReviewId) && { focusReviewId }) };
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
export function reviewLocation(kind, version, item) {
  return ['display-plan', 'entity-review', 'foundation-data'].includes(kind) || version == null
    ? [kind, item?.reviewRound] : version;
}

/** 查询和实际重开共用阶段限制。通过后仅能补审工程证据，完成后只能确认版本范围。 */
export function pendingInCurrentStage(item, row) {
  if (row.decision !== 'PENDING' || row.sourceChanged || row.phaseId !== item.stageId
    || (item.visualStage && row.visualStage !== item.visualStage)) return false;
  if (item.state === 'PASSED') return Boolean(row.manifestRef);
  return item.state !== 'COMPLETE' || row.kind === VERSION_REVIEW;
}

/** 重连只定位当前工作项的待审记录，由原打开流程核验目标材料，不生成其他模块的预览。 */
export function localPendingReview(project, item, work, reviewId) {
  const round = reviewId.startsWith('round:');
  const records = reviewNodes(project, item.path, work, { phaseId: item.stageId, visualStage: item.visualStage,
    pendingId: round ? undefined : reviewId, includePendingSketch: true });
  return records.find((row) => {
    if (!pendingInCurrentStage(item, row)) return false;
    if (!round) return row.id === reviewId;
    const location = reviewLocation(row.kind ?? 'concept', row.pendingSource?.generation ?? row.reviewVersion, item);
    return projectRoundId(project, item.path, location) === reviewId;
  });
}
