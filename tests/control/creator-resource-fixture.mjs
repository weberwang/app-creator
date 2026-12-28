import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

/** 仅在测试临时目录构造序列化样本，不访问任何业务工程。 */
export function resourceProject(t) {
  const root = mkdtempSync(join(tmpdir(), 'creator-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, put: (path, data) => putResource(root, path, data) };
}

/** 写入隔离样本并记录与控制器相同的内容摘要。 */
export function putResource(root, path, data) {
  const bytes = typeof data === 'string' ? data : JSON.stringify(data);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), bytes);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** 已批准需求与决策分开冻结，生产前不依赖先写一行加载代码。 */
export function planResource(root, file, key, type = 'SpriteFrame', overrides = {}) {
  const quote = '每日活动清单提供运行时内容键，按需打开对应关卡，离开回收本章素材';
  const basis = { ...putResource(root, 'docs/requirements.md', quote), quote };
  const group = {
    id: 'daily', method: 'resources.load', need: 'runtime-path', consumer: 'assets/scripts/Entry.ts',
    serializable: false, static_cost: '随首屏常驻所有活动图集', reason: '活动服务下发资源键，首屏无法确定本轮章节',
    mechanism: '按服务返回的本地资源路径精确选择一个章节', basis,
    load_at: '打开章节时', cache: '当前场次按键缓存', release: '离开章节释放', failure: '保留上次内容并提供重试',
    entries: [{ file, key, type }], dependencies: [], ...overrides,
  };
  const ref = putResource(root, 'docs/creator-resource-plan.json', { schemaVersion: '1.0', groups: [group] });
  return { group, ref, requirements: { path: basis.path, sha256: basis.sha256 } };
}
