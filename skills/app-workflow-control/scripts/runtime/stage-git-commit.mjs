import { lstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { STAGES, STAGE_LABELS } from './constants.mjs';
import { collectReservedWorkPaths } from './artifacts.mjs';
import { fileIdentityKey, pathMatch, readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { loadProfile } from './validation.mjs';
import { commitStageFiles, freezeStageIndex, initialGitConflict, readGitStart } from './stage-git-index.mjs';

/** 文档、控制记录、预览以及本机凭据即使被列成交付也不进入 Git。 */
const excludedDirectory = /(?:^|\/)(?:\.git|\.agents|\.workflow-control|\.?workflows?|\.codex|\.github|rtk|docs?|evidence|artifacts|node_modules|\.dart_tool|\.gradle|\.cache|build|dist|coverage|output\/(?:intermediate|candidates|reviews|validation))(?:\/|$)/i;
const excludedFile = /(?:^|\/)(?:agents\.md|\.gitignore|\.gitattributes|.*\.(?:md|mdx|rst|log|apk|aab|ipa))$/i;
const privateFile = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.yarnrc\.yml|(?:local|key|keystore)\.properties|project\.private\.config\.json|(?:credentials|secrets?|service[-_]?account)(?:[._-].*)?|id_(?:rsa|ed25519|ecdsa|dsa)|.*\.(?:pem|p12|pfx|jks|keystore|key|mobileprovision))$/i;

/** 只检查项目本身，不扫描或初始化上级仓库。 */
export function hasRepository(repo) {
  const marker = lstatSync(join(repo, '.git'), { throwIfNoEntry: false });
  return Boolean(marker && (marker.isDirectory() || marker.isFile()));
}

/** 工程验证不依赖 Git 可用性。探测失败不创建仓库，也不伪造一个干净的实施起点。 */
export function captureGitStart(repo, paths) {
  try { return hasRepository(repo) ? readGitStart(repo, paths) : null; }
  catch { return null; }
}

/** 归属不明或被同批多个单元认领的路径，在提交、资源补录和版本恢复中统一隔离。 */
export function ambiguousDeliveryPaths(repo, units) {
  const excluded = new Set();
  const groups = new Map();
  for (const { parallelGroup, delivery } of units) {
    if (!delivery) continue;
    for (const path of delivery.unattributedFiles ?? []) excluded.add(fileIdentityKey(repo, path));
    if (!parallelGroup) continue;
    if (!groups.has(parallelGroup)) groups.set(parallelGroup, new Set());
    const seen = groups.get(parallelGroup);
    for (const path of [...delivery.files, ...(delivery.deletedFiles ?? [])]) {
      const key = fileIdentityKey(repo, path);
      if (seen.has(key)) excluded.add(key);
      seen.add(key);
    }
  }
  return excluded;
}

/** 记录真实文件状态及可执行位。拒绝链接和嵌套仓库，不借路径别名扩大范围。 */
function identity(repo, path, deleted) {
  const { absolute } = repoPath(repo, path);
  for (let dir = dirname(absolute); dir !== resolve(repo); dir = dirname(dir)) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()
      || lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) throw new WorkflowError('不能自动提交链接或嵌套仓库：' + path);
  }
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (deleted && !stat) return null;
  if (deleted || !stat?.isFile()) throw new WorkflowError('交付文件状态已变化：' + path);
  // 恢复原文可能更换文件或更新时间，内容由 Git 私有索引核对。
  return { executable: Boolean(stat.mode & 0o100) };
}

/** 工作项可将证据和审阅材料放在普通目录，因此同时排除具体引用和实际证据根。 */
function deliveryFilter(repo, workItem, work, pack) {
  const roots = loadProfile(repo, work.stack).runtimeRoots;
  const reserved = new Set([workItem, ...collectReservedWorkPaths(work, repo), ...pack.executionUnits.map(unit => unit.resultPath)]
    .map(path => fileIdentityKey(repo, path)));
  const evidence = [work.evidenceRoot, ...Object.values(work.reviewStageRoots ?? {})].filter(Boolean)
    .map(path => fileIdentityKey(repo, path));
  if (work.evidenceRef?.path) {
    for (const item of readJson(repo, work.evidenceRef.path).items ?? []) {
      if (item.path) reserved.add(fileIdentityKey(repo, item.path));
    }
  }
  /** 栈目录只约束从旧资源引用补入的文件，当前验收过的实际代码可位于新业务目录。 */
  return function eligible(path, fromReference) {
    if (excludedDirectory.test(path) || excludedFile.test(path) || privateFile.test(path) || /[\0-\x1f]/.test(path)) return false;
    const key = fileIdentityKey(repo, path);
    return !reserved.has(key) && !evidence.some(root => pathMatch(key, root))
      && (!fromReference || roots.some(root => pathMatch(path, root))) && work.allowedPaths.some(root => pathMatch(path, root))
      && !work.forbiddenPaths.some(root => pathMatch(path, root));
  };
}

/** 执行结果以最终交付为准。V2 文件仅补入仍与冻结清单关联的生产源和正式美术资源。 */
function deliverySnapshot(repo, workItem, work, pack) {
  const execution = readJson(repo, work.evidenceRoot + '/execution-state.json', '执行状态');
  if (execution.workItemId !== work.workItemId || execution.stack !== work.stack
    || execution.implementationPackageRef !== work.implementationPackageRef.path) {
    throw new WorkflowError('Git 实施起点未绑定当前工作项和实施包');
  }
  const start = execution.gitStart;
  const initialConflict = initialGitConflict(repo, start);
  const changes = new Map(Object.entries(execution.verifiedChanges ?? {}).map(([path, version]) =>
    [process.platform === 'win32' ? path.toLowerCase() : path, version]));
  const eligible = deliveryFilter(repo, workItem, work, pack);
  const files = new Map();
  const units = pack.executionUnits.map(unit => {
    const delivery = readJson(repo, unit.resultPath, '已验收执行单元');
    if (delivery.status !== 'PASS' || delivery.workItemId !== work.workItemId || delivery.unitId !== unit.unitId) {
      throw new WorkflowError('执行结果与通过的单元不符');
    }
    return { parallelGroup: unit.parallelGroup, delivery };
  });
  const ambiguous = ambiguousDeliveryPaths(repo, units);
  const isolated = new Set();
  /** 不将同路径的旧分组记录覆盖在本轮实际实现上，删除也以验收结果为准。 */
  function collect(value, deleted, frozen) {
    const path = repoPath(repo, value).relative;
    if (!eligible(path, frozen)) return;
    const key = fileIdentityKey(repo, path);
    // 报告和资源引用只能说明归属，未发生本轮差异的历史文件不能因被引用而进入提交。
    const version = changes.get(key);
    if (initialConflict(path) || ambiguous.has(key) || (deleted ? version !== null : !/^[a-f0-9]{64}:1$/.test(version))) {
      isolated.add(path);
      return;
    }
    if (frozen && files.has(key)) return;
    const content = identity(repo, path, deleted);
    files.set(key, { path, content });
  }
  for (const { delivery: result } of units) {
    for (const path of result.files) collect(path, false);
    for (const path of result.deletedFiles ?? []) collect(path, true);
  }
  if (work.productionGroupsRef) {
    const groups = readJson(repo, productionIdentity(repo, work.productionGroupsRef, '生产分组'));
    for (const group of groups.groups) {
      const refs = [group.sourceRef, ...(group.art ?? []).filter(item => item.kind === 'asset').map(item => item.assetRef)];
      for (const ref of refs) if (ref?.path) collect(ref.path, false, true);
    }
  }
  const entries = [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  // 用户在等待验收期间可能切换了分支。允许同一分支上其他交付正常推进，不跨分支重放。
  const state = JSON.stringify([start.branch, start.head, work.projectId, work.workItemId, work.stageId, work.stack,
    work.implementationPackageRef, entries]);
  return { state, entries, start, isolated: [...isolated].sort() };
}

/** 验证开始时冻结交付范围与内容，等待确认期间发生修改就不把新内容当作已验收版本提交。 */
export function gitDeliveryBasis(repo, workItem, work, pack) {
  try {
    if (!hasRepository(repo)) return {};
    const { state, entries } = deliverySnapshot(repo, workItem, work, pack);
    const present = entries.filter(entry => entry.content).map(entry => entry.path);
    return { gitDeliveryState: state, gitDeliveryIndex: freezeStageIndex(repo, present) };
  } catch (error) {
    // Git 不参加工程通过判定。只记录无法冻结的原因，不为不确定版本补造依据。
    return { gitDeliveryError: error.message };
  }
}

/** 在验收事务落盘后提交。同一入口也用于显式重试，绝不通过重新签署或重新验收修复 Git 问题。 */
export function commitVerifiedStage(repo, workItem, work, pack) {
  try {
    if (!hasRepository(repo)) return { status: 'skipped', reason: '项目根目录没有 Git 仓库，未自动初始化' };
    const validated = work.transitionHistory.findLast(event => event.to === 'VALIDATING' && event.from === 'IMPLEMENTING');
    const passed = work.transitionHistory.findLast(event => event.to === 'PASSED' && event.from === 'VALIDATING');
    if (!validated || !passed || validated.revision >= passed.revision) throw new WorkflowError('缺少本次验收的 Git 交付范围');
    // 验证时无法冻结的版本，在重试时也不能通过重新扫描工作树补签。
    if (!validated.gitDeliveryState || !validated.gitDeliveryIndex) {
      return { status: 'skipped', reason: validated.gitDeliveryError ?? '验收时没有可用的 Git 交付基线' };
    }
    /** 暂存前后都核对同一版本，重试也不接纳后来新增的文件。 */
    function verify() {
      const snapshot = deliverySnapshot(repo, workItem, work, pack);
      if (snapshot.state !== validated.gitDeliveryState) throw new WorkflowError('交付内容与验证时不一致，未提交后续改动');
      return snapshot;
    }
    const { entries, start, isolated } = verify();
    const paths = entries.map(entry => entry.path);
    if (!paths.length) return isolated.length ? { status: 'skipped', reason: '交付路径已有改动或归属不明', isolated }
      : { status: 'unchanged', count: 0 };
    const stage = STAGES.indexOf(work.stageId) + 1;
    const message = '阶段 ' + stage + ' ' + STAGE_LABELS[work.stageId] + ' · ' + work.workItemId + '（第 ' + passed.revision + ' 轮验收）';
    const result = commitStageFiles(repo, paths, message, verify, validated.gitDeliveryIndex, start);
    if (isolated.length) result.isolated = [...isolated, ...(result.isolated ?? [])].sort();
    return result;
  } catch (error) {
    return { status: 'failed', reason: error.message, retry: 'git-commit' };
  }
}
