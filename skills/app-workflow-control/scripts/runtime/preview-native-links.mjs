import { createRequire } from 'node:module';
import { posix } from 'node:path';

/** 只把能从清单确认的工程相对路径交给公共检查，跳过变量、外部地址及生成目录。 */
function localPath(base, value) {
  if (typeof value !== 'string' || !value.trim() || /^(?:\/|~)|[:\\$<>*?\x00-\x1f]/.test(value)) return;
  const path = posix.join(base, value);
  if (/^\.{1,2}(?:\/|$)|(?:^|\/)(?:build|\.dart_tool|generated)(?:\/|$)/i.test(path)) return;
  return path;
}

/** 将字面量替换成索引，防止注释和示例字符串里的同形调用被识别为真实使用方。 */
function literals(text, language) {
  const strings = [];
  const pattern = language === 'luau'
    ? /(?:--)?\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g
    : language === 'cmake'
      ? /#?\[(=*)\[[\s\S]*?\]\1\]|#[^\n]*|"(?:\\.|[^"\\])*"/g
      : /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
  const code = text.replace(pattern, token => {
    if (/^['"]/.test(token)) return `"${strings.push(token.slice(1, -1)) - 1}"`;
    if (token.startsWith('[') || token.startsWith('`')) return ' ? ';
    return token.includes('\n') ? '\n' : ' ';
  });
  return { code, strings };
}

/** 资源目录以斜杠表示，交给公共层追踪目录下实际文件的增删。 */
function flutterResource(ctx, source, root, value) {
  const path = localPath(root, value);
  if (path && !/^packages\//.test(value)) ctx.reference(source, [path], 'Flutter 资源');
}

/** 延迟加载工坊的 YAML 依赖，同时记录每个 Dart 包自身的名称和资源根目录。 */
function flutterPackages(ctx) {
  const packages = new Map();
  for (const source of ctx.files) {
    if (posix.basename(source) !== 'pubspec.yaml') continue;
    const root = posix.dirname(source);
    packages.set(root, undefined);
    const text = ctx.read(source);
    if (text === undefined) continue;
    const yaml = createRequire(import.meta.url)('../../../app-skill-runtime/dependencies.cjs')('yaml');
    let doc;
    try {
      const document = yaml.parseDocument(text, { logLevel: 'silent' });
      if (document.errors.length) throw document.errors[0];
      doc = document.toJS();
    }
    catch {
      if (ctx.changed.has(source)) ctx.issue(source, 'Flutter 清单无法解析', '检查 pubspec.yaml 的缩进、引号和重复字段');
      continue;
    }
    packages.set(root, doc?.name);
    const { assets, fonts } = doc?.flutter ?? {};
    if (Array.isArray(assets)) {
      for (const asset of assets) flutterResource(ctx, source, root, asset?.path ?? asset);
    }
    if (Array.isArray(fonts)) {
      for (const family of fonts) {
        if (!Array.isArray(family?.fonts)) continue;
        for (const font of family.fonts) flutterResource(ctx, source, root, font?.asset);
      }
    }
  }
  return packages;
}

/** 只有本包的 package: 导入能可靠映射到 lib，资源键则始终相对包根。 */
function flutterLinks(ctx) {
  const packages = flutterPackages(ctx);
  const generated = /\.(?:g|freezed|mocks|gr|gen|config|chopper)\.dart$|(?:^|\/)app_localizations(?:_\w+)?\.dart$/;
  for (const source of ctx.files) {
    if (!source.endsWith('.dart') || generated.test(source)) continue;
    const dir = posix.dirname(source);
    let root = dir;
    while (root !== '.' && !packages.has(root)) root = posix.dirname(root);
    const name = packages.get(root);
    const { code, strings } = literals(ctx.read(source) ?? '', 'dart');
    for (const [, index] of code.matchAll(/\b(?:import|export|part)\s+"(\d+)"(?=\s*(?:;|as\b|deferred\b|if\b|show\b|hide\b))/g)) {
      const uri = strings[index];
      if (!uri?.endsWith('.dart') || generated.test(uri)) continue;
      const prefix = name && typeof name === 'string' ? `package:${name}/` : undefined;
      const path = prefix && uri.startsWith(prefix) ? localPath(posix.join(root, 'lib'), uri.slice(prefix.length)) : localPath(dir, uri);
      if (path) ctx.reference(source, [path], 'Dart 导入');
    }
    // 带 package 或自定义 bundle 的加载不一定使用本地资源，拼接与插值也不能据此判断缺失。
    const assets = /\b(?:Image\.asset|AssetImage|ExactAssetImage|SvgPicture\.asset|Lottie\.asset|rootBundle\.load(?:String|Buffer|StructuredData)?)\s*\(\s*"(\d+)"\s*(?:,([^()]*))?\)/g;
    for (const [, index, args] of code.matchAll(assets)) {
      if (!/\b(?:package|bundle)\s*:/.test(args)) flutterResource(ctx, source, root, strings[index]);
    }
  }
}

/** 只读取明确列出文件的构建指令，不展开变量、通配符、目录扫描或其他 CMake 命令。 */
function cmakeLinks(ctx, source, text) {
  const { code, strings } = literals(text, 'cmake');
  const commands = /\b(idf_component_register|target_add_binary_data|target_sources|add_executable|add_library)\s*\(([^()]*)\)/gi;
  for (const [, command, body] of code.matchAll(commands)) {
    const args = body.trim().split(/\s+/);
    const kind = command.toLowerCase();
    const component = kind === 'idf_component_register';
    const binary = kind === 'target_add_binary_data';
    let group = component ? '' : binary ? 'EMBED_FILES' : 'SRCS';
    for (const arg of component ? args : args.slice(1, binary ? 2 : undefined)) {
      if (component && /^[A-Z_]+$/.test(arg)) {
        group = arg;
        continue;
      }
      if (!['SRCS', 'EMBED_FILES', 'EMBED_TXTFILES'].includes(group)) continue;
      const index = /^"(\d+)"$/.exec(arg)?.[1];
      const value = index === undefined ? arg : strings[index];
      for (const file of value.split(';')) {
        if (group === 'SRCS' && !/\.(?:c|cc|cpp|cxx|s|asm|h|hpp)$/i.test(file)) continue;
        const path = localPath(posix.dirname(source), file);
        if (path) ctx.reference(source, [path], group === 'SRCS' ? 'ESP32 构建源文件' : 'ESP32 嵌入资源');
      }
    }
  }
}

/** 无明确相对前缀的头文件也可来自 SDK 或组件搜索路径，仅在本地存在或本轮删除时关联。 */
function esp32Links(ctx) {
  const known = new Set([...ctx.files, ...ctx.changed]);
  for (const source of ctx.files) {
    if (posix.basename(source) === 'CMakeLists.txt') cmakeLinks(ctx, source, ctx.read(source) ?? '');
    if (!/\.(?:c|cc|cpp|cxx|h|hpp|hh|ino|s)$/i.test(source)) continue;
    const { code, strings } = literals(ctx.read(source) ?? '', 'c');
    for (const [, index] of code.matchAll(/^\s*#\s*include\s*"(\d+)"/gm)) {
      const value = strings[index];
      const path = localPath(posix.dirname(source), value);
      if (path && (/^\.{1,2}\//.test(value) || known.has(path))) ctx.reference(source, [path], 'ESP32 头文件');
    }
  }
}

/** Rojo 的树节点可指向单文件或目录，属性值、可选路径与运行时创建的实例不作强制检查。 */
function rojoRoots(ctx) {
  const roots = new Set();
  for (const source of ctx.files) {
    if (!source.endsWith('.project.json')) continue;
    const text = ctx.read(source);
    if (text === undefined) continue;
    let tree;
    try { tree = JSON.parse(text.replace(/^\uFEFF/, ''))?.tree; }
    catch {
      if (ctx.changed.has(source)) ctx.issue(source, 'Rojo 工程文件无法解析', '检查工程 JSON 的引号、括号和逗号');
      continue;
    }
    const nodes = [tree];
    while (nodes.length) {
      const node = nodes.pop();
      if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
      const path = localPath(posix.dirname(source), node.$path)?.replace(/\/$/, '');
      if (path) {
        ctx.reference(source, [path, path + '/'], 'Rojo 映射');
        roots.add(path);
      }
      for (const [key, child] of Object.entries(node)) if (!key.startsWith('$')) nodes.push(child);
    }
  }
  return roots;
}

/** Luau 模块既可为单文件，也可由同名目录的 init 脚本实现。 */
function luauModule(ctx, source, path) {
  if (!path) return;
  const candidates = /\.luau?$/.test(path) ? [path] : [path + '.luau', path + '.lua', path + '/init.luau', path + '/init.lua'];
  ctx.reference(source, candidates, 'Luau 模块');
}

/** 只在同一 Rojo 目录映射内推导实例父子关系，跨映射的层级可能与磁盘布局完全不同。 */
function robloxLinks(ctx) {
  const roots = rojoRoots(ctx);
  for (const source of ctx.files) {
    if (!/\.luau?$/.test(source)) continue;
    const dir = posix.dirname(source);
    const { code, strings } = literals(ctx.read(source) ?? '', 'luau');
    for (const [, index] of code.matchAll(/(?<![.:])\brequire\s*\(\s*"(\d+)"\s*\)/g)) {
      const value = strings[index];
      if (/^\.{1,2}\//.test(value)) luauModule(ctx, source, localPath(dir, value));
    }
    let root = source;
    while (root !== '.' && !roots.has(root)) root = posix.dirname(root);
    if (root === '.' || root === source) continue;
    const parent = /^init(?:\.(?:server|client))?\.luau?$/.test(posix.basename(source)) ? posix.dirname(dir) : dir;
    for (const [, chain] of code.matchAll(/(?<![.:])\brequire\s*\(\s*script\.Parent((?:\.[a-zA-Z_]\w*)+)\s*\)/g)) {
      const parts = chain.slice(1).split('.');
      let base = parent;
      let offset = 0;
      while (parts[offset] === 'Parent' && base !== '.') {
        offset++;
        base = posix.dirname(base);
      }
      if (offset === parts.length || parts.includes('Parent', offset) || (base !== root && !base.startsWith(root + '/'))) continue;
      luauModule(ctx, source, posix.join(base, parts.slice(offset).join('/')));
    }
  }
}

/** 扫描现存使用方，包括目标被删除、使用方自身未变的情况；是否提示由公共层统一判断。 */
export function previewNativeLinks(ctx) {
  if (ctx.stack === 'flutter') flutterLinks(ctx);
  if (ctx.stack === 'esp32') esp32Links(ctx);
  if (ctx.stack === 'roblox') robloxLinks(ctx);
}
