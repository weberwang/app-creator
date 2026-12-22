import { STAGES } from './constants.mjs';
import { currentReviewDecisionSource } from './workshop-review-decision.mjs';
import { WorkflowError, readJson } from './io.mjs';
import { historyScope, historyIndexes, historyRows, historyDigest, changeHistory, freezeHistory, historyDetail, HISTORY_STATES,
  readReviewQuality, writeReviewQuality } from './workshop-history-store.mjs';

const READ = 'read_workshop_history';
const key = { type: 'string', pattern: '^[a-f0-9]{64}$' };

/** 历史界面只接受项目定位、列表过滤或不透明标识，不提供提交、重置和任意文件读取能力。 */
export const historyTool = {
  name: READ, title: '回看项目审阅记录', description: '按阶段、记录状态查阅历史版本和原始反馈。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: ['projectPath', 'workItemPath'],
    properties: { projectPath: { type: 'string' }, workItemPath: { type: 'string' }, recordId: key, assetId: key,
      stageId: { type: 'string', enum: STAGES }, status: { type: 'string', enum: HISTORY_STATES },
      offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } } },
};

/** 最新生命周期状态与原人工决定分开，后续重置不能抹掉已经给出的意见。 */
function append(row, status, at, details = {}) {
  row.status = status;
  row.updatedAt = at;
  row.events.push({ status, at, ...details });
}

/** 各业务入口在原工作项锁内调用。首次快照永久保留，重复查询同一轮不产生新审阅。 */
export async function recordWorkshopHistory(repo, input) {
  const { workItemPath, kind, title, visualStage, version, snapshot, batchId } = input;
  if (!workItemPath || version == null || !kind) throw new WorkflowError('审阅历史缺少工作项或版本');
  const scope = historyScope(repo, workItemPath);
  const { work } = scope;
  const stageId = input.stageId ?? work.stageId;
  const family = historyDigest([scope.key, scope.workItemPath, work.workItemId, stageId, visualStage, kind, batchId]);
  const revision = historyDigest(version);
  let id;
  const decision = input.decision ?? snapshot.decision ?? 'PENDING';
  if (!['APPROVED', 'REJECTED', 'PENDING', 'NOT_REQUIRED'].includes(decision)
    && !(decision === 'ROUTES_SELECTED' && kind === 'technical-plan' && snapshot.selectionDetails?.technicalRoutes?.length)) {
    throw new WorkflowError('未知审阅决定');
  }
  await changeHistory(scope, async (rows) => {
    // 相同内容在重置或换稿后再次送审也是新一轮，不能覆盖上一次的决定。
    const latest = rows.find((item) => item.family === family);
    let row = latest?.current && latest.revision === revision ? latest : undefined;
    id = row?.id ?? historyDigest([family, revision, latest?.id]);
    const at = new Date().toISOString();
    const feedback = input.feedback ?? snapshot.feedback;
    const selectedId = input.selectedId ?? snapshot.selectedId;
    const changes = input.changes ?? snapshot.changes;
    // 重试可能来自另一个入口，始终使用实际决定的来源；归档不保留消息引用和提交令牌。
    const decisionSource = input.decisionSource ?? snapshot.decisionSource;
    // 继承沿用原签署渠道，另记本次来源，不在历史摘要中公开决定文件路径。
    const source = decision === 'APPROVED' && snapshot.inheritedFrom ? { approvalSource: 'inherited' } : {};
    const details = { feedback, selectedId, changes, decisionSource, ...source };
    const signature = historyDigest([decision, feedback, selectedId, changes]);
    if (row) {
      // 纯展示不能将已退回、已封存或重置的记录倒退成待办。
      if (row.signature === signature || row.status === 'RESET' || row.status === 'SUPERSEDED'
        || (input.viewOnly && row.events.length)) return false;
      // 初次快照可能只有推荐预选。保留首稿摘要，详情改用同轮实际所见的确认稿和用户选择。
      if ((kind === 'technical-plan' && snapshot.technicalRoutes?.length && decision !== 'PENDING')
        || (kind === 'monetization' && snapshot.languageOptions && decision === 'APPROVED')
        || (kind === 'game-camera' && decision === 'APPROVED')) {
        const candidateScores = kind === 'game-camera' && readReviewQuality(scope, row);
        row.initialBody = row.body;
        row.body = await freezeHistory(scope, id, snapshot);
        // 只选方案时可重绑原候选分数；修改了镜头参数就不能沿用预选稿的评分。
        const selected = snapshot.camera?.candidates.find(candidate => candidate.id === selectedId);
        const sameSettings = selected && JSON.stringify(selected.settings) === JSON.stringify(snapshot.selectionDetails?.settings);
        if (sameSettings && candidateScores) await writeReviewQuality(scope, row, candidateScores);
        else if (row.body !== row.initialBody) {
          delete row.quality;
          delete row.qualityBody;
          delete row.qualityRef;
        }
      }
    } else {
      const body = await freezeHistory(scope, id, snapshot);
      for (const other of rows) {
        if (other.family !== family || !other.current) continue;
        other.current = false;
        if (other.status === 'PENDING') append(other, 'SUPERSEDED', at);
      }
      row = { id, family, revision, body, stageId, visualStage, kind, batchId, workItemPath: scope.workItemPath,
        workItemTitle: work.objective, title: title || snapshot.title || work.objective,
        createdAt: at, current: true, events: [] };
      rows.unshift(row);
    }
    append(row, decision, at, details);
    Object.assign(row, { decision, decisionSource, feedback, selectedId, signature, ...source });
    return true;
  });
  return id;
}

/** 按实际重置对象标记旧轮次，其他批次或模块不受影响。 */
export async function resetHistory(repo, workItemPath, { stages, row, reviews, reason }) {
  const scope = historyScope(repo, workItemPath);
  if (!historyRows(scope).length) return;
  await changeHistory(scope, (rows) => {
    let changed = false;
    for (const item of rows) {
      if (!item.current) continue;
      // 同一工作项的多个决定合并登记，不将兄弟卡片一并标记成历史。
      const selected = reviews ?? (row ? [row] : null);
      if (selected ? !selected.some((card) => sameReview(item, card.phaseId, card))
        : !stages.includes(item.visualStage ?? item.stageId)) continue;
      item.current = false;
      // 重置是后续独立操作，来源只写入事件，不能覆盖原批准或退回的渠道。
      append(item, 'RESET', new Date().toISOString(), { feedback: reason, decisionSource: currentReviewDecisionSource() });
      changed = true;
    }
    return changed;
  });
}

/** 大批资源可能同名，始终用阶段、类别和真实批次关联已归档的业务记录。 */
function sameReview(item, stage, row) {
  const kind = row.kind ?? (stage === STAGES[0] ? 'concept' : undefined);
  const batch = row.batchId ?? row.reviewId;
  return item.stageId === stage && item.kind === kind && (!row.visualStage || item.visualStage === row.visualStage)
    && (!batch || item.batchId === batch);
}

/** 回退须对应仍生效的真实决定，不能沿用历史列表为缺档记录生成的只读标识。 */
export function decisionHistory(rows, row) {
  // 项目卡和通用卡直接按送审代次归档。专项卡的版本来自各自的方案摘要，匹配不唯一时不推断。
  const revision = row.recheckSource || row.manifestRef ? historyDigest(row.reviewVersion) : undefined;
  const matches = rows.filter((item) => item.current && item.status === row.decision && item.decision === row.decision
    && sameReview(item, row.phaseId, row) && (!revision || item.revision === revision));
  if (matches.length === 1) return matches[0];
}

/** 旧项目尚无快照时，仅展示工作流中仍可核验的原决定和摘要。 */
export function linkHistory(repo, path, stage, records) {
  if (!records.length) return records;
  const scope = historyScope(repo, path);
  return matchHistory(scope, stage, records, historyRows(scope));
}

/** 仅在同一工作项的索引中匹配当前记录，缺失时沿用稳定的只读标识。 */
function matchHistory(scope, stage, records, rows) {
  const path = scope.workItemPath;
  return records.map((record) => {
    const match = rows.find((item) => item.current && sameReview(item, stage, record));
    const current = match?.quality && match.qualityBody === match.body && !record.sourceChanged
      && (record.reviewVersion == null || match.revision === historyDigest(record.reviewVersion));
    return { ...record, ...(current && { quality: match.quality }),
      historyId: match?.id ?? historyDigest([scope.key, path, stage, record.id, record.decision, record.reviewPath]) };
  });
}

/** 补充工作流当前仍持有的真实审阅记录，不能根据阶段完成情况捏造任何决定。 */
async function availableRecords(scope, archived, indexes, filter) {
  if (!scope.work.workItemId) return archived;
  // 按需加载，避免历史写入反向初始化各阶段审阅工具。
  const { readAppWorkshop } = await import('./app-workshop-state.mjs');
  const { historyReviewGroups } = await import('./workshop-review-results.mjs');
  const dashboard = readAppWorkshop(scope.project, { workItemPath: scope.workItemPath });
  const byId = new Map(archived.map((item) => [item.id, item]));
  const items = dashboard.workItems.filter((item) => item.projectId === scope.work.projectId);
  for (const item of items) {
    const stages = (item.type === 'PROJECT' ? STAGES.slice(0, 3) : [item.stageId]).filter((stage) => !filter || stage === filter);
    if (!stages.length) continue;
    const work = readJson(scope.project, item.path);
    if (work.projectId !== scope.work.projectId || work.workItemId !== item.id) throw new WorkflowError('审阅工作项已变化，请刷新工坊');
    const owner = { ...scope, work, workItemPath: item.path };
    const rows = historyRows(owner, indexes);
    for (const [stageId, group] of historyReviewGroups(scope.project, item.path, work, stages, item.staleStageIds)) {
      const records = matchHistory(owner, stageId, group, rows);
      for (const record of records) {
        const archivedRow = byId.get(record.historyId);
        if (archivedRow) {
          // 仅在当前决定仍一致时补足已有档案的展示信息，不能给历史轮次套用新来源。
          if (archivedRow.current && archivedRow.decision === record.decision) archivedRow.decisionSource ??= record.decisionSource;
          // 只标记本条审阅绑定的依据变化，不能从阶段整体失效推断兄弟审阅也已失效。
          if (record.sourceChanged && archivedRow.current) archivedRow.status = 'STALE';
          continue;
        }
        archived.push({ id: record.historyId, stageId, visualStage: record.visualStage, kind: record.kind,
          workItemPath: item.path, workItemTitle: item.title, title: record.title, decision: record.decision,
          decisionSource: record.decisionSource, approvalSource: record.approvalSource,
          status: record.sourceChanged ? 'STALE' : record.decision, current: true, feedback: record.feedback, selectedId: record.selectedId,
          incomplete: true, notice: '此记录没有独立快照，仅展示可核验的审阅信息。',
          content: { summary: record.summary, reviewPath: record.reviewPath }, events: [], assets: [] });
        byId.set(record.historyId, archived.at(-1));
      }
    }
  }
  return archived;
}

/** 先限定项目和记录归属，再分页或读取指定资源。历史详情不签发任何业务令牌。 */
export async function readWorkshopHistory(args) {
  const { projectPath, workItemPath, stageId, status, offset = 0, limit = 20, recordId, assetId } = args;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
    || (status && !HISTORY_STATES.includes(status)) || (stageId && !STAGES.includes(stageId))
    || (assetId && !recordId)) throw new WorkflowError('历史查询参数无效');
  const scope = historyScope(projectPath, workItemPath);
  const indexes = historyIndexes(scope);
  const rows = [...indexes.values()].flat();
  if (assetId) {
    const row = rows.find((item) => item.id === recordId);
    if (!row) throw new WorkflowError('记录不属于当前项目');
    return historyDetail(scope, row, assetId);
  }
  // 已归档的旧轮次无需再核验活动材料，当前轮仍须检查依据是否发生变化。
  const saved = recordId && rows.find((item) => item.id === recordId);
  if (saved && !saved.current) return historyDetail(scope, saved);
  const entries = await availableRecords(scope, rows, indexes, recordId ? saved?.stageId : stageId);
  if (recordId) {
    const row = entries.find((item) => item.id === recordId);
    if (!row) throw new WorkflowError('记录不属于当前项目');
    return row.incomplete ? { record: row } : historyDetail(scope, row);
  }
  const matches = entries.filter((row) => (!stageId || row.stageId === stageId) && (!status || row.status === status))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const records = matches.slice(offset, offset + limit).map(({ events, content, body, signature, family, revision, qualityRef, qualityBody, ...summary }) => summary);
  return { total: matches.length, records };
}
