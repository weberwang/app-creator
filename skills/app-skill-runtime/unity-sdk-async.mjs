import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unitySourceOutput } from './unity-source-output.mjs';

/** 为 Unity 源码安装器统一声明经过核对的 UPM 依赖。 */
export const unitySdkAsyncPackage = Object.freeze({
  id: 'com.cysharp.unitask',
  source: 'https://github.com/Cysharp/UniTask.git?path=src/UniTask/Assets/Plugins/UniTask#2.5.11',
});

/** Unity 工程由包管理器解析依赖，源码安装器在复制前检查项目声明。 */
export function requireUnitySdkAsyncPackage(project, dryRun) {
  const manifest = join(project, 'Packages', 'manifest.json');
  if (dryRun || !existsSync(manifest)) return;
  const lock = join(project, 'Packages', 'packages-lock.json');
  const declared = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, '')).dependencies;
  if (declared?.[unitySdkAsyncPackage.id]) return;
  const resolved = existsSync(lock) && JSON.parse(readFileSync(lock, 'utf8').replace(/^\uFEFF/, '')).dependencies;
  const embedded = join(project, 'Packages', unitySdkAsyncPackage.id, 'package.json');
  if (resolved?.[unitySdkAsyncPackage.id]?.depth > 0 || existsSync(embedded)) return;
  throw new Error(`请先用 Unity Package Manager 安装 ${unitySdkAsyncPackage.id}：${unitySdkAsyncPackage.source}`);
}

/** 移动、渠道和 TapTap 广告共用一份源码，沿用现有的程序集边界检查。 */
export function unitySdkAsyncSource(projectRoot, destination) {
  const name = 'UnitySdkAsync.cs';
  const source = fileURLToPath(new URL(`./unity/${name}`, import.meta.url));
  const output = unitySourceOutput({ projectRoot, source, name, output: join(destination, name), sharedDirectory: 'Assets/Scripts/Foundation/Sdks' });
  return { name, source, output };
}
