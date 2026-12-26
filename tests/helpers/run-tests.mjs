import { spawnSync } from 'node:child_process';

// 仅在正式源码目录发现测试，避免扫描安装备份、历史验收脚本和插件构建产物。
const patterns = ['tests/**/*.test.{js,mjs,cjs}', 'skills/**/*.test.{js,mjs,cjs}'];
const args = process.argv.slice(2);
// Node 遇到首个路径后就停止解析选项。保留 npm 传入的筛选和报告参数，指定用例文件时不追加全量范围。
const explicit = args.some(arg => !arg.startsWith('-') && /\.test\.[cm]?js$/.test(arg));
const result = spawnSync(process.execPath, [
  '--test', '--test-concurrency=4', ...args, ...(explicit ? [] : patterns),
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
