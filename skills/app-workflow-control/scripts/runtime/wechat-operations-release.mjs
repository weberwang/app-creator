import { lstatSync } from 'node:fs';
import { WorkflowError, readJson, repoPath } from './io.mjs';
import { releaseWechatOperations } from './game-project.mjs';
import { releaseFile, releaseFileCurrent } from './platform-release-files.mjs';
import { WECHAT_GENRES, WECHAT_OPERATIONS, recommendWechatOperations, wechatOperationsPlan } from './wechat-operations.mjs';

/** 只保存稳定标识。步骤、事件、推荐与草稿始终从插件目录派生。 */
function selection({ genre, selected }) {
  return { genre, selected };
}

/** 只在读取微信详情时核对产品基线。其他渠道和目录查询不依赖游戏项目文件。 */
export function projectWechatItem(repo, context, item) {
  let plan;
  try {
    plan = releaseWechatOperations(repo, context);
  } catch {
    // 上游损坏时不允许按独立项目重新勾选，也不能拖垮其他平台的详情。
    return { ...item, wechatBlocked: true };
  }
  if (!plan && item.wechat?.source !== 'gdd') return item;
  const scope = plan && selection(plan);
  if (plan && item.wechat?.source === 'gdd' && JSON.stringify(scope) === JSON.stringify(item.wechat.scope)) return item;
  // 阶段 2 撤回或范围变化时不沿用旧证据，不向其他项目回填已审核的选择。
  return { ...item, wechat: plan ? { scope, source: 'gdd', evidence: {} } : undefined };
}

/** 证据只证明本地记录完整且属于当前项目和能力，不表示微信已开通或已授权发布。 */
function readCheck(repo, path, projectId, id) {
  const target = repoPath(repo, path, '微信运营核对记录');
  const info = lstatSync(target.absolute, { throwIfNoEntry: false });
  if (!target.relative.endsWith('.json') || !info?.isFile() || info.size > 64 * 1024)
    throw new WorkflowError('微信运营核对记录须为项目内不超过 64 KiB 的 JSON 文件');
  const ref = releaseFile(repo, target.relative);
  const record = readJson(repo, ref.path, '微信运营核对记录');
  if (record?.projectId !== projectId || record.operation !== id || record.verified !== true
    || typeof record.observation !== 'string' || !record.observation.trim() || !releaseFileCurrent(repo, ref)) {
    throw new WorkflowError('微信运营核对记录须属于当前项目和能力，包含 verified=true 和实际核对结果 observation');
  }
  return ref;
}

/** 只有独立项目允许编辑运营范围，已签署的阶段 2 范围仅可补充核对记录。 */
export function saveWechatOperations(repo, context, spec, item, args) {
  if (spec.id !== 'wechat-minigame' || !spec.stacks.includes(context.stack))
    throw new WorkflowError('仅适用于已支持的微信小游戏技术栈');
  if (item.wechatBlocked) throw new WorkflowError('请先核对微信小游戏阶段 2 基线');
  if (typeof args.value !== 'string' || args.value.length > 4096 || !Number.isSafeInteger(args.revision))
    throw new WorkflowError('微信运营资料或修订号无效');
  if (args.section === 'wechat-operations') {
    if (args.itemId !== 'plan' || item.wechat?.source === 'gdd')
      throw new WorkflowError('请在阶段 2 产品定义审阅微信运营范围');
    let input;
    try { input = JSON.parse(args.value); }
    catch { throw new WorkflowError('微信运营方案必须使用 JSON'); }
    const scope = selection(wechatOperationsPlan(input));
    if (JSON.stringify(scope) !== JSON.stringify(item.wechat?.scope)) {
      item.wechat = { scope, source: 'platform', evidence: {} };
    }
    return;
  }
  const id = args.itemId;
  if (!item.wechat?.scope.selected.includes(id)) throw new WorkflowError('仅能核对已选微信运营能力');
  const path = args.value.trim();
  if (path) item.wechat.evidence[id] = readCheck(repo, path, context.projectId, id);
  else delete item.wechat.evidence[id];
}

/** 展示推荐和实际选择。证据过期仍显示原路径，正式交付前再读报告内容。 */
export function wechatReleasePanel(repo, context, item, strict) {
  const plan = item.wechat && !item.wechatBlocked ? wechatOperationsPlan(item.wechat.scope) : null;
  const checks = (plan?.steps ?? []).map(({ id, label }) => {
    const ref = item.wechat.evidence[id];
    if (!ref) return { id, label, status: 'missing' };
    let valid = releaseFileCurrent(repo, ref);
    if (valid && strict) {
      try { readCheck(repo, ref.path, context.projectId, id); }
      catch { valid = false; }
    }
    return { id, label, value: ref.path, status: valid ? 'ready' : 'stale' };
  });
  return { projectId: context.projectId, genres: WECHAT_GENRES, catalog: WECHAT_OPERATIONS,
    recommendations: Object.fromEntries(WECHAT_GENRES.map(({ id }) => [id, recommendWechatOperations(id)])),
    source: item.wechat?.source ?? 'none', blocked: Boolean(item.wechatBlocked), plan, checks };
}
