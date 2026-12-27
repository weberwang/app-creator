import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

/** 只观察临时项目的旁支工作项和独立方案，不记录其他文件的访问。 */
export function observeSibling({ work, plan }, record) {
  const originals = { lstatSync: fs.lstatSync, existsSync: fs.existsSync, readFileSync: fs.readFileSync };
  for (const [name, original] of Object.entries(originals)) {
    /** 版本摘要直接读取方案元数据，路径安全校验使用 bigint，不能重复计入摘要。 */
    fs[name] = function track(path, ...args) {
      if (path === work) record('work');
      if (path === plan && name === 'lstatSync' && !args[0]?.bigint && args[0]?.throwIfNoEntry === false) record('stamp');
      return original.call(this, path, ...args);
    };
  }
  syncBuiltinESMExports();
  /** 同进程调用结束后恢复内置模块，避免影响其他测试。 */
  return function restore() {
    Object.assign(fs, originals);
    syncBuiltinESMExports();
  };
}

// 仅在夹具启动的 MCP 子进程中预加载，日志与临时项目一起清理。
if (process.env.WORKSHOP_IO_PROBE) {
  const log = join(process.cwd(), 'review-io.log');
  fs.writeFileSync(log, '');
  observeSibling(JSON.parse(process.env.WORKSHOP_IO_PROBE), event => fs.appendFileSync(log, event + '\n'));
}
