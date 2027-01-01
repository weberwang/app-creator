import { createRequire } from 'node:module';
import { posix } from 'node:path';

/** 普通控制命令不启动预检，也无需安装脚本解析器。 */
const require = createRequire(import.meta.url);

/** 只处理使用脚本作为工程源码的技术栈，排除依赖缓存及编译结果。 */
const stacks = new Set(['nodejs', 'expo', 'taro', 'phaser', 'threejs', 'cocos']);
const generated = /(?:^|\/)(?:node_modules|dist|build|coverage|\.next|\.expo|\.taro|\.vite|\.cache|generated)\//u;
const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json'];
/** TypeScript 源文件可直接使用最终输出的 JavaScript 扩展名。 */
const sourceExtensions = new Map([
  ['.js', ['.ts', '.tsx']], ['.jsx', ['.tsx']], ['.mjs', ['.mts']], ['.cjs', ['.cts']],
]);
/** URL 必须带有明确资源后缀，避免把加载键或接口地址当作文件。 */
const asset = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico|ktx2?|dds|hdr|exr|tga|glb|gltf|obj|mtl|fbx|stl|dae|ply|bin|wasm|json|xml|csv|txt|fnt|woff2?|ttf|otf|mp3|ogg|wav|m4a|aac|flac|mp4|webm|glsl|vert|frag)$/iu;
const phaserMethods = new Set(['image', 'spritesheet', 'atlas', 'atlasXML', 'multiatlas', 'bitmapFont', 'audio',
  'audioSprite', 'video', 'json', 'text', 'xml', 'binary', 'tilemapTiledJSON', 'tilemapCSV', 'svg', 'glsl', 'pack']);

/** 模板字符串含插值时不推测其运行值，也不取其中的静态片段。 */
function literal(node) {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

/** 只接受静态成员名，避免将变量当成属性名。 */
function member(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression') {
    return node.computed ? literal(node.property) : node.property.name;
  }
}

/** 所有候选均为工程内的清单路径；绝对地址、别名、越界路径和生成物不参与预检。 */
function localPath(base, value) {
  if (!value || /^(?:[a-z][\w+.-]*:|\/\/|@|~|#)|[\\\0\r\n]/iu.test(value)) return;
  const path = value.split(/[?#]/u, 1)[0];
  if (!path) return;
  const target = posix.join(base, path).replace(/\/$/u, '');
  if (!/^(?:\.\.(?:\/|$)|\/)/u.test(target) && !generated.test(target)) return target;
}

/** 生成模块及目录入口的可选源路径，不加载工程解析器或执行其构建配置。 */
function moduleCandidates(path, stack, typeOnly) {
  if (path === '.') path = 'index';
  const ext = posix.extname(path);
  const candidates = [path];
  if (stack === 'expo' && /\.(?:png|jpe?g|webp|gif)$/iu.test(ext)) {
    for (const scale of [2, 3, 4]) candidates.push(path.slice(0, -ext.length) + '@' + scale + 'x' + ext);
  }
  if (asset.test(path) || /\.(?:s?css|less|sass|styl|vue)$/iu.test(path)) return candidates;
  const platforms = stack === 'expo' ? ['', '.native', '.ios', '.android', '.web'] : [''];
  const explicit = extensions.includes(ext);
  // 文件名本身可能含点，例如 ./user.service 对应 user.service.ts。
  const stems = explicit ? [path.slice(0, -ext.length)] : [path, posix.join(path, 'index')];
  const suffixes = explicit ? [ext, ...(sourceExtensions.get(ext) ?? [])] : extensions;
  for (const stem of stems) {
    for (const platform of platforms) {
      for (const suffix of suffixes) candidates.push(stem + platform + suffix);
      if (typeOnly) candidates.push(stem + platform + '.d.ts');
    }
  }
  return [...new Set(candidates)];
}

/** 只识别导入语法和明确的 CommonJS 调用，普通同名对象方法不算 require。 */
function moduleLiteral(node) {
  switch (node.type) {
    case 'ImportDeclaration': case 'ExportNamedDeclaration': case 'ExportAllDeclaration': case 'ImportExpression':
      return literal(node.source);
    case 'TSExternalModuleReference': return literal(node.expression);
    case 'TSImportType': return literal(node.argument);
    case 'CallExpression': {
      const callee = node.callee;
      if (callee.type === 'Import' || (callee.type === 'Identifier' && callee.name === 'require')
        || (member(callee) === 'resolve' && callee.object?.name === 'require')) return literal(node.arguments[0]);
    }
  }
}

/** 浏览器的静态 URL 默认指向 public 目录，工程根下直接部署的文件同样允许命中。 */
function webAsset(ctx, file, node) {
  const values = node?.type === 'ArrayExpression' ? node.elements : [node];
  for (const item of values) {
    const path = localPath('.', literal(item));
    if (!path || !asset.test(path) || /^(?:api|graphql|rpc)\//iu.test(path)) continue;
    ctx.reference(file, ['public/' + path, path], '静态资源');
  }
}

/** 只读取加载器的 URL 参数，跳过键名、回调及配置对象。 */
function gameLinks(ctx, file, node) {
  const callee = node.callee;
  const method = member(callee);
  const owner = callee.object;
  const args = node.arguments;
  if (callee.type === 'Identifier' && method === 'fetch') webAsset(ctx, file, args[0]);
  if (ctx.stack === 'phaser' && member(owner) === 'load' && phaserMethods.has(method)) {
    webAsset(ctx, file, args[1]);
    if (['atlas', 'atlasXML', 'bitmapFont', 'audioSprite'].includes(method)) webAsset(ctx, file, args[2]);
  }
  if (ctx.stack === 'threejs' && (method === 'load' || method === 'loadAsync')) {
    const name = member(owner?.type === 'NewExpression' ? owner.callee : owner);
    if (/loader$/iu.test(name)) webAsset(ctx, file, args[0]);
  }
}

/** Taro 图标以 app.config 所在源码目录为基准；不读取同名的页面业务字段。 */
function taroIcons(ctx, file, node) {
  if (node.type !== 'ObjectProperty' || (node.key.name ?? literal(node.key)) !== 'tabBar'
    || node.value.type !== 'ObjectExpression') return;
  const list = node.value.properties.find(row => (row.key?.name ?? literal(row.key)) === 'list')?.value;
  if (list?.type !== 'ArrayExpression') return;
  for (const entry of list.elements) {
    if (entry?.type !== 'ObjectExpression') continue;
    for (const row of entry.properties) {
      if (!['iconPath', 'selectedIconPath'].includes(row.key?.name ?? literal(row.key))) continue;
      const path = localPath(posix.dirname(file), literal(row.value));
      if (path) ctx.reference(file, [path], 'Taro 标签栏图标');
    }
  }
}

/** 提取明确的模块和文件 URL。仅 import.meta.url 能确定相对 URL 以当前脚本为基准。 */
function scriptLinks(ctx, file, node, web) {
  const value = moduleLiteral(node);
  if (value && /^\.{1,2}(?:\/|$)/u.test(value)) {
    const path = localPath(posix.dirname(file), value);
    const typeOnly = node.importKind === 'type' || node.exportKind === 'type' || node.type === 'TSImportType';
    if (path) ctx.reference(file, moduleCandidates(path, ctx.stack, typeOnly), '脚本引用');
  } else if (web && value?.startsWith('/')) webAsset(ctx, file, node.source ?? node.arguments?.[0]);
  if (node.type === 'NewExpression' && node.callee.name === 'URL') {
    const [url, base] = node.arguments;
    if (member(base) !== 'url' || base.object?.type !== 'MetaProperty' || base.object.meta.name !== 'import') return;
    const address = literal(url);
    if (address?.startsWith('/')) {
      if (web) webAsset(ctx, file, url);
    } else {
      const path = localPath(posix.dirname(file), address);
      if (path && posix.extname(path)) ctx.reference(file, [path], '脚本相对资源');
    }
  }
  if (web && node.type === 'CallExpression') gameLinks(ctx, file, node);
}

/** 遍历现存源码以捕获被删除目标的未改动使用方，是否属于本轮风险由调用方统一判断。 */
export function previewScriptLinks(ctx) {
  if (!stacks.has(ctx.stack)) return;
  const web = ctx.stack === 'phaser' || ctx.stack === 'threejs';
  for (const file of ctx.files) {
    if (!/\.[cm]?[jt]sx?$/iu.test(file) || generated.test(file)
      || (ctx.stack === 'cocos' && /^(?:library|temp)\//u.test(file))) continue;
    const text = ctx.read(file);
    if (text === undefined) continue;
    // 解析器只来自技能运行依赖。加载故障不归因于工程源码语法。
    const { parse } = require('../../../app-skill-runtime/dependencies.cjs')('@babel/parser');
    const plugins = ['decorators-legacy', 'importAttributes', 'deprecatedImportAssert'];
    if (/\.[cm]?tsx?$/iu.test(file)) plugins.push(['typescript', { dts: /\.d\.[cm]?ts$/iu.test(file) }]);
    if (/\.[cm]?jsx?$|\.tsx$/iu.test(file)) plugins.push('jsx');
    let program;
    try {
      program = parse(text, { sourceType: 'unambiguous', plugins, allowReturnOutsideFunction: true, attachComment: false }).program;
    } catch (error) {
      if (ctx.changed.has(file)) ctx.issue(file, '脚本无法解析，第 ' + (error.loc?.line ?? 1) + ' 行', '核对脚本语法和解析配置后重新检查引用');
      continue;
    }
    const taroConfig = ctx.stack === 'taro' && /(?:^|\/)app\.config\.[jt]s$/u.test(file);
    // 迭代遍历仅访问语法节点，避免深层表达式导致递归栈溢出。
    const pending = [program];
    while (pending.length) {
      const node = pending.pop();
      scriptLinks(ctx, file, node, web);
      if (taroConfig) taroIcons(ctx, file, node);
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const child of value) if (child?.type) pending.push(child);
        } else if (value?.type) pending.push(value);
      }
    }
  }
}
