import { lstatSync, watch } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './io.mjs';
import { workshopReviewTargets, workshopStageFiles } from './workshop-stage-files.mjs';

/** Windows 可能按磁盘上的原始大小写报告目录名。 */
function sameName(left, right) {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** 只订阅指定目录及其祖先。父目录的重命名事件负责补挂新建或被替换的目录。 */
export function watchWorkshopFiles(root, targets, onChange) {
  const watchers = [];
  let closed = false, pending, rebuild = false;

  /** 同一次原子替换可能报告多次删除、创建和修改，事件到达后才安排一次处理。 */
  function schedule(rebind) {
    if (closed) return;
    rebuild ||= rebind;
    if (pending) return;
    pending = setTimeout(() => {
      pending = undefined;
      if (rebuild) {
        rebuild = false;
        bind();
      }
      onChange();
    }, 40);
    pending.unref();
  }

  /** 先挂父级再检查子级，不跟随目录联接，也不递归监听整个工程。 */
  function bind() {
    for (const watcher of watchers.splice(0)) watcher.close();
    const paths = new Map();
    for (const { directories, matches, rebind } of targets) {
      let path = root;
      for (const name of [...directories, null]) {
        let entry = paths.get(path);
        if (!entry) {
          entry = { folders: new Set(), filters: [] };
          try {
            if (!lstatSync(path).isDirectory()) break;
            const watcher = watch(path, { persistent: false }, (event, file) => {
              if (!file) return schedule(true);
              if (event === 'rename' && [...entry.folders].some((dir) => sameName(dir, file))) schedule(true);
              else {
                const filter = entry.filters.find(({ matches }) => matches(file));
                if (filter) schedule(filter.rebind);
              }
            });
            watcher.on('error', () => schedule(true));
            watchers.push(watcher);
            paths.set(path, entry);
          } catch {
            // 缺少目录时由已订阅的父级唤醒，不能反复探测不可读路径。
            break;
          }
        }
        if (name === null) entry.filters.push({ matches, rebind });
        else {
          entry.folders.add(name);
          path = join(path, name);
        }
      }
    }
  }

  bind();
  /** 关闭原卡后，尚未合并完成的事件也不得再触发刷新。 */
  return function close() {
    closed = true;
    clearTimeout(pending);
    for (const watcher of watchers.splice(0)) watcher.close();
  };
}

/** 先订阅工作项，再从当前工作项读取精确的审阅路径；工作项换轮时重新绑定。 */
export function watchWorkshopStages(dashboard, onChange) {
  const root = dashboard.project.path;
  const selected = dashboard.selection === 'selected' ? repoPath(root, dashboard.current.path, '工作项路径').relative : null;

  /** 每次重挂均按最新轮次构造目标，长驻侧栏也能追踪新增工作项的后续送审。 */
  function* targets() {
    yield { directories: ['.workflow-control', 'work-items'], rebind: true,
      matches: (file) => !file.startsWith('.') && file.endsWith('.json') };
    if (selected) {
      const directories = selected.split('/');
      const name = directories.pop();
      yield { directories, matches: (file) => sameName(file, name), rebind: true };
    }
    yield* workshopReviewTargets(root, workshopStageFiles(root, selected));
  }
  return watchWorkshopFiles(root, { [Symbol.iterator]: targets }, onChange);
}
