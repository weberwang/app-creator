import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, lstatSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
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

/** 不隐式进入父仓库或未结束的合并流程，避免把其他操作当作本次交付。 */
function repository(repo, git) {
  const root = git(['rev-parse', '--show-toplevel']).trimEnd();
  if (relative(realpathSync(repo), realpathSync(root))) throw new WorkflowError('项目根目录与 Git 仓库不一致');
  const dir = git(['rev-parse', '--absolute-git-dir']).trimEnd();
  const branch = stageGitBranch(repo);
  for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START']) {
    if (existsSync(join(dir, marker))) throw new WorkflowError('Git 正在执行其他操作，请先处理 ' + marker);
  }
  if (git(['ls-files', '-u', '-z'])) throw new WorkflowError('Git 索引包含未解决的冲突');
  return { dir, branch };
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
export function commitStageFiles(repo, paths, message, verify) {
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
    if (!selected.length) return result;
    const head = git(['rev-parse', '--revs-only', 'HEAD']).trim();
    temporary = mkdtempSync(join(dir, 'workshop-stage-'));
    const staged = join(temporary, 'index');
    const isolated = gitClient(repo, staged);
    isolated(['read-tree', head || '--empty']);
    isolated(['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], selected.join('\0') + '\0');
    const changed = isolated(['diff', '--cached', '--no-renames', '--name-only', '-z']).split('\0').filter(Boolean);
    if (!changed.length) return result;
    const allowed = new Set(selected);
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
