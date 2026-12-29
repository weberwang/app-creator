import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspectUpgradeRecords } from './workflow-upgrade-records.mjs';

/** 版本记录随公共技能目录一起切换及回滚，与 npm 包版本独立。 */
export const WORKFLOW_VERSION_PATH = 'app-creator-workflow/workflow-version.json';
export const MAX_VERSION_BYTES = 256 * 1024;

/** 只接受三个可准确比较的非负整数版本段。 */
function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('工作流版本必须为 MAJOR.MINOR.PATCH');
  }
  const parts = version.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error('工作流版本号超出支持范围');
  return parts;
}

/** 按版本段比较，不把 1.10.0 排到 1.2.0 前面。 */
function compareVersions(left, right) {
  const before = versionParts(left);
  const after = versionParts(right);
  return before[0] - after[0] || before[1] - after[1] || before[2] - after[2];
}

/** 验证工作流发布记录，最后一个版本即当前安装版本。 */
export function parseWorkflowRelease(bytes) {
  if (bytes.length > MAX_VERSION_BYTES) throw new Error('工作流版本文件超过大小上限');
  let manifest;
  try { manifest = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('工作流版本文件不是有效 JSON'); }
  const releases = manifest?.releases;
  if (!Array.isArray(releases) || !releases.length) throw new Error('工作流版本文件缺少发布记录');
  let previous;
  for (const release of releases) {
    const { version, recordChanges } = release ?? {};
    versionParts(version);
    if (previous && compareVersions(version, previous) <= 0) throw new Error('工作流发布记录必须按版本号严格递增');
    if (!Array.isArray(recordChanges) || recordChanges.some(
      (change) => typeof change?.area !== 'string' || !change.area.trim()
        || typeof change.action !== 'string' || !change.action.trim(),
    )) throw new Error(`工作流 ${version} 的记录变更格式无效`);
    previous = version;
  }
  return { version: previous, releases };
}

/** 读取普通版本文件。旧包可能尚无此文件，非法的源版本则不得安装。 */
export function readWorkflowRelease(skillsRoot) {
  const path = join(skillsRoot, WORKFLOW_VERSION_PATH);
  let stat;
  try { stat = lstatSync(path); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_VERSION_BYTES) throw new Error('工作流版本记录不是有效的普通文件');
  return parseWorkflowRelease(readFileSync(path));
}

/** 区分版本更新、降级、未标版本的旧安装、同版本替换和首次安装。 */
function resolveStatus(previous, target, hasInstalledWorkflow, entries) {
  if (!target) return 'unversioned-source';
  if (!hasInstalledWorkflow) return 'first-install';
  if (!previous) return 'unversioned-upgrade';
  const order = compareVersions(target.version, previous.version);
  if (order > 0) return 'upgrade';
  if (order < 0) return 'downgrade';
  if (entries.some(({ action }) => action === 'replace')) return 'same-version-refresh';
  return 'same-version';
}

/** 选择经过的发布记录；旧版本未知时保留全部候选，逐项核对其适用性。 */
function selectRecordChanges(previous, target, status) {
  if (!target || !['upgrade', 'unversioned-upgrade', 'first-install'].includes(status)) return [];
  const selected = previous
    ? target.releases.filter(({ version }) => compareVersions(version, previous.version) > 0)
    : target.releases;
  return selected.flatMap(({ version, recordChanges }) => recordChanges.map(({ area, action }) => ({ version, area, action })));
}

/** 将实际工作项和版本说明交给代理复核，安装过程只输出提示，不代写项目记录。 */
function buildPrompt(report) {
  const activePaths = report.workItems.filter(({ scope }) => scope === 'active').map(({ path }) => path);
  const actions = report.recordChanges.map(({ version, area, action }) => `- ${version} · ${area}：${action}`);
  return [
    `请在当前项目复核工作流记录（${report.previousVersion ?? '未登记'} → ${report.targetVersion ?? '未登记'}）。`,
    report.targetVersion
      ? '先读取 .agents/skills/app-creator-workflow/SKILL.md 与 .agents/skills/app-creator-workflow/references/workflow-upgrade.md，并核对安装输出列出的工作项、引用和实际需要的新规则。'
      : '先读取 .agents/skills/app-creator-workflow/SKILL.md 与目标安装中实际存在的控制器规范，再核对现行记录和目标安装的差异。',
    ...(activePaths.length ? [`当前工作项：${activePaths.join('、')}。`] : ['盘点未找到标准路径下的进行中工作项。请核对是否有项目自行指定的工作项或外部交接记录。']),
    ...(!report.previousVersion && actions.length ? ['旧版本未登记，以下发布说明均为待核对项，请逐项判断是否适用。'] : []),
    ...actions,
    '对每个相关工作项先执行当前控制器的只读 status/check。修改前追踪直接和间接引用，列全受影响的项目相对路径、字段或章节、理由和处理方式。区分需修改、沿用、待确认。按授权同步修改所有受影响的现行文件，控制器记录走原入口，不改写历史审批和原始证据。完成后逐项回查，报告实际修改及未验证项。',
  ].join('\n');
}

/** 从目标项目快照与这次安装内容构建版本、升级记录范围和可复制提示词。 */
export function describeWorkflowInstallation({ project, destination, entries, target, dryRun = false, changesKnown = true }) {
  // 实际事务已检查目标目录链；远程预演只会读取目标状态与已验证的发布元数据。
  const hasInstalledWorkflow = entries.some(({ name, existed }) => name === 'app-creator-workflow' && existed)
    || (!changesKnown && hasWorkflowDirectory(destination));
  let previous = null;
  let versionIssue = null;
  if (hasInstalledWorkflow) {
    try { previous = readWorkflowRelease(destination); }
    catch (error) { versionIssue = error.message; }
  }
  const status = resolveStatus(previous, target, hasInstalledWorkflow, entries);
  const reviewVersion = ['upgrade', 'unversioned-upgrade', 'downgrade', 'same-version-refresh'].includes(status)
    || (status === 'unversioned-source' && hasInstalledWorkflow && entries.some(({ action }) => action === 'replace'));
  const inspectProject = reviewVersion || status === 'first-install';
  const records = inspectProject ? inspectUpgradeRecords(project) : { workItems: [], issues: [] };
  const reviewRequired = reviewVersion || (status === 'first-install' && (records.workItems.length > 0 || records.issues.length > 0));
  const result = {
    previousVersion: previous?.version ?? null,
    targetVersion: target?.version ?? null,
    status, dryRun, changesKnown, reviewRequired,
    changedSkills: entries.filter(({ action }) => ['install', 'replace'].includes(action)).map(({ name, action }) => ({
      path: `.agents/skills/${name}`, action,
    })),
    recordChanges: reviewRequired ? selectRecordChanges(previous, target, status) : [],
    workItems: records.workItems,
    issues: [...records.issues, ...(versionIssue ? [{ path: `.agents/skills/${WORKFLOW_VERSION_PATH}`, reason: versionIssue }] : [])],
  };
  return { ...result, upgradePrompt: reviewRequired ? buildPrompt(result) : null };
}

/** 远程预演不比较源文件，仅通过已有普通目录识别旧安装。 */
function hasWorkflowDirectory(destination) {
  try {
    const stat = lstatSync(join(destination, 'app-creator-workflow'));
    if (stat.isSymbolicLink()) throw new Error('工作流安装目录不能是符号链接或目录联接');
    return stat.isDirectory();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
