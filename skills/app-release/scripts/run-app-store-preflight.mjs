import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { atomicWriteJson, repoPath } from '../../app-workflow-control/scripts/runtime/io.mjs';
import { scanAppStoreProject } from './app-store-preflight/scan.mjs';

const tool = { name: 'app-store-preflight', version: '1.0.0' };

/** 核对扫描参数，并将可选的原生导出目录限制在项目内。 */
function inputs([root, requestId, option, subdirectory, ...rest]) {
  if (!root || !isAbsolute(root) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(requestId ?? '') ||
      (option !== undefined && (option !== '--source' || !subdirectory)) || rest.length) {
    throw new Error('用法：node run-app-store-preflight.mjs <项目绝对路径> <请求 ID> [--source <项目内相对目录>]');
  }
  const target = subdirectory ? repoPath(root, subdirectory, '预检输入目录') : { absolute: root, relative: '.' };
  if (!lstatSync(target.absolute, { throwIfNoEntry: false })?.isDirectory()) throw new Error('预检输入必须是实际项目目录');
  return { root, requestId, target };
}

/** 以请求 ID 为文件名保存报告，只向调用端输出回填所需的信息。 */
async function main() {
  const { root, requestId, target } = inputs(process.argv.slice(2));
  const report = scanAppStoreProject(target.absolute);
  const result = { schemaVersion: '1.0', requestId, tool, source: target.relative, ...report };
  const evidencePath = await atomicWriteJson(root, `.workflow-control/platform-release/preflight/${requestId}.json`, result);
  console.log(JSON.stringify({ evidencePath, summary: result.summary, stacks: result.stacks, filesScanned: result.filesScanned }));
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
