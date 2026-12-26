import { lstatSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { historyIndexFiles, historyIndexPath, historyOwner, indexRows, rememberHistoryOwner } from './workshop-history-store.mjs';

// 只保存有界的列表投影。冷启动或逐项换版时从原索引恢复，不给只读查询增加磁盘写入。
const directories = new Map();
let cachedRows = 0;

/** 同一毫秒有多条送审时用稳定标识打破平局，未登记时间的决定排在已归档轮次之后。 */
function compare(left, right) {
  return (right.createdAt ?? '').localeCompare(left.createdAt ?? '') || left.id.localeCompare(right.id);
}

/** 只在用户回看时提供反馈、选择、变更事件及正文，分页缓存不持有这些字段。 */
function summary(row) {
  const { events, content, assets, body, signature, family, revision, qualityRef, qualityBody, initialBody,
    feedback, selectedId, draftRequest, draftRound, ...fields } = row;
  return fields;
}

/** 每次检查路径和文件身份，等长替换、删档或硬链接变更不能复用之前的数据。 */
function directory(scope, path) {
  const file = repoPath(scope.repo, path, '审阅历史').absolute;
  const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1n)) throw new WorkflowError('审阅历史文件无效');
  const version = stat && [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(':');
  let entry = directories.get(file);
  if (entry) {
    directories.delete(file);
    cachedRows -= entry.size;
  }
  if (!entry || entry.version !== version) {
    const rows = stat ? indexRows(scope, path) : [];
    const current = [], closed = [];
    for (const row of rows) (row.current ? current : closed).push(summary(row));
    entry = { current, closed: closed.sort(compare), size: rows.length, version, filters: new Map() };
  }
  directories.set(file, entry);
  cachedRows += entry.size;
  while (directories.size > 1024 || cachedRows > 50000) {
    const oldest = directories.keys().next().value;
    cachedRows -= directories.get(oldest).size;
    directories.delete(oldest);
  }
  return entry;
}

/** 详情和附件按归属直接定位。仅在冷启动或归属已过期时逐个恢复未知索引，找到即停。 */
export function locateHistory(scope, id) {
  const owner = historyOwner(scope, id);
  const preferred = owner ?? historyIndexPath(scope);
  const rows = indexRows(scope, preferred);
  const row = rows.find(item => item.id === id);
  // 未归档的只读标识同样绑定具体工作项，索引中没有该行时仅回查该项的真实活动决定。
  if (row || owner) return { path: preferred, row, rows };
  for (const path of historyIndexFiles(scope)) {
    if (path === preferred) continue;
    const entry = directory(scope, path);
    if (!entry.current.some(row => row.id === id) && !entry.closed.some(row => row.id === id)) continue;
    const rows = indexRows(scope, path);
    const row = rows.find(item => item.id === id);
    if (row) return { path, row, rows };
  }
  return {};
}

/** 先按具体模块和阶段排除无关索引，已移除工作项的归档仍可在项目历史中检索。 */
export function historySources(scope, items, filter) {
  const sources = new Map(historyIndexFiles(scope).map(path => [path, undefined]));
  for (const item of items) {
    const path = historyIndexPath(scope, item);
    if ((filter.workItemId && item.id !== filter.workItemId)
      || (filter.visualStage && item.stageId !== 'scene-production')
      || (filter.stageId && !item.stages.includes(filter.stageId))) sources.delete(path);
    else sources.set(path, item);
  }
  return sources;
}

/** 行级复核也用于已删除工作项、独立实体和跨阶段的项目工作项。 */
function matches(row, { stageId, status, workItemId, visualStage }) {
  return (!stageId || row.stageId === stageId) && (!status || row.status === status)
    && (!workItemId || row.workItemId === workItemId) && (!visualStage || row.visualStage === visualStage);
}

/** 已结束的轮次不会再受活动来源影响，按索引版本保留少量常用筛选结果。 */
function closedRows(entry, filter) {
  const { stageId, status, workItemId, visualStage } = filter;
  if (!stageId && !status && !workItemId && !visualStage) return entry.closed;
  const key = JSON.stringify([stageId, status, workItemId, visualStage]);
  if (!entry.filters.has(key)) {
    entry.filters.set(key, entry.closed.filter(row => matches(row, filter)));
    if (entry.filters.size > 8) entry.filters.delete(entry.filters.keys().next().value);
  }
  return entry.filters.get(key);
}

/** 以各索引的游标归并有序记录，只生成目标页。单一索引可直接跳到偏移量。 */
function page(runs, offset, limit) {
  const total = runs.reduce((sum, run) => sum + run.rows.length, 0);
  const records = [];
  if (offset >= total) return { total, records };
  // 堆顶是下一条记录，每个工作项只需要保留当前游标。
  const heap = runs.map(run => ({ run, cursor: 0 }));
  /** 取走堆顶后恢复各索引下一条记录的先后关系。 */
  function sink(index) {
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1;
      if (child + 1 < heap.length && order(heap[child + 1], heap[child]) < 0) child += 1;
      if (order(heap[index], heap[child]) <= 0) break;
      [heap[index], heap[child]] = [heap[child], heap[index]];
      index = child;
    }
  }
  /** 各路游标共用与单份索引一致的排序。 */
  function order(a, b) {
    return compare(a.run.rows[a.cursor], b.run.rows[b.cursor]);
  }
  for (let index = Math.floor(heap.length / 2) - 1; index >= 0; index -= 1) sink(index);
  while (heap.length && records.length < limit) {
    const head = heap[0];
    if (heap.length === 1) {
      const start = head.cursor + offset;
      for (const row of head.run.rows.slice(start, start + limit - records.length)) records.push({ row, run: head.run });
      break;
    }
    if (offset) offset -= 1;
    else records.push({ row: head.run.rows[head.cursor], run: head.run });
    if (++head.cursor === head.run.rows.length) heap[0] = heap.pop();
    sink(0);
  }
  return { total, records };
}

/** 归档按版本分页，仍生效的决定须单独检查材料，避免把旧来源误标为有效。 */
export function historyPage(scope, sources, filter, readActive) {
  const runs = [];
  for (const [path, item] of sources) {
    const entry = directory(scope, path);
    const rows = closedRows(entry, filter);
    if (rows.length) runs.push({ path, rows });
    if (filter.status === 'RESET' || filter.status === 'SUPERSEDED') continue;
    const run = { path, rows: entry.current };
    if (item) {
      // 这里只缓存活动记录的存在与顺序。状态筛选要求先复核全部候选，普通分页只复核本页命中的工作项。
      const stamp = item.changeStamp;
      /** 用实际活动决定覆盖同一轮次的展示状态，并补回缺少独立快照的记录。 */
      run.refresh = () => {
        const active = readActive(item, entry.current);
        const rows = active.map(summary).sort(compare);
        if (stamp) entry.active = { stamp, rows };
        run.refresh = undefined;
        return rows;
      };
      run.rows = !filter.status && stamp && entry.active?.stamp === stamp ? entry.active.rows : run.refresh();
    } else run.rows = [...run.rows].sort(compare);
    run.rows = run.rows.filter(row => matches(row, filter));
    if (run.rows.length) runs.push(run);
  }
  // 重新核验可能发现活动决定已消失，重新归并受影响的游标，已复核的工作项不会重复读取。
  let result = page(runs, filter.offset, filter.limit);
  while (result.records.some(({ run }) => run.refresh)) {
    for (const { run } of result.records) {
      if (run.refresh) run.rows = run.refresh().filter(row => matches(row, filter));
    }
    result = page(runs.filter(run => run.rows.length), filter.offset, filter.limit);
  }
  const records = result.records.map(({ row, run }) => {
    rememberHistoryOwner(scope, run.path, [row]);
    return structuredClone(row);
  });
  return { total: result.total, records };
}
