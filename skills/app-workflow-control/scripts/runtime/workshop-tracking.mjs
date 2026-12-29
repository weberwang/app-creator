import { recordKey } from './reference-keys.mjs';
import { storageKey } from './workshop-history-store.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { readAppWorkshop } from './app-workshop-state.mjs';
import { readAppWorkshopStage } from './app-workshop-stage-output.mjs';
import { STAGES, STAGE_LABELS } from './constants.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { workshopPreviewImage } from './app-workshop-preview-images.mjs';

const READ = 'read_workshop_tracking';
const SAVE = 'save_workshop_tracking';
const MAX_BYTES = 2 * 1024 * 1024;
const shared = {
  projectPath: { type: 'string' }, projectId: { type: 'string' }, workItemPath: { type: 'string' },
  stageId: { type: 'string', enum: STAGES },
};

/** 操作仅由工坊界面发起，客户端不传入任意输出路径或对比内容。 */
export const trackingTools = [{
  name: READ, title: '读取项目问题、变更影响或审阅对比',
  description: '按当前工作项所属项目读取问题和变更，预览可能受影响的阶段或比较阶段成果。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false,
    required: ['projectPath', 'projectId', 'workItemPath', 'action'],
    properties: { ...shared, action: { type: 'string', enum: ['list', 'impact', 'compare'] } } },
}, {
  name: SAVE, title: '登记项目问题、变更或对比基准',
  description: '保存用户提交的跟踪记录或阶段预览副本，不修改工作项和审阅结论。',
  _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false,
    required: ['projectPath', 'projectId', 'workItemPath', 'action', 'version'],
    properties: { ...shared, action: { type: 'string', enum: ['issue', 'change', 'transition', 'baseline'] },
      version: { type: 'string' }, preview: { type: 'string' }, note: { type: 'string', maxLength: 2000 },
      blocking: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string', enum: ['open', 'retest', 'resolved'] } } },
}];

/** 不允许客户端以显示名称或项目编号直接指定磁盘位置。 */
function context(args) {
  if (typeof args.projectPath !== 'string' || !isAbsolute(args.projectPath) || !args.workItemPath) {
    throw new WorkflowError('需要绝对项目目录及已登记的工作项');
  }
  const repo = realpathSync(args.projectPath);
  const dashboard = readAppWorkshop(repo, { workItemPath: args.workItemPath });
  const item = dashboard.current;
  if (!item || item.projectId !== args.projectId || item.path !== args.workItemPath) {
    throw new WorkflowError('跟踪范围与当前项目不一致');
  }
  const items = dashboard.workItems.filter((entry) => entry.projectId === item.projectId);
  const dir = `.workflow-control/tracking/${storageKey(item.projectId)}`;
  return { repo, item, items, dashboard, dir };
}

/** 工作项被替换、推进或退回后，旧卡片须先刷新再登记。 */
function source({ repo, item }) {
  const work = readJson(repo, item.path, '工作项');
  if (work.projectId !== item.projectId || work.workItemId !== item.id || work.stageId !== item.stageId) {
    throw new WorkflowError('工作项已变化，请刷新工坊');
  }
  return { workItemPath: item.path, workItemId: item.id, title: item.title, stageId: item.stageId,
    visualStage: item.visualStage, revision: work.revision ?? null };
}

/** 文件身份与内容不一致时拒绝覆盖异常记录。 */
function readStored(repo, path, identity, initial) {
  const { absolute } = repoPath(repo, path, '项目跟踪文件');
  if (!existsSync(absolute)) return initial;
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) throw new WorkflowError('跟踪文件类型或大小异常');
  const data = readJson(repo, path, '跟踪文件');
  if (data?.identity !== identity) throw new WorkflowError('跟踪文件不属于当前范围');
  return data;
}

/** 影响预览是按阶段顺序保守计算的候选范围，不能当成控制器的实际失效结果。 */
function impact({ dashboard, items }, stageId) {
  const start = STAGES.indexOf(stageId);
  if (start < 0) throw new WorkflowError('请选择变更起始阶段');
  const stages = dashboard.stages.slice(start).map(({ id, label, status }) => ({ id, label, status }));
  const targets = items.filter((item) => STAGES.indexOf(item.stageId) >= start
    || item.completedStageIds?.some((id) => STAGES.indexOf(id) >= start))
    .map(({ id, path, stageId, title, updatedAt }) => ({ id, path, stageId, title, updatedAt }));
  return { stages, targets, preview: recordKey(stageId, targets.map(row => [row.path, row.stageId, row.updatedAt])) };
}

/** 对比副本只收录工坊已校验过的预览，不通过用户输入打开新文件。 */
async function capture(ctx) {
  const { item, repo } = ctx;
  const data = await readAppWorkshopStage(repo, { stageId: item.stageId, workItemPath: item.path,
    ...(item.visualStage && { visualStage: item.visualStage }) });
  const parts = [item.title];
  const decisions = { PENDING: '待审阅', ROUTES_SELECTED: '已选路线，待同步', APPROVED: '已确认', REJECTED: '修改意见已提交', NOT_REQUIRED: '无需审阅' };
  for (const review of data.reviews.filter((row) => row.workItemPath === item.path)) {
    parts.push([review.title, decisions[review.decision], review.selectedId, review.summary, review.feedback].filter(Boolean).join('\n'));
  }
  for (const summary of data.summaries ?? []) {
    parts.push([summary.title, summary.text, ...(summary.items || [])].filter(Boolean).join('\n'));
  }
  const images = [];
  let omitted = data.unavailableCount || 0;
  for (const output of data.outputs) {
    if (output.kind === 'markdown') {
      // 缓存可能被项目文件改写，回显时一律当纯文本，禁止还原任意 HTML。
      parts.push(output.title, output.html.replace(/<[^>]+>/gu, '').replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
      if (output.truncated) omitted++;
    } else if (output.kind === 'image') {
      if (images.length >= 3) { omitted++; continue; }
      try {
        const url = await workshopPreviewImage(Buffer.from(output.imageData.split(',')[1], 'base64'));
        if (url) images.push({ title: output.title, url });
        else omitted++;
      } catch { omitted++; }
    }
  }
  const text = parts.join('\n\n');
  return { source: source(ctx), text: text.slice(0, 64000), images, omitted: omitted + Number(text.length > 64000) };
}

/** 基准单独保存，切换不同模块或制作步骤时不会串用图片和意见。 */
async function compare(ctx, args) {
  const { item, dir, repo } = ctx;
  const identity = storageKey(item.projectId, item.path, item.id, item.stageId, item.visualStage);
  const path = `${dir}/${identity}.json`;
  const current = await capture(ctx);
  const previous = readStored(repo, path, identity, null);
  const version = recordKey(identity, previous?.revision, item.changeStamp);
  if (args.action === 'compare') return { previous: previous?.snapshot, current, version };
  if (version !== args.version) throw new WorkflowError('对比材料已变化，请重新加载');
  const snapshot = { ...current, savedAt: new Date().toISOString() };
  const revision = randomUUID();
  await atomicWriteJson(repo, path, { identity, snapshot, revision }, { maxBytes: MAX_BYTES });
  return { previous: snapshot, current, version: recordKey(identity, revision, item.changeStamp) };
}

/** 修复后必须进入待复验，用户复验通过才归档；允许复验失败和重新打开。 */
function update(ctx, args, records, origin) {
  const note = typeof args.note === 'string' ? args.note.trim() : '';
  if (!note || note.length > 2000) throw new WorkflowError('请填写 1 至 2000 字的说明');
  const at = new Date().toISOString();
  if (args.action === 'transition') {
    const record = records.find((entry) => entry.id === args.id);
    const allowed = { open: ['retest'], retest: ['resolved', 'open'], resolved: ['open'] };
    if (!record || record.source.workItemPath !== origin.workItemPath || record.source.workItemId !== origin.workItemId
      || !allowed[record.status]?.includes(args.status)) throw new WorkflowError('不允许此状态变更，请核对来源工作项和复验进度');
    record.status = args.status;
    record.history.push({ at, status: args.status, note, revision: origin.revision });
    return;
  }
  const record = { id: randomUUID(), kind: args.action, source: origin, status: 'open', blocking: args.blocking === true,
    history: [{ at, status: 'open', note, revision: origin.revision }] };
  if (args.action === 'change') {
    const plan = impact(ctx, args.stageId);
    if (args.preview !== plan.preview) throw new WorkflowError('影响范围已变化，请重新预览');
    record.impact = { start: STAGE_LABELS[args.stageId], targets: plan.targets.map(({ id, title }) => ({ id, title })) };
  }
  records.unshift(record);
}

/** 项目内多个模块共用一份台账，以文件锁和快照版本防止并发覆盖。 */
export async function callTrackingTool(name, args = {}) {
  const tool = trackingTools.find((entry) => entry.name === name);
  if (!tool?.inputSchema.properties.action.enum.includes(args.action)) throw new WorkflowError('未知跟踪操作');
  const ctx = context(args);
  if (args.action === 'impact') return impact(ctx, args.stageId);
  if (args.action === 'compare') return compare(ctx, args);
  const path = `${ctx.dir}/records.json`;
  const identity = storageKey(ctx.item.projectId);
  /** 进入写锁之后重新检查工作项，拒绝使用过时的预览。 */
  async function run() {
    const fresh = name === READ ? ctx : context(args);
    if (fresh.dir !== ctx.dir || fresh.repo !== ctx.repo) throw new WorkflowError('项目路径已变化');
    if (args.action === 'baseline') return compare(fresh, args);
    const origin = source(fresh);
    let { records, revision } = readStored(ctx.repo, path, identity, { records: [] });
    if (!Array.isArray(records)) throw new WorkflowError('跟踪记录异常');
    if (name === SAVE) {
      if (args.version !== recordKey(identity, origin.workItemPath, origin.revision, revision)) throw new WorkflowError('记录已变化，请重新加载后再提交');
      update(fresh, args, records, origin);
      revision = randomUUID();
      await atomicWriteJson(ctx.repo, path, { identity, records, revision }, { maxBytes: MAX_BYTES });
    }
    return { records, version: recordKey(identity, origin.workItemPath, origin.revision, revision) };
  }
  return name === SAVE ? withWorkLock(ctx.repo, path, run) : run();
}
