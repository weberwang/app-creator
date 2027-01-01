import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, lstatSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { WorkflowError } from './io.mjs';

/** 仅在指定项目的工作区执行 Git。清除可能重定向仓库、索引或路径匹配方式的父进程参数。 */
function gitClient(repo, index) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX|NAMESPACE|.*PATHSPECS|CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS))$/i.test(key)) delete env[key];
  }
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_OPTIONAL_LOCKS: '0' });
  if (index) env.GIT_INDEX_FILE = index;
  /** 输入文件名走 NUL 分隔或参数数组，绝不交给命令行解释器。 */
  return function git(args, input) {
    const result = spawnSync('git', args, { cwd: repo, env, input, windowsHide: true,
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 60000 });
    if (result.error || result.status !== 0) {
      const reason = (result.error?.code ?? result.stderr?.trim() ?? '').slice(0, 500);
      throw new WorkflowError('Git ' + args[0] + ' 失败。' + reason);
    }
    return result.stdout;
  };
}

/** 批量查询仅限本次明确交付的路径，避免 Windows 参数长度上限和全仓未跟踪文件扫描。 */
function queryPaths(git, args, paths) {
  const records = [];
  let batch = [], size = 0;
  /** 以 NUL 切分，保留文件名中的空格、引号与非 ASCII 字符。 */
  function flush() {
    if (!batch.length) return;
    records.push(...git([...args, '--', ...batch]).split('\0').filter(Boolean));
    batch = [];
    size = 0;
  }
  for (const path of paths) {
    if (size + path.length > 12000) flush();
    batch.push(path);
    size += path.length + 3;
  }
  flush();
  return records;
}

/** 在验证和提交两个时点核对同一分支，游离 HEAD 不创建孤立提交。 */
export function stageGitBranch(repo) {
  const branch = gitClient(repo)(['symbolic-ref', '--quiet', 'HEAD']).trimEnd();
  if (!branch.startsWith('refs/heads/')) throw new WorkflowError('当前未检出本地分支');
  return branch;
}

/** 读写私有索引前确认仓库根，绝不在上级仓库中留下本项目的数据。 */
function gitDirectory(repo, git) {
  const root = git(['rev-parse', '--show-toplevel']).trimEnd();
  if (relative(realpathSync(repo), realpathSync(root))) throw new WorkflowError('项目根目录与 Git 仓库不一致');
  return git(['rev-parse', '--absolute-git-dir']).trimEnd();
}

/** 在 Git 私有目录留存本轮交付的小型索引。工作项只记录随机目录名，重试仍可复核。 */
export function freezeStageIndex(repo, paths) {
  const git = gitClient(repo);
  const dir = mkdtempSync(join(gitDirectory(repo, git), 'workshop-delivery-'));
  try {
    const isolated = gitClient(repo, join(dir, 'index'));
    isolated(['read-tree', '--empty']);
    // 仅借用跟踪关系，重新从工作区读取内容。已跟踪的文件即使后来被忽略也按 Git 规则保留。
    const tracked = queryPaths(git, ['ls-files', '--stage', '-z'], paths);
    if (tracked.length) isolated(['update-index', '-z', '--index-info'], tracked.join('\0') + '\0');
    const ignored = new Set(queryPaths(git, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], paths));
    const included = paths.filter(path => !ignored.has(path));
    if (included.length) isolated(['add', '--pathspec-from-file=-', '--pathspec-file-nul'], included.join('\0') + '\0');
    return basename(dir);
  } catch (error) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    throw error;
  }
}

/** 让 Git 比较实际待提交条目和验收索引，避免文件时间戳、换行转换或其他路径的提交干扰判断。 */
function verifyStageIndex(repo, dir, name, candidate, paths) {
  if (typeof name !== 'string' || !/^workshop-delivery-[a-zA-Z0-9]{6}$/.test(name)) throw new WorkflowError('Git 交付索引名称无效');
  const folder = join(dir, name);
  const index = join(folder, 'index');
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() || !lstatSync(index, { throwIfNoEntry: false })?.isFile()) {
    throw new WorkflowError('本次验收的 Git 交付索引缺失');
  }
  const tree = gitClient(repo, index)(['write-tree']).trim();
  if (queryPaths(candidate, ['diff', '--cached', '--no-renames', '--name-only', '-z', tree], paths).length) {
    throw new WorkflowError('交付内容与验证时不一致，未提交后续改动');
  }
}

/** 不隐式进入父仓库或未结束的合并流程，避免把其他操作当作本次交付。 */
function repository(repo, git) {
  const dir = gitDirectory(repo, git);
  const branch = stageGitBranch(repo);
  for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START']) {
    if (existsSync(join(dir, marker))) throw new WorkflowError('Git 正在执行其他操作，请先处理 ' + marker);
  }
  if (git(['ls-files', '-u', '-z'])) throw new WorkflowError('Git 索引包含未解决的冲突');
  return { dir, branch };
}

/** 保存暂存、工作树和未跟踪路径的原始双列状态，禁用重命名折叠，以便同时保护两端。 */
export function readGitStart(repo, paths) {
  const git = gitClient(repo);
  const { branch } = repository(repo, git);
  const head = git(['rev-parse', '--revs-only', 'HEAD']).trim();
  const args = ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignored=matching'];
  const changes = paths ? queryPaths(git, args, paths) : git(args).split('\0').filter(Boolean);
  if (branch !== stageGitBranch(repo) || head !== git(['rev-parse', '--revs-only', 'HEAD']).trim()) {
    throw new WorkflowError('采集实施起点时 Git 分支或提交已变化');
  }
  return { branch, head, changes };
}

/** 按本机路径语义匹配字面文件名，不能把用户文件名中的星号当作通配指令。 */
function gitPathKey(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

/** 缺少起点、分支已切换或基线格式异常时，不接受当前工作树作为替代。 */
export function initialGitConflict(repo, start) {
  if (!start || typeof start.head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})?$/.test(start.head)
    || !Array.isArray(start.changes) || start.changes.some(row => typeof row !== 'string' || row.length < 4 || row[2] !== ' ')) {
    throw new WorkflowError('缺少可信的 Git 实施起点');
  }
  if (stageGitBranch(repo) !== start.branch) throw new WorkflowError('当前分支与实施起点不一致');
  const dirty = new Set(start.changes.map(row => gitPathKey(row.slice(3))));
  /** Git 可能只返回被忽略目录的名称，目录内的存量文件同样不能被接管。 */
  return function conflict(path) {
    const key = gitPathKey(path);
    if (dirty.has(key)) return true;
    for (let index = key.indexOf('/'); index >= 0; index = key.indexOf('/', index + 1)) {
      if (dirty.has(key.slice(0, index + 1))) return true;
    }
    return false;
  };
}

/** 同分支允许无关提交前进，交叉修改过的交付路径不能被后来的工作区版本覆盖。 */
function changedSinceStart(git, start, head, paths) {
  if (head === start.head) return [];
  if (!head) throw new WorkflowError('实施起点之后 Git 提交已丢失');
  const args = start.head ? ['diff', '--no-renames', '--name-only', '-z', start.head, head]
    : ['ls-tree', '-r', '--name-only', '-z', head];
  return queryPaths(git, args, paths);
}

/** 撤回和重做也保护用户暂存区。只读取相关路径，不将工程内其他变化视为冲突。 */
export function gitRecoveryConflicts(repo, start, paths) {
  const initial = initialGitConflict(repo, start);
  const git = gitClient(repo);
  const { branch } = repository(repo, git);
  if (branch !== start.branch) throw new WorkflowError('恢复期间 Git 分支已变化');
  const head = git(['rev-parse', '--revs-only', 'HEAD']).trim();
  const staged = queryPaths(git, ['diff', '--cached', '--no-renames', '--name-only', '-z'], paths);
  const conflicts = new Set([...staged, ...changedSinceStart(git, start, head, paths)].map(gitPathKey));
  return paths.filter(path => initial(path) || conflicts.has(gitPathKey(path)));
}

/** 只选择有实际变化的精确路径。同一文件已有暂存内容时整批停止，避免拆分用户的提交。 */
function changedPaths(git, paths) {
  const scope = new Set(paths);
  const selected = [], ignored = [];
  const rows = queryPaths(git, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignored=traditional'], paths);
  for (const row of rows) {
    const path = row.slice(3);
    // 正式资源也可能被项目的宽泛规则误忽略。报告缺项而不修改忽略规则或强制入库。
    if (row.startsWith('!! ')) { ignored.push(path); continue; }
    if (!scope.has(path)) throw new WorkflowError('Git 返回的路径与验收范围不一致：' + path);
    if (row.startsWith('?? ') || row.startsWith(' M ') || row.startsWith(' D ')) selected.push(path);
    else throw new WorkflowError('交付文件已有暂存内容或特殊状态，请先处理：' + path);
  }
  return { selected, ignored };
}

/** 将隔离索引的确定条目合并进用户索引副本，不重读工作树，不改变用户在其他文件上的暂存选区。 */
function prepareIndex(repo, git, staged, paths, index, lock) {
  const original = lstatSync(index, { throwIfNoEntry: false });
  if (original && !original.isFile()) throw new WorkflowError('Git 索引不是普通文件');
  if (original) copyFileSync(index, lock);
  else copyFileSync(staged, lock);
  if (!original) return;
  const entries = queryPaths(git, ['ls-files', '--stage', '-z'], paths);
  const byPath = new Map(entries.map(row => [row.slice(row.indexOf('\t') + 1), row]));
  const zero = '0'.repeat(git(['hash-object', '--stdin'], '').trim().length);
  const updates = paths.map(path => byPath.get(path) ?? '0 ' + zero + '\t' + path);
  gitClient(repo, lock)(['update-index', '-z', '--index-info'], updates.join('\0') + '\0');
}

/** 用独立索引从 HEAD 构造本次提交。Git 拒绝提交时直接丢弃副本，原索引及工作文件均不回滚。 */
export function commitStageFiles(repo, paths, message, verify, deliveryIndex, start) {
  const git = gitClient(repo);
  const { dir, branch } = repository(repo, git);
  const index = join(dir, 'index');
  const lock = index + '.lock';
  // 与普通 Git 客户端共用排他锁。未取得锁时绝不删除已有锁。
  closeSync(openSync(lock, 'wx', 0o600));
  let temporary, committed = false;
  try {
    const { selected, ignored } = changedPaths(git, paths);
    const result = { status: 'unchanged', count: 0, ...(ignored.length && { ignored }) };
    if (!selected.length) {
      // 被改回 HEAD 的文件也可能不同于验收版本，不能仅凭工作区干净就报告重试成功。
      if (deliveryIndex) verifyStageIndex(repo, dir, deliveryIndex, git, paths);
      return result;
    }
    const head = git(['rev-parse', '--revs-only', 'HEAD']).trim();
    // 重试已提交的验收版本时不重写干净路径。其余路径只隔离本轮内发生交叉提交的部分。
    const overlap = new Set(start ? changedSinceStart(git, start, head, selected).map(gitPathKey) : []);
    const included = selected.filter(path => !overlap.has(gitPathKey(path)));
    if (overlap.size) result.isolated = selected.filter(path => overlap.has(gitPathKey(path)));
    const verified = paths.filter(path => !overlap.has(gitPathKey(path)));
    if (!included.length) {
      if (deliveryIndex) verifyStageIndex(repo, dir, deliveryIndex, git, verified);
      return { ...result, status: 'skipped', reason: '实施期间交付路径已有其他提交，请核对归属' };
    }
    temporary = mkdtempSync(join(dir, 'workshop-stage-'));
    const staged = join(temporary, 'index');
    const isolated = gitClient(repo, staged);
    isolated(['read-tree', head || '--empty']);
    isolated(['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], included.join('\0') + '\0');
    if (deliveryIndex) verifyStageIndex(repo, dir, deliveryIndex, isolated, verified);
    const changed = isolated(['diff', '--cached', '--no-renames', '--name-only', '-z']).split('\0').filter(Boolean);
    if (!changed.length) return result;
    const allowed = new Set(included);
    if (changed.some(path => !allowed.has(path))) throw new WorkflowError('Git 待提交内容超出本阶段交付范围');
    prepareIndex(repo, isolated, staged, changed, index, lock);
    verify();
    // 在更新分支前复核起点。提交遵守仓库的身份、签名策略和本地钩子。
    if (stageGitBranch(repo) !== branch || git(['rev-parse', '--revs-only', 'HEAD']).trim() !== head) {
      throw new WorkflowError('Git 分支或基线已变化，请重新核对');
    }
    isolated(['commit', '--quiet', '-m', message]);
    committed = true;
    result.status = 'committed';
    result.count = changed.length;
    try {
      renameSync(lock, index);
      result.commit = git(['rev-parse', '--verify', 'HEAD']).trim();
    } catch (error) {
      // HEAD 已更新，不能再报告提交失败并要求重试。索引替换失败时保留准备好的锁文件供恢复。
      result.warning = 'Git 已提交，请核对 HEAD、索引及 index.lock，不要重复提交。' + error.message;
    }
    return result;
  } finally {
    if (!committed) unlinkSync(lock);
    if (temporary) {
      // 已提交后即使临时文件正被扫描，也不应让清理错误覆盖实际提交结果。
      try { rmSync(temporary, { recursive: true, force: true, maxRetries: 2 }); }
      catch (error) { if (!committed) throw error; }
    }
  }
}
