/** 为独立 SDK 安装器复用 Unity Assets 中相同源码，防止重复定义同命名空间类型。 */
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** 仅检查普通资源树，不能越过链接搜索并修改其他工程。 */
function matches(directory, name) {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Unity Assets 链接使共享源码位置无法安全核实');
    const file = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...matches(file, name));
    else if (entry.isFile() && entry.name === name) result.push(file);
  }
  return result;
}

/** 内部契约不能跨程序集使用；无法证明 asmref 等价时保守要求同一边界。 */
function assemblyScope(project, file) {
  let current = dirname(resolve(project, file));
  while (current !== project) {
    if (existsSync(current)) {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error('Unity 源码目录不能包含符号链接');
      if (stat.isDirectory() && readdirSync(current).some((name) => name.endsWith('.asmdef') || name.endsWith('.asmref'))) return current;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return '';
}

/** 相同文件复用原位置，已有差异或多份定义必须先审查，不能再创建第三份。 */
export function unitySourceOutput({ projectRoot, source, name, output, sharedDirectory }) {
  const project = resolve(projectRoot);
  const assets = join(project, 'Assets');
  const hasAssets = existsSync(assets);
  if (hasAssets && (lstatSync(assets).isSymbolicLink() || !lstatSync(assets).isDirectory())) throw new Error('Unity Assets 必须是普通目录');
  const scope = assemblyScope(project, output);
  // 共享辅助源码使用同一程序集内的固定路径，避免并行安装时在各模块目录创建副本。
  const proposed = sharedDirectory ? join(scope || resolve(project, sharedDirectory), name) : output;
  if (!hasAssets) return proposed;
  const files = matches(assets, name);
  if (files.length > 1) throw new Error(`Unity 源码已重复，先消除类型冲突：${name}`);
  if (!files.length) return assemblyScope(project, proposed) === scope ? proposed : join(assets, name);
  if (!readFileSync(files[0]).equals(readFileSync(source))) throw new Error(`Unity 源码已存在且不同，先审查共享实现：${name}`);
  if (assemblyScope(project, files[0]) !== scope) throw new Error(`Unity 共享源码与实现必须处于同一程序集，请调整输出目录：${name}`);
  return relative(project, files[0]);
}
