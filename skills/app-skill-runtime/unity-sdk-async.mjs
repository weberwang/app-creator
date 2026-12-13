import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unitySourceOutput } from './unity-source-output.mjs';

/** 为 Unity 源码安装器统一声明经过核对的 UPM 依赖。 */
export const unitySdkAsyncPackage = Object.freeze({
  id: 'com.cysharp.unitask',
  source: 'https://github.com/Cysharp/UniTask.git?path=src/UniTask/Assets/Plugins/UniTask#2.5.11',
});

/** 只读项目内的包信息，兼容 Unity 或编辑器写入的 UTF-8 BOM。 */
function readPackageJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/** 区分必备包缺失、仅声明与已有解析证据。静态结果不代表使用方已编译通过。 */
export function inspectUniTask(project) {
  const { id, source } = unitySdkAsyncPackage;
  const packages = join(project, 'Packages');
  const manifest = join(packages, 'manifest.json');
  const lock = join(packages, 'packages-lock.json');
  const embedded = join(packages, id, 'package.json');
  const local = join(project, 'Assets', 'Plugins', 'UniTask');
  try {
    if (existsSync(embedded)) {
      const pkg = readPackageJson(embedded);
      if (pkg.name !== id || !pkg.version) return { status: 'UNVERIFIED', warning: '请核实必备依赖 UniTask 嵌入包的名称与版本。' };
      return { status: 'EMBEDDED', version: pkg.version };
    }
    // 仅有残留的程序集定义不能证明本地插件源码仍在。
    const assembly = join(local, 'Runtime', 'UniTask.asmdef');
    if (existsSync(assembly) && existsSync(join(local, 'Runtime', 'UniTask.cs')) && readPackageJson(assembly).name === 'UniTask') {
      const metadata = join(local, 'package.json');
      const pkg = existsSync(metadata) && readPackageJson(metadata);
      if (pkg?.name === id && pkg.version) return { status: 'LOCAL', version: pkg.version };
      return { status: 'LOCAL', warning: '检测到 UniTask 本地源码，请核实版本和使用方程序集引用。' };
    }
    if (!existsSync(manifest)) {
      return { status: 'UNVERIFIED', warning: 'UniTask 是 Unity 必备依赖。未找到 Packages/manifest.json，请核实工程目录，创建工程后检查并补装 com.cysharp.unitask。' };
    }
    const declared = readPackageJson(manifest).dependencies?.[id];
    const locked = existsSync(lock) && readPackageJson(lock).dependencies?.[id];
    // 从清单移除后可能残留旧的直接依赖记录，只有间接依赖可以独立于清单存在。
    if (typeof locked?.version === 'string' && locked.version && (declared ? declared === locked.version : locked.depth > 0)) {
      return { status: 'RESOLVED', version: locked.version };
    }
    if (declared) return { status: 'DECLARED', warning: '必备依赖 UniTask 已声明，尚未核实对应的解析记录。请在 Unity Package Manager 确认解析成功并核对程序集引用。' };
    return { status: 'MISSING', warning: `未检测到 Unity 必备依赖 UniTask。请先用 Unity Package Manager 安装 ${id}：${source}` };
  } catch {
    return { status: 'UNVERIFIED', warning: '无法读取 UniTask 依赖信息，请检查包清单、锁文件和本地包配置后重新核实。' };
  }
}

/** 仅导出模板时无需创建 Unity 工程，实际工程复制源码前必须先引入 UniTask。 */
export function requireUnitySdkAsyncPackage(project, dryRun) {
  if (dryRun || (!existsSync(join(project, 'Packages', 'manifest.json')) && !existsSync(join(project, 'ProjectSettings', 'ProjectVersion.txt')))) return;
  const dependency = inspectUniTask(project);
  if (['MISSING', 'UNVERIFIED'].includes(dependency.status)) throw new Error(dependency.warning);
}

/** 移动、渠道和 TapTap 广告共用一份源码，沿用现有的程序集边界检查。 */
export function unitySdkAsyncSource(projectRoot, destination) {
  const name = 'UnitySdkAsync.cs';
  const source = fileURLToPath(new URL(`./unity/${name}`, import.meta.url));
  const output = unitySourceOutput({ projectRoot, source, name, output: join(destination, name), sharedDirectory: 'Assets/Scripts/Foundation/Sdks' });
  return { name, source, output };
}
