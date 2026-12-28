import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { creatorResourcePathForFile } from './creator-resource-location.mjs';

/** 只检查项目源文件，不把导出物、第三方依赖、插件副本或历史证据当成运行时消费者。 */
const ignored = new Set(['.git', '.agents', '.codex', '.workflow-control', 'node_modules', 'library', 'temp', 'build', 'dist', 'native', 'profiles', 'settings', '.idea', '.vscode', 'docs', 'tests', 'test']);
const serialized = new Set(['.scene', '.prefab', '.asset', '.json', '.anim', '.mtl', '.material', '.controller', '.mask', '.fire', '.terrain', '.spriteatlas']);
const code = /\.(?:[cm]?[jt]sx?|py|ps1|sh)$/iu;

/** Creator 会在序列化时压缩部分 UUID，保留子资源后缀，不能把不同 SpriteFrame 折成同一张纹理。 */
export function uuidIdentity(value) {
  const [uuid, ...suffix] = value.split('@');
  let compact = uuid;
  if (/^[a-f0-9]{2}[a-z0-9+/]{20}$/iu.test(uuid)) {
    compact = uuid.slice(0, 2) + Buffer.from(uuid.slice(2), 'base64').toString('hex');
  }
  if (/^[a-f0-9-]{32,36}$/iu.test(compact)) compact = compact.replaceAll('-', '').toLowerCase();
  return [compact, ...suffix].join('@');
}

/** 仅使用 AssetDB 元数据建立 UUID 到源文件的索引，普通 JSON 字符串不是引用。 */
function metadata(index, file, data) {
  // 内建 resources 包的元数据不构成额外的独立分包请求。
  if (data?.userData?.isBundle === true && file !== 'assets/resources') {
    index.bundles.set(file, data.userData.bundleName || file.split('/').at(-1));
  }
  const pending = [data];
  while (pending.length) {
    const row = pending.pop();
    if (!row || typeof row !== 'object') continue;
    if (typeof row.uuid === 'string' && row.uuid) {
      const uuid = uuidIdentity(row.uuid);
      const prior = index.owners.get(uuid);
      if (prior && prior !== file) index.issues.push({ file, reason: 'UUID 同时指向 ' + prior });
      index.owners.set(uuid, file);
      if (row.importer) {
        const importer = String(row.importer).toLowerCase().replaceAll('-', '');
        if (!index.importers.has(file)) index.importers.set(file, new Set());
        index.importers.get(file).add(importer);
      }
      index.imports.add(file);
    }
    if (row.subMetas) pending.push(...Object.values(row.subMetas));
  }
}

/** 解析组件、属性数组与配置资产中的嵌套对象。引擎内建 UUID 无项目映射时不猜测归属。 */
function references(index, file, data) {
  const pending = [data];
  while (pending.length) {
    const row = pending.pop();
    if (!row || typeof row !== 'object') continue;
    if (typeof row.__uuid__ === 'string') {
      index.edges.push({ source: file, uuid: uuidIdentity(row.__uuid__), type: row.__expectedType__ });
    }
    pending.push(...Object.values(row).filter(child => child && typeof child === 'object'));
  }
}

/** 清单之外也读取 assets、项目脚本和导入工具。只读遍历不跟随符号链接，不执行项目代码。 */
export function creatorInventory(root) {
  const index = { files: new Set(), resources: new Set(), owners: new Map(), imports: new Set(), importers: new Map(),
    bundles: new Map(), edges: [], incoming: new Map(), sources: [], issues: [] };
  const pending = [''];
  while (pending.length) {
    const parent = pending.pop();
    let children;
    try { children = readdirSync(join(root, parent), { withFileTypes: true }); }
    catch (error) { index.issues.push({ file: parent, reason: error.message }); continue; }
    for (const child of children) {
      const file = parent ? parent + '/' + child.name : child.name;
      const asset = /^assets\//iu.test(file);
      if (!asset && (ignored.has(child.name) || child.name.startsWith('.'))) continue;
      if (child.isSymbolicLink()) {
        if (asset || code.test(file)) index.issues.push({ file, reason: '链接目标未扫描，请核实资源归属' });
        continue;
      }
      if (child.isDirectory()) {
        pending.push(file);
        continue;
      }
      if (!child.isFile()) continue;
      const ext = extname(file).toLowerCase();
      if (asset && ext !== '.meta') {
        index.files.add(file);
        if (creatorResourcePathForFile(file) !== undefined) index.resources.add(file);
      }
      const script = code.test(file) && !/\.(?:test|spec|d)\.[mc]?[jt]sx?$/iu.test(file);
      const config = ext === '.json' && !/(^|\/)(?:package(?:-lock)?|tsconfig|jsconfig)\.json$/iu.test(file);
      const document = asset && (serialized.has(ext) || ext === '.meta');
      if (!script && !config && !document) continue;
      try {
        const path = join(root, file);
        if (statSync(path).size > 32 * 1024 * 1024) throw new Error('文件超过单次分析上限，需分项核实');
        const text = readFileSync(path, 'utf8').replace(/^\uFEFF/u, '');
        if (script || config) index.sources.push({ path: file, text });
        if (!document) continue;
        const data = JSON.parse(text);
        if (ext === '.meta') metadata(index, file.slice(0, -5), data);
        else references(index, file, data);
      } catch (error) {
        index.issues.push({ file, reason: '资源或序列化引用无法解析 ' + error.message });
      }
    }
  }
  for (const edge of index.edges) {
    edge.target = index.owners.get(edge.uuid);
    if (!edge.target || edge.source === edge.target) continue;
    if (!index.incoming.has(edge.target)) index.incoming.set(edge.target, new Set());
    index.incoming.get(edge.target).add(edge.source);
  }
  return index;
}
