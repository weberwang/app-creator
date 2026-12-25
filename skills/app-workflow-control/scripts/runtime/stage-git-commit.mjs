import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { STAGES, STAGE_LABELS } from './constants.mjs';
import { collectReservedWorkPaths } from './artifacts.mjs';
import { fileIdentityKey, pathMatch, readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { loadProfile } from './validation.mjs';
import { commitStageFiles, stageGitBranch } from './stage-git-index.mjs';

/** 正式工程的根目录来自技术栈。文档、控制记录、预览以及本机凭据即使被列成交付也不进入 Git。 */
const excludedDirectory = /(?:^|\/)(?:\.git|\.agents|\.workflow-control|\.?workflows?|\.codex|\.github|rtk|docs?|evidence|artifacts|node_modules|\.dart_tool|\.gradle|\.cache|build|dist|coverage|output\/(?:intermediate|candidates|reviews|validation))(?:\/|$)/i;
const excludedFile = /(?:^|\/)(?:agents\.md|\.gitignore|\.gitattributes|.*\.(?:md|mdx|rst|log|apk|aab|ipa))$/i;
const privateFile = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.yarnrc\.yml|(?:local|key|keystore)\.properties|project\.private\.config\.json|(?:credentials|secrets?|service[-_]?account)(?:[._-].*)?|id_(?:rsa|ed25519|ecdsa|dsa)|.*\.(?:pem|p12|pfx|jks|keystore|key|mobileprovision))$/i;

/** 只检查项目本身，不扫描或初始化上级仓库。 */
function hasRepository(repo) {
  const marker = lstatSync(join(repo, '.git'), { throwIfNoEntry: false });
  return Boolean(marker && (marker.isDirectory() || marker.isFile()));
}

/** 大型模型和图片按块计算摘要，包含可执行位。拒绝链接和嵌套仓库，不借路径别名扩大范围。 */
function identity(repo, path, deleted) {
  const { absolute } = repoPath(repo, path);
  for (let dir = dirname(absolute); dir !== resolve(repo); dir = dirname(dir)) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()
      || lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) throw new WorkflowError('不能自动提交链接或嵌套仓库：' + path);
  }
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (deleted && !stat) return null;
  if (deleted || !stat?.isFile()) throw new WorkflowError('交付文件状态已变化：' + path);
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(Math.min(256 * 1024, stat.size || 1));
  const fd = openSync(absolute, 'r');
  try {
    let size;
    while ((size = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, size));
  } finally { closeSync(fd); }
  return { sha256: hash.digest('hex'), executable: Boolean(stat.mode & 0o100) };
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
  /** 不接受目录通配声明。只有通过工程校验且属于运行根的确切文件才有资格。 */
  return function eligible(path) {
    if (excludedDirectory.test(path) || excludedFile.test(path) || privateFile.test(path) || /[\0-\x1f]/.test(path)) return false;
    const key = fileIdentityKey(repo, path);
    return !reserved.has(key) && !evidence.some(root => pathMatch(key, root))
      && roots.some(root => pathMatch(path, root)) && work.allowedPaths.some(root => pathMatch(path, root))
      && !work.forbiddenPaths.some(root => pathMatch(path, root));
  };
}

/** 执行结果以最终交付为准。V2 文件仅补入仍与冻结摘要一致的生产源和正式美术资源。 */
function deliverySnapshot(repo, workItem, work, pack) {
  const eligible = deliveryFilter(repo, workItem, work, pack);
  const files = new Map();
  /** 不将同路径的旧分组摘要覆盖在本轮实际实现上，删除也以验收结果为准。 */
  function collect(value, deleted, frozen) {
    const path = repoPath(repo, value).relative;
    if (!eligible(path)) return;
    const key = fileIdentityKey(repo, path);
    if (frozen && files.has(key)) return;
    const content = identity(repo, path, deleted);
    if (frozen && content.sha256 !== frozen) throw new WorkflowError('生产资源与冻结版本不符：' + path);
    files.set(key, { path, content });
  }
  for (const unit of pack.executionUnits) {
    const result = readJson(repo, unit.resultPath, '已验收执行单元');
    if (result.status !== 'PASS' || result.workItemId !== work.workItemId || result.unitId !== unit.unitId) {
      throw new WorkflowError('执行结果与通过的单元不符');
    }
    for (const path of result.files) collect(path, false);
    for (const path of result.deletedFiles ?? []) collect(path, true);
  }
  if (work.productionGroupsRef) {
    const groups = readJson(repo, productionIdentity(repo, work.productionGroupsRef, '生产分组'));
    for (const group of groups.groups) {
      const refs = [group.sourceRef, ...(group.art ?? []).filter(item => item.kind === 'asset').map(item => item.assetRef)];
      for (const ref of refs) if (ref?.sha256) collect(ref.path, false, ref.sha256);
    }
  }
  const entries = [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  // 用户在等待验收期间可能切换了分支。允许同一分支上其他交付正常推进，不跨分支重放。
  const hash = createHash('sha256').update(JSON.stringify([stageGitBranch(repo), work.projectId, work.workItemId, work.stageId, work.stack,
    work.implementationPackageRef, entries])).digest('hex');
  return { hash, paths: entries.map(entry => entry.path) };
}

/** 验证开始时冻结交付范围与内容摘要，等待确认期间发生修改就不把新内容当作已验收版本提交。 */
export function gitDeliveryBasis(repo, workItem, work, pack) {
  try {
    if (!hasRepository(repo)) return {};
    return { gitDeliveryHash: deliverySnapshot(repo, workItem, work, pack).hash };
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
    if (!validated?.gitDeliveryHash || !passed || validated.revision >= passed.revision) {
      throw new WorkflowError(validated?.gitDeliveryError ?? '缺少本次验收的 Git 交付摘要');
    }
    /** 暂存前后都核对同一版本，重试也不接纳后来新增的文件。 */
    function verify() {
      const snapshot = deliverySnapshot(repo, workItem, work, pack);
      if (snapshot.hash !== validated.gitDeliveryHash) throw new WorkflowError('交付内容与验证时不一致，未提交后续改动');
      return snapshot.paths;
    }
    const paths = verify();
    if (!paths.length) return { status: 'unchanged', count: 0 };
    const stage = STAGES.indexOf(work.stageId) + 1;
    const message = '阶段 ' + stage + ' ' + STAGE_LABELS[work.stageId] + ' · ' + work.workItemId + '（第 ' + passed.revision + ' 轮验收）';
    return commitStageFiles(repo, paths, message, verify);
  } catch (error) {
    return { status: 'failed', reason: error.message, retry: 'git-commit' };
  }
}
